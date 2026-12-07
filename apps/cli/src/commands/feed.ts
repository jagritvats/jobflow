import type { Command } from "commander";
import { isOnboarded, loadProfile } from "@jobflow/pipeline";
import { findSearch, getFeed, getJob, listTailored, toCards } from "@jobflow/service";
import type { Ctx } from "../context.js";
import { notFound, usage } from "../errors.js";
import { ago } from "../output.js";
import { adviceText, compLabel, locationLabel, printCards, renderCard } from "../render/card.js";
import { resolvePosting } from "../refs.js";
import { presetIds } from "./shared.js";
import { ResumeAdviceAction, diversifyByCompany, diversifyKey, moreBelow, type SearchQueryInput } from "@jobflow/core";

export function register(program: Command, ctx: Ctx): void {
  program
    .command("feed")
    .description("your ranked feed (from `jobflow sync`), best first")
    .option("-n, --limit <n>", "how many", "20")
    .option("--min-score <n>", "only matches scoring at least this")
    .option("--search <name>", "view through a saved search (what it hides is counted)")
    .option("--preset <presets>", "only roles tagged with these discovery presets, e.g. india or us,eu-uk")
    .option("--tag <presets>", "same as --preset")
    .option("--resume <slug>", "only roles where this base résumé won (e.g. ai, backend, startup)")
    .option("--advice <action>", "only roles with this résumé advice: use_as_is | tailor | gap | close_call")
    .option("--format <fmt>", "cards (default) | table")
    .option("--no-diversify", "pure score order (by default no company fills the page: at most 3 per 20 cards, the rest follow)")
    .action(
      async (o: {
        limit: string;
        minScore?: string;
        search?: string;
        preset?: string;
        tag?: string;
        resume?: string;
        advice?: string;
        format?: string;
        diversify: boolean;
      }) => {
        const repo = await ctx.repo();
        const limit = Math.max(1, Math.min(500, Number(o.limit) || 20));
        const min = o.minScore != null ? Number(o.minScore) : null;
        if (min != null && !Number.isFinite(min)) throw usage("--min-score must be a number");
        const resumeFilter = o.resume?.trim().toLowerCase() || null;
        let adviceFilter: ResumeAdviceAction | null = null;
        if (o.advice != null) {
          const normalized = o.advice.trim().toLowerCase().replace(/-/g, "_");
          const parsed = ResumeAdviceAction.safeParse(normalized);
          if (!parsed.success) throw usage(`unknown --advice "${o.advice}"`, `Use: ${ResumeAdviceAction.options.join(", ")}`);
          adviceFilter = parsed.data;
        }
        const presets = presetIds([o.preset, o.tag].filter((x): x is string => !!x));
        let view: string | SearchQueryInput | null = null;
        if (o.search) {
          const s = await findSearch(repo, ctx.tenantId, o.search);
          if (!s) throw notFound(`No saved search "${o.search}".`, "See them with `jobflow searches`.");
          view = presets.length ? { ...s.query, presets } : s.id;
        } else if (presets.length) view = { presets };
        // score order from the service; the company spread runs on what this page SHOWS (after
        // --min-score / --resume / --advice), so its "≤3 per company in any 20" holds for the cards printed
        const data = await getFeed(repo, ctx.tenantId, { limit: Math.max(limit * 4, 100), view, bootstrap: false, diversify: false });
        const scored = data.stats.mode === "ranked";
        const visible = data.cards.filter(
          (c) =>
            !c.archived &&
            (min == null || c.score >= min) &&
            (resumeFilter == null || c.bestResume?.slug.toLowerCase() === resumeFilter) &&
            (adviceFilter == null || c.bestResume?.advice?.action === adviceFilter),
        );
        const ordered = o.diversify ? diversifyByCompany(visible, (c) => diversifyKey(c.company), { scoreOf: (c) => c.score }) : visible;
        const cards = ordered.slice(0, limit);
        // "+N more at Acme further down": a company's cards the spread (or the page) put below this page
        const below = moreBelow(ordered, (c) => diversifyKey(c.company), limit);
        const spreadMoved = o.diversify && cards.some((c, i) => visible[i]?.id !== c.id);
        ctx.rememberListing("feed", cards.map((c) => c.id));
        ctx.out.emit({ cards, resumes: data.resumes, stats: data.stats }, () => {
          const out = ctx.out;
          if (!data.stats.postings) {
            out.line("Your corpus is empty.");
            out.hint('Fill it: jobflow sync   (or search live: jobflow search "backend engineer" --remote)');
            return;
          }
          if (!scored) out.line(out.yellow("Browse mode — these aren't scored yet. Set up your profile with `jobflow init` to rank them for you."));
          if (!cards.length) {
            const filters = [
              min != null ? `score ${min}+` : null,
              resumeFilter ? `résumé "${resumeFilter}"` : null,
              adviceFilter ? `advice "${adviceFilter}"` : null,
            ].filter(Boolean);
            out.line(filters.length ? `No matches for ${filters.join(" + ")} yet.` : "No matches yet.");
            if (resumeFilter && data.resumes.length) {
              out.hint(`Base résumés: ${data.resumes.map((r) => r.slug).join(", ")}`);
            } else {
              out.hint(scored ? "Run `jobflow sync` for more postings, or `jobflow rank` after a profile change." : "");
            }
            return;
          }
          const polled = data.stats.lastPolledAt ? ` · last sync ${ago(Math.floor((Date.now() - Date.parse(data.stats.lastPolledAt)) / 86_400_000))}` : "";
          out.line(out.dim(`top ${cards.length}${scored ? " for you" : " (freshest)"} · ${data.stats.postings} postings in your corpus${polled}`));
          out.line();
          printCards(out, cards, { scored, format: o.format, moreBelow: below });
          if (data.stats.hiddenTotal) {
            const h = Object.entries(data.stats.hidden ?? {}).filter(([, n]) => n > 0);
            const what = [o.search ? `"${o.search}"` : null, presets.length ? presets.map((p) => `#${p}`).join(" ") : null].filter(Boolean).join(" + ");
            out.hint(`${what} hid ${data.stats.hiddenTotal}: ${h.map(([k, n]) => `${k} ${n}`).join(", ")}`);
          }
          const folded = cards.reduce((n, c) => n + (c.siblings?.length ?? 0), 0);
          if (folded) out.hint(`${folded} more posted for other countries are folded under their role's card ("Also posted for …") — jobflow show <id>`);
          if (spreadMoved) out.hint("spread across companies (at most 3 per 20, scores unchanged) — --no-diversify for pure score order");
          out.hint("next: jobflow show 1 · jobflow tailor 1 · jobflow apply 1");
        });
      },
    );

  program
    .command("show")
    .description("one posting in detail")
    .argument("<ref>", "row number from the last listing, posting id, or id prefix")
    .option("--jd", "print the full job description")
    .action(async (ref: string, o: { jd?: boolean }) => {
      const repo = await ctx.repo();
      const { posting, kept } = await resolvePosting(ctx, ref);
      const profile = await loadProfile(repo, ctx.tenantId);
      const scored = isOnboarded(profile);
      const match = (await repo.listMatchesForPostings(ctx.tenantId, [posting.id]))[0] ?? null;
      const [card] = await toCards(repo, ctx.tenantId, [{ posting, match }]);
      const app = await repo.getApplicationByPosting(ctx.tenantId, posting.id);
      const drafts = await listTailored(repo, ctx.tenantId, posting.id).catch(() => []);
      const job = await getJob(repo, ctx.files(), ctx.tenantId, posting.id);
      const r = ref.replace(/^#/, "");
      ctx.out.emit(
        {
          card,
          posting: { ...posting, jdEmbedding: undefined },
          match,
          application: app,
          drafts: drafts.map((d) => ({ kind: d.kind, source: d.source, stale: d.stale, createdAt: d.createdAt })),
          apply: job.apply,
        },
        () => {
          const out = ctx.out;
          if (kept) out.hint("(saved this search result to your corpus)");
          out.line(renderCard(out, card!, 1, { scored: scored && !!match }).replace(/^\s*1\.\s/, "   "));
          out.line();
          const kv = (k: string, v: string | null | undefined) => v && out.line(`  ${out.dim(k.padEnd(11))} ${v}`);
          kv("id", posting.id);
          kv("location", `${locationLabel(card!)}${posting.location.confidence < 0.6 ? out.dim(" (uncertain)") : ""}`);
          if (card!.location.places.length > 1) kv("places", card!.location.places.join(" · "));
          kv("pay", compLabel(card!) ?? "not stated");
          if (card!.comp?.estimate && card!.comp.basis) kv("", out.dim(card!.comp.basis));
          kv("skills", posting.jdSkills.join(", "));
          const must = posting.requirements.filter((r) => r.strength === "must_have").map((r) => r.skill);
          if (must.length) kv("must-haves", must.slice(0, 6).join(" · "));
          if (card!.bestResume) {
            const br = card!.bestResume;
            const others = Object.entries(br.scores)
              .filter(([slug]) => slug !== br.slug)
              .sort((a, b) => b[1] - a[1])
              .map(([slug, sc]) => `${slug} ${sc}`);
            kv("résumé", `Best: ${out.bold(br.slug)} · ${br.score}${others.length ? ` (${others.join(", ")})` : ""}`);
            if (br.advice) {
              kv("advice", adviceText(br.advice));
              if (br.advice.addableSkills.length) kv("pull in", out.cyan(br.advice.addableSkills.join(", ")));
              if (br.advice.missingSkills.length) kv("missing", out.yellow(br.advice.missingSkills.join(", ")));
            }
          }
          kv("source", `${posting.source} (${posting.atsType}) · first seen ${new Date(posting.firstSeen as string | Date).toISOString().slice(0, 10)}`);
          kv("tracker", app ? `${app.status}${app.nextAction ? ` · next: ${app.nextAction}` : ""}` : "not tracked");
          if (drafts.length) kv("drafts", drafts.map((d) => `${d.kind}${d.source === "builtin" ? " (builtin)" : ""}${d.stale ? " (stale)" : ""}`).join(", "));
          kv("apply", posting.applyUrl ?? "(no apply link)");
          const gaps = job.apply.missing.filter((m) => m !== "applyUrl");
          kv("ready?", gaps.length ? out.yellow(`not yet — missing ${gaps.join(", ")} (jobflow apply ${r} shows how to fix)`) : out.green("yes — name, email and a résumé file are set"));
          if (match?.whyFit) kv("why", match.whyFit);
          if (match?.gap) kv("gap", match.gap);
          if (o.jd) {
            out.line();
            out.line(posting.jdText || out.dim("(no description)"));
          } else if (posting.jdText) out.hint("full description: add --jd");
          const next = !app
            ? [`jobflow track add ${r}`, `jobflow tailor ${r}`, `jobflow apply ${r}`]
            : ["saved", "drafting", "ready"].includes(app.status)
              ? [`jobflow tailor ${r}`, `jobflow apply ${r} --fill`, `jobflow track status ${r} applied`]
              : [`jobflow track next ${r} "follow up" --due <date>`, `jobflow track status ${r} interviewing`];
          out.hint(`next: ${next.join(" · ")}`);
        },
      );
    });
}
