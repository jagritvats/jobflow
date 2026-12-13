import type { Command } from "commander";
import {
  BASIS_LABEL,
  LevelBand,
  ROUND_LABEL,
  ROUND_SHORT,
  RoleArchetype,
  basisDetail,
  type InterviewOutlook,
  type InterviewProcess,
  type InterviewRound,
  type InterviewSource,
  type Posting,
  type RoundType,
} from "@jobflow/core";
import { isOfflineProvider } from "@jobflow/llm";
import {
  addInterviewNotes,
  deleteInterviewItem,
  getCompanyInterviewOutlook,
  getInterviewOutlook,
  importHiringPage,
  importInterviewResearch,
  interviewResearchPromptFor,
  tenantProvider,
} from "@jobflow/service";
import type { Ctx } from "../context.js";
import { CliError, EXIT, usage } from "../errors.js";
import { resolvePosting } from "../refs.js";
import { countryCode, levelBand, readUserFile } from "./shared.js";

/**
 * Interview research: what the hiring process for a job or a company looks like, how we
 * know (every process names its basis — the JD, your own loop, candidates' reports, your
 * agent's sourced research, the company's page, or a labelled guess), past questions by
 * round, and what's still unknown. Research comes from YOUR agent (`interview prompt` →
 * its JSON → `interview import`, or MCP `save_interview_research`) or from pasting an
 * experience (`interview note`). It's prep information only: it never touches a score or
 * a filter (invariant #4). The logic lives in @jobflow/service; this only renders.
 */

const roundName = (t: string) => ROUND_LABEL[t as RoundType] ?? t.replace(/_/g, " ");

/** the basis in core's words — a guess always says it's one (and isn't company data) */
const basisText = (p: Pick<InterviewProcess, "basis" | "reportCount" | "scope">): string =>
  basisDetail(p.basis, { reportCount: p.reportCount, segment: p.scope.segment });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Target = { posting: Posting; company?: undefined } | { posting?: undefined; company: string };

/**
 * A job ref (row number, id, id prefix) or a company name. A word that only looks like an
 * id prefix ("cafe", "dead") and matches no posting is taken as a company.
 */
async function resolveTarget(ctx: Ctx, words: string[] | undefined): Promise<Target> {
  const raw = (words ?? []).join(" ").trim();
  if (!raw) throw usage("Give a job (a row number like 3, an id) or a company name.", 'e.g. jobflow interview 3   ·   jobflow interview "Acme Pay" --role backend');
  const row = /^#?\d{1,3}$/.test(raw);
  const prefix = !row && !UUID.test(raw) && /^[0-9a-f-]{4,}$/i.test(raw);
  if (row || UUID.test(raw) || prefix) {
    try {
      return { posting: (await resolvePosting(ctx, raw)).posting };
    } catch (e) {
      if (!(prefix && e instanceof CliError && e.code === EXIT.notFound)) throw e;
    }
  }
  return { company: raw };
}

/** "backend" / "data" / "full-stack" → an archetype; free text that isn't one stays a prompt-only role */
function archetypeOf(role: string | undefined): RoleArchetype | undefined {
  if (!role?.trim()) return undefined;
  const alias: Record<string, string> = { devops: "infra_devops", infra: "infra_devops", data: "data_ml", ml: "data_ml", analytics: "data_analytics", "full-stack": "fullstack", full_stack: "fullstack" };
  const k = role.trim().toLowerCase().replace(/\s+/g, "_");
  const r = RoleArchetype.safeParse(alias[k] ?? k);
  return r.success ? r.data : undefined;
}

interface ScopeOpts {
  role?: string;
  level?: string;
  country?: string;
}

function scopeOpts(o: ScopeOpts): { role?: string; archetype?: RoleArchetype; level?: LevelBand; country?: string } {
  const archetype = archetypeOf(o.role);
  return {
    ...(o.role?.trim() ? { role: o.role.trim() } : {}),
    ...(archetype ? { archetype } : {}),
    ...(o.level ? { level: levelBand(o.level) } : {}),
    ...(o.country ? { country: countryCode(o.country) } : {}),
  };
}

/** a chatbot reply, read leniently: bare JSON, a ```json fence, or JSON inside prose */
function parseLooseJson(text: string): unknown {
  const t = text.trim();
  const tries: string[] = [t];
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) tries.push(fence[1].trim());
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a >= 0 && b > a) tries.push(t.slice(a, b + 1));
  for (const s of tries) {
    try {
      const v: unknown = JSON.parse(s);
      if (v && typeof v === "object") return v;
    } catch {
      /* next */
    }
  }
  return undefined;
}

const scopeHelp = (c: Command) =>
  c
    .option("--role <role>", "for a company: the role (backend, frontend, data, … or free text)")
    .option("--level <level>", `for a company: ${LevelBand.options.join(", ")}`)
    .option("--country <code>", "for a company: the office / market, e.g. IN, US");

export function register(program: Command, ctx: Ctx): void {
  const iv = program
    .command("interview")
    .description("interview research: a job's or company's hiring process, past questions, and your agent's sourced research")
    .addHelpText(
      "after",
      `
Examples:
  jobflow interview 3                           the outlook for row 3 of the last listing
  jobflow interview "Acme Pay" --role backend   a company, for a role
  jobflow interview prompt 3 | pbcopy           a research prompt for your AI agent
  jobflow interview import reply.json           import its JSON reply (- reads stdin)
  jobflow interview note 3 --file my-loop.md    add your own loop (or --reported for a write-up)
  jobflow interview fetch https://acme.example/how-we-hire --company "Acme Pay"
                                                read a company's own hiring page
  jobflow interview rm report <id>              delete one of yours (ids are listed under "yours")

Never affects a score or hides a job. Docs: docs/guides/interview-research.md`,
    );

  scopeHelp(
    iv
      .command("show", { isDefault: true })
      .description("the interview outlook for a job or a company")
      .argument("[target...]", "a job ref (3, an id or prefix) or a company name"),
  ).action(async (words: string[], o: ScopeOpts) => {
    const target = await resolveTarget(ctx, words);
    const repo = await ctx.repo();
    const s = scopeOpts(o);
    const outlook: InterviewOutlook = target.posting
      ? await getInterviewOutlook(repo, ctx.tenantId, target.posting.id)
      : await getCompanyInterviewOutlook(repo, ctx.tenantId, {
          company: target.company,
          ...(s.archetype ? { archetype: s.archetype } : {}),
          ...(s.level ? { level: s.level } : {}),
          ...(s.country ? { country: s.country } : {}),
        });
    ctx.out.emit(outlook, () => printOutlook(ctx, outlook, target, words));
  });

  scopeHelp(
    iv
      .command("prompt")
      .description("print a research prompt for your own AI agent / chatbot (raw text, pipe-friendly)")
      .argument("<target...>", "a job ref or a company name"),
  ).action(async (words: string[], o: ScopeOpts) => {
    const target = await resolveTarget(ctx, words);
    const s = scopeOpts(o);
    const out = await interviewResearchPromptFor(await ctx.repo(), ctx.tenantId, {
      ...(target.posting ? { postingId: target.posting.id } : { company: target.company }),
      ...(s.role ? { role: s.role } : {}),
      ...(s.level ? { level: s.level } : {}),
      ...(s.country ? { country: s.country } : {}),
    });
    ctx.out.emit(out, () => {
      ctx.io.out(out.prompt.endsWith("\n") ? out.prompt : `${out.prompt}\n`);
      ctx.out.hint("Give this to your agent, save its JSON reply, then: jobflow interview import reply.json   (or let an MCP agent call save_interview_research)");
    });
  });

  iv.command("import")
    .description("import your agent's JSON research (rejects anything without a source link, and says why)")
    .argument("<file>", "the reply as a .json file, or - for stdin")
    .option("--job <ref>", "tie it to this job's scope")
    .action(async (file: string, o: { job?: string }) => {
      const text = file === "-" ? await ctx.readStdin() : new TextDecoder().decode((await readUserFile(ctx, file)).bytes);
      if (!text.trim()) throw usage("That's empty. Save the agent's reply (its JSON) and pass the file, or pipe it in with -.");
      const submission = parseLooseJson(text);
      if (submission === undefined) throw usage("That isn't JSON we can read.", "Pass the agent's reply as it came: one JSON object, with or without a ```json fence.");
      const posting = o.job ? (await resolvePosting(ctx, o.job)).posting : null;
      const result = await importInterviewResearch(await ctx.repo(), ctx.tenantId, submission, {
        basis: "agent",
        ...(posting ? { postingId: posting.id } : {}),
      });
      ctx.out.emit(result, () => printImport(ctx, result, "labelled “researched (sourced)”, private to you"));
    });

  scopeHelp(
    iv
      .command("note")
      .description("add an interview experience: your own loop, or a write-up you read (--reported); only the structure is kept")
      .argument("<target...>", "a job ref or a company name")
      .option("--file <path>", "read the experience from a file")
      .option("--text <text>", "the experience as text")
      .option("--url <url>", "where the write-up is (its link becomes the source)")
      .option("--reported", "someone else's write-up, not your own loop"),
  ).action(async (words: string[], o: ScopeOpts & { file?: string; text?: string; url?: string; reported?: boolean }) => {
    if (!o.file && !o.text) throw usage("Give the experience with --file <path> or --text \"…\".");
    if (o.file && o.text) throw usage("Use --file or --text, not both.");
    const text = o.file ? (o.file === "-" ? await ctx.readStdin() : new TextDecoder().decode((await readUserFile(ctx, o.file)).bytes)) : o.text!;
    if (text.trim().length < 20) throw usage("That's too short to read rounds from. Say what the rounds were and what was asked.");
    if (o.url && !/^https?:\/\/\S+$/i.test(o.url.trim())) throw usage(`--url must be a full link (https://…), got "${o.url}"`);
    const target = await resolveTarget(ctx, words);
    const repo = await ctx.repo();
    const llm = tenantProvider(await repo.getConfig(ctx.tenantId));
    const spin = ctx.out.spinner(isOfflineProvider(llm) ? "Reading the rounds" : `Reading the rounds with ${llm.name}`);
    const result = await addInterviewNotes(
      repo,
      ctx.tenantId,
      {
        ...(target.posting ? { postingId: target.posting.id } : { company: target.company }),
        ...(o.role?.trim() ? { role: o.role.trim() } : {}),
        text,
        ...(o.url ? { url: o.url.trim() } : {}),
        basis: o.reported ? "reported" : "user",
      },
      isOfflineProvider(llm) ? undefined : llm,
    ).finally(() => spin.stop());
    ctx.out.emit(result, () => printImport(ctx, result, o.reported ? "labelled “reported”, private to you" : "labelled “your loop”, private to you"));
  });

  iv.command("fetch")
    .description("read a company's public \"how we hire\" page and store the process it describes (labelled: the company's own page)")
    .argument("<url>", "the page's link (never AmbitionBox / Glassdoor / LinkedIn / Naukri: capture those in your browser)")
    .option("--company <name>", "whose page it is")
    .option("--job <ref>", "or: the company of this job")
    .action(async (url: string, o: { company?: string; job?: string }) => {
      if (!/^https?:\/\/\S+$/i.test(url.trim())) throw usage(`Give the page as a full link (https://…), got "${url}"`);
      if (!o.company?.trim() && !o.job) throw usage("Say whose page it is: --company <name> (or --job <ref>).");
      const posting = o.job ? (await resolvePosting(ctx, o.job)).posting : null;
      const spin = ctx.out.spinner("Reading the page");
      const result = await importHiringPage(await ctx.repo(), ctx.tenantId, {
        url: url.trim(),
        ...(posting ? { postingId: posting.id } : { company: o.company!.trim() }),
      }).finally(() => spin.stop());
      ctx.out.emit(result, () => {
        if (!result.kept || !result.process) {
          ctx.out.line(ctx.out.yellow(`Nothing was kept. ${result.reason ?? ""}`.trim()));
          ctx.out.hint("If the steps are there but written loosely, paste them instead: jobflow interview note <company> --text \"…\"");
          return;
        }
        const p = result.process;
        ctx.out.ok(
          `Kept ${p.totalRounds} rounds for ${result.scope.companyName ?? "the company"} — ${BASIS_LABEL.first_party}, ${result.shared ? "shared (it's on the company's own site)" : "private to you (the page isn't on the company's own domain)"}`,
        );
        p.rounds.forEach((r, i) => roundLine(ctx, r, i).forEach((l) => ctx.out.line(l)));
        if (p.timelineWeeks) ctx.out.line(ctx.out.dim(`  ~${p.timelineWeeks} weeks from first call to offer`));
      });
    });

  iv.command("rm")
    .alias("remove")
    .description("delete one of your own interview items")
    .argument("<kind>", "report | question")
    .argument("<id>", "its full id (listed under \"yours\" in `jobflow interview <job|company>`)")
    .action(async (kind: string, id: string) => {
      const k = kind.trim().toLowerCase();
      if (k !== "report" && k !== "question") throw usage(`kind must be report or question (got "${kind}")`);
      if (!UUID.test(id.trim())) throw usage(`"${id}" isn't a full id.`, "See ids with: jobflow interview <job> --json");
      await deleteInterviewItem(await ctx.repo(), ctx.tenantId, k, id.trim().toLowerCase());
      ctx.out.emit({ ok: true, removed: { kind: k, id: id.trim().toLowerCase() } }, () => ctx.out.ok(`Removed that ${k} (if it was yours).`));
    });
}

function roundLine(ctx: Ctx, r: InterviewRound, i: number): string[] {
  const meta = [
    r.label && r.label.toLowerCase() !== roundName(r.type).toLowerCase() ? `“${r.label}”` : null,
    r.format,
    r.durationMin ? `${r.durationMin} min` : null,
    r.difficulty != null ? `difficulty ${r.difficulty}/5` : null,
    r.platform ? `on ${r.platform}` : null,
    r.questionCount ? `${r.questionCount} question${r.questionCount === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  const lines = [`  ${ctx.out.dim(`${String(i + 1).padStart(2)}.`)} ${ctx.out.bold(roundName(r.type))}${meta.length ? ctx.out.dim(` · ${meta.join(" · ")}`) : ""}`];
  if (r.topics.length) lines.push(`      ${ctx.out.dim("topics:")} ${r.topics.map((t) => t.replace(/[_-]/g, " ")).join(", ")}`);
  if (r.quote) lines.push(`      ${ctx.out.dim(`“${r.quote}”`)}`);
  if (r.notes) lines.push(`      ${ctx.out.dim(r.notes)}`);
  return lines;
}

function sourceLine(s: InterviewSource): string {
  return [s.kind, s.url, s.note ? `(${s.note})` : null, s.fetchedAt ? String(s.fetchedAt).slice(0, 10) : null].filter(Boolean).join(" ");
}

function printOutlook(ctx: Ctx, o: InterviewOutlook, target: Target, words: string[]): void {
  const out = ctx.out;
  const b = o.best;
  const who = target.posting ? `${target.posting.title} ${out.dim(`@ ${target.posting.companyName}`)}` : (o.scope.companyName ?? target.company ?? "");
  out.line(`${out.bold("Interview")} · ${who}`);
  const exact = b.basis === "stated" || b.basis === "user";
  const summary = [
    b.totalRounds ? `${exact ? "" : "~"}${b.totalRounds} round${b.totalRounds === 1 ? "" : "s"}` : "rounds not known",
    basisText(b),
    b.timelineWeeks ? `${exact ? "" : "~"}${b.timelineWeeks} weeks to offer` : null,
    b.basis !== "stated" && b.basis !== "guess" ? `confidence ${Math.round(b.confidence * 100)}%` : null,
    o.freshAt ? `checked ${String(o.freshAt).slice(0, 10)}` : null,
  ].filter(Boolean);
  out.line(b.basis === "guess" ? out.yellow(summary.join(" · ")) : summary.join(" · "));
  out.line();
  if (b.rounds.length) b.rounds.forEach((r, i) => roundLine(ctx, r, i).forEach((l) => out.line(l)));
  else if (b.totalRounds) out.line(out.dim(`  ${b.totalRounds} rounds; the source doesn't say what each one is.`));
  if (b.sources.length) {
    out.line();
    out.line(out.dim("sources:"));
    for (const s of b.sources.slice(0, 8)) out.line(`  · ${sourceLine(s)}`);
  }

  const oa = o.onlineAssessment;
  if (oa) {
    out.line();
    out.line(
      `${out.bold("Online assessment")}: ${[oa.platform ?? "platform not known", oa.durationMin ? `${oa.durationMin} min` : "length not known", oa.questionCount ? `${oa.questionCount} questions` : null, oa.topics.length ? oa.topics.join(", ") : null].filter(Boolean).join(" · ")}`,
    );
  }

  const groups = o.questions.filter((g) => g.items.length);
  if (groups.length) {
    out.line();
    out.line(out.bold("Past questions"));
    for (const g of groups) {
      out.line(`  ${out.cyan(roundName(g.roundType))}`);
      for (const q of g.items.slice(0, 10)) {
        const meta = [q.level, q.format !== "other" ? q.format : null, q.seenCount > 1 ? `seen ×${q.seenCount}` : null, q.basis, q.tenantId ? "yours" : null].filter(Boolean);
        out.line(`    · ${q.text} ${out.dim(`[${meta.join(" · ")}]`)}`);
        const url = q.sources.find((s) => s.url)?.url;
        if (url) out.line(`      ${out.dim(url)}`);
      }
    }
  }

  if (o.alternatives.length) {
    out.line();
    out.line(out.dim("other accounts:"));
    for (const p of o.alternatives) out.line(`  · ${basisText(p)}: ${p.totalRounds} rounds${p.rounds.length ? ` (${p.rounds.map((r) => roundName(r.type)).join(" → ")})` : ""}`);
  }

  if (o.gaps.length) {
    out.line();
    out.line(out.dim("still unknown:"));
    for (const g of o.gaps) out.line(`  · ${g}`);
  }

  // the caller's own items, with the ids `jobflow interview rm` takes
  const own = o.own ?? { reports: [], questions: [] };
  if (own.reports.length || own.questions.length) {
    out.line();
    out.line(out.dim(`yours (private; delete with: jobflow interview rm report|question <id>):`));
    for (const r of own.reports.slice(0, 20)) {
      const seq = r.rounds.map((t) => ROUND_SHORT[t] ?? t).join(" → ");
      const src = r.sources.find((x) => x.url)?.url ?? r.sources[0]?.note ?? "";
      out.line(`  · report ${out.dim(r.id)} ${BASIS_LABEL[r.basis]}${seq ? ` · ${seq}` : ""}${r.happenedAt ? ` · ${r.happenedAt}` : ""}${src ? out.dim(` · ${src}`) : ""}`);
    }
    for (const q of own.questions.slice(0, 20)) out.line(`  · question ${out.dim(q.id)} ${q.text.length > 80 ? `${q.text.slice(0, 79)}…` : q.text}`);
    if (own.reports.length > 20 || own.questions.length > 20) out.line(out.dim("  … more with --json"));
  }
  const ref = words.join(" ");
  const arg = /\s/.test(ref) ? `"${ref}"` : ref;
  out.hint(`Research more: jobflow interview prompt ${arg} → your agent → jobflow interview import reply.json · or add your own loop: jobflow interview note ${arg} --file notes.md`);
  out.hint("Prep only: this never changes a score or hides a job.");
}

interface ImportResultLike {
  kept: { reports: unknown; questions: unknown; process: boolean };
  rejected: Array<{ item: unknown; reason: string }>;
  unknowns: string[];
}
const n = (v: unknown) => (Array.isArray(v) ? v.length : Number(v) || 0);

function itemLabel(item: unknown): string {
  if (typeof item === "string") return item.slice(0, 100);
  if (item && typeof item === "object") {
    const o = item as Record<string, unknown>;
    for (const k of ["text", "label", "type", "roundType", "url"]) if (typeof o[k] === "string" && o[k]) return String(o[k]).slice(0, 100);
    try {
      return JSON.stringify(item).slice(0, 100);
    } catch {
      /* fall through */
    }
  }
  return "an item";
}

function printImport(ctx: Ctx, r: ImportResultLike, label: string): void {
  const out = ctx.out;
  const kept = [r.kept.process ? "the process" : null, n(r.kept.reports) ? `${n(r.kept.reports)} report(s)` : null, n(r.kept.questions) ? `${n(r.kept.questions)} question(s)` : null].filter(Boolean);
  if (kept.length) out.ok(`Kept ${kept.join(", ")} — ${label}`);
  else out.line(out.yellow("Nothing was kept."));
  if (r.rejected.length) {
    out.line(out.dim(`rejected (${r.rejected.length}):`));
    for (const x of r.rejected.slice(0, 40)) out.line(`  ${out.red("✗")} ${itemLabel(x.item)} ${out.dim(`— ${x.reason}`)}`);
  }
  if (r.unknowns.length) out.line(`${out.dim("couldn't find:")} ${r.unknowns.join("; ")}`);
}
