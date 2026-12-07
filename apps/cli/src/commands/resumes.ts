import type { Command } from "commander";
import { ResumeCategory, lintResume, type Resume, type RoleArchetype } from "@jobflow/core";
import {
  deleteResumeVariant,
  importResumeVariant,
  importResumeWorkspace,
  listResumes,
  rankTenant,
  resolveResumeVariant,
  setDefaultResumeVariant,
  summarizeResume,
  type ResumeSummaryDTO,
} from "@jobflow/service";
import type { Ctx } from "../context.js";
import { notFound, usage } from "../errors.js";
import { archetypes, readUserFile } from "./shared.js";

/**
 * Multi-résumé management (§4, §11): maintain named base résumés (e.g. backend, ai,
 * startup, platform) so the scorer picks the best résumé per posting and tailoring
 * starts from the strongest grounded source (invariant #3).
 */
export function register(program: Command, ctx: Ctx): void {
  const cmd = program
    .command("resumes")
    .description("your base résumé variants (backend, ai, startup, platform …) for multi-résumé scoring & tailoring");

  cmd
    .command("list", { isDefault: true })
    .alias("ls")
    .description("list base résumés")
    .action(async () => {
      const repo = await ctx.repo();
      const items = await listResumes(repo, ctx.tenantId);
      const summaries = items.map(summarizeResume);
      ctx.out.emit(summaries, () => {
        if (!summaries.length) {
          ctx.out.line("No base résumés yet.");
          ctx.out.hint("Import a file:      jobflow resumes import ./resume.pdf --as backend");
          ctx.out.hint("Import a workspace: jobflow resumes import-workspace ./seed.json --rerank");
          return;
        }
        ctx.out.table(
          ["slug", "name", "category", "default", "words/fit", "skills", "source"],
          summaries.map((s) => [
            s.slug,
            s.name,
            s.category,
            s.isDefault ? "yes" : "",
            `${s.words} (${s.pageFit})`,
            String(s.skills.length),
            sourceLabel(s),
          ]),
          { maxWidth: [20, 28, 12, 8, 16, 8, 28] },
        );
        ctx.out.hint("Inspect one: jobflow resumes show <slug> · Re-rank: jobflow rank");
      });
    });

  cmd
    .command("show")
    .description("inspect one base résumé: metadata, skills, 1-page lint and preview")
    .argument("<slug>", "résumé slug or id")
    .action(async (slug: string) => {
      const repo = await ctx.repo();
      const r = await resolveResumeVariant(repo, ctx.tenantId, slug);
      if (!r) throw notFound(`No résumé matches "${slug}".`, "See your résumés with `jobflow resumes list`.");
      const summary = summarizeResume(r);
      const lint = lintResume(r.resumeText || "");
      ctx.out.emit({ ...r, embedding: null, summary, lint }, () => {
        const out = ctx.out;
        const kv = (k: string, v: string) => out.line(`  ${out.dim(k.padEnd(11))} ${v}`);
        out.line(`${out.bold(r.name)} ${out.dim(`(${r.slug})`)}${r.isDefault ? ` ${out.green("default")}` : ""}`);
        kv("category", r.category);
        kv("roles", r.targetArchetypes.length ? r.targetArchetypes.join(", ") : out.dim("from profile"));
        if (r.tags.length) kv("tags", r.tags.join(", "));
        kv("skills", r.skills.length ? `${r.skills.length} · ${r.skills.join(", ")}` : out.dim("none extracted"));
        kv("source", sourceLabel(summary));
        kv("lint", `${lint.words} words (${fitBadge(out, lint.pageFit)}) · ${lint.longBullets} long bullet(s)`);
        for (const issue of lint.issues) {
          out.line(`  ${issue.level === "error" ? out.red("error") : out.yellow("warn ")}       ${issue.message}${issue.snippet ? out.dim(` — "${issue.snippet}"`) : ""}`);
        }
        out.line();
        const preview = previewText(r);
        out.line(preview || out.dim("(no extracted text)"));
      });
    });

  cmd
    .command("import")
    .alias("add")
    .description("import a résumé file (PDF, DOCX, LaTeX, Markdown, TXT) as a named base résumé")
    .argument("<file>", "path to the résumé file")
    .option("--as <slug>", "short unique handle (e.g. backend, ai, startup)")
    .option("--name <name>", "display name")
    .option("--category <cat>", `category: ${ResumeCategory.options.join(" | ")}`)
    .option("--roles <csv>", "target role archetypes, comma-separated (e.g. backend,fullstack)")
    .option("--default", "make this your default base résumé")
    .option("--rerank", "re-rank your feed immediately against all base résumés")
    .action(
      async (
        file: string,
        o: { as?: string; name?: string; category?: string; roles?: string; default?: boolean; rerank?: boolean },
      ) => {
        const category = o.category ? parseCategory(o.category) : undefined;
        const targetArchetypes: RoleArchetype[] | undefined = o.roles ? archetypes(o.roles) : undefined;
        const { filename, bytes } = await readUserFile(ctx, file);
        const repo = await ctx.repo();
        const saved = await importResumeVariant(repo, ctx.files(), ctx.tenantId, {
          filename,
          bytes,
          slug: o.as,
          name: o.name,
          category,
          targetArchetypes,
          isDefault: o.default,
        });
        const summary = summarizeResume(saved);
        let ranked: boolean | null = null;
        if (o.rerank) {
          const spin = ctx.out.spinner("Re-ranking your feed across base résumés");
          ranked = await rankTenant(repo, ctx.tenantId).finally(() => spin.stop());
        }
        ctx.out.emit({ resume: summary, ranked }, () => {
          ctx.out.ok(
            `Imported ${ctx.out.bold(summary.slug)} (${summary.name}) · ${summary.category} · ${summary.words} words (${summary.pageFit}) · ${summary.skills.length} skills`,
          );
          if (o.rerank) {
            if (ranked) ctx.out.ok("Re-ranked your feed.");
            else ctx.out.warn("Skipped re-rank — profile isn't onboarded yet (`jobflow init`).");
          } else {
            ctx.out.hint("Re-rank your feed with `jobflow rank` (or pass --rerank).");
          }
        });
      },
    );

  cmd
    .command("import-workspace")
    .description("import base résumés from a Resume Workspace seed.json export")
    .argument("<file>", "path to seed.json")
    .option("--include-company", "also import company-specific résumés from seed.json")
    .option("--rerank", "re-rank your feed immediately against all base résumés")
    .action(async (file: string, o: { includeCompany?: boolean; rerank?: boolean }) => {
      const { bytes, abs } = await readUserFile(ctx, file);
      let rawSeed: unknown;
      try {
        rawSeed = JSON.parse(Buffer.from(bytes).toString("utf8"));
      } catch (e) {
        throw usage(`Couldn't parse JSON from ${abs}: ${(e as Error).message}`);
      }
      const repo = await ctx.repo();
      const res = await importResumeWorkspace(repo, ctx.tenantId, rawSeed, { includeCompany: !!o.includeCompany });
      const summaries = res.imported.map(summarizeResume);
      let ranked: boolean | null = null;
      if (o.rerank) {
        const spin = ctx.out.spinner("Re-ranking your feed across base résumés");
        ranked = await rankTenant(repo, ctx.tenantId).finally(() => spin.stop());
      }
      ctx.out.emit({ count: res.count, imported: summaries, ranked }, () => {
        ctx.out.table(
          ["slug", "name", "category", "words/fit", "skills", "source"],
          summaries.map((s) => [
            s.slug,
            s.name,
            s.category,
            `${s.words} (${s.pageFit})`,
            String(s.skills.length),
            sourceLabel(s),
          ]),
          { maxWidth: [20, 28, 12, 16, 8, 24] },
        );
        ctx.out.ok(`Imported ${res.count} base résumé(s) from ${file}`);
        if (o.rerank) {
          if (ranked) ctx.out.ok("Re-ranked your feed.");
          else ctx.out.warn("Skipped re-rank — profile isn't onboarded yet (`jobflow init`).");
        } else {
          ctx.out.hint("Re-rank your feed with `jobflow rank` (or pass --rerank).");
        }
      });
    });

  cmd
    .command("default")
    .description("set the default base résumé")
    .argument("<slug>", "résumé slug or id")
    .action(async (slug: string) => {
      const repo = await ctx.repo();
      const existing = await resolveResumeVariant(repo, ctx.tenantId, slug);
      if (!existing) throw notFound(`No résumé matches "${slug}".`, "See your résumés with `jobflow resumes list`.");
      const updated = await setDefaultResumeVariant(repo, ctx.tenantId, existing.id);
      ctx.out.emit({ ok: true, id: updated.id, slug: updated.slug, name: updated.name }, () =>
        ctx.out.ok(`Default base résumé is now ${ctx.out.bold(updated.slug)} (${updated.name})`),
      );
    });

  cmd
    .command("rm")
    .alias("remove")
    .description("delete a base résumé")
    .argument("<slug>", "résumé slug or id")
    .action(async (slug: string) => {
      const repo = await ctx.repo();
      const existing = await resolveResumeVariant(repo, ctx.tenantId, slug);
      if (!existing) throw notFound(`No résumé matches "${slug}".`, "See your résumés with `jobflow resumes list`.");
      await deleteResumeVariant(repo, ctx.tenantId, existing.id);
      ctx.out.emit({ ok: true, removed: existing.slug, id: existing.id }, () =>
        ctx.out.ok(`Removed base résumé ${ctx.out.bold(existing.slug)} (${existing.name})`),
      );
    });
}

function parseCategory(raw: string): ResumeCategory {
  const parsed = ResumeCategory.safeParse(raw.trim().toLowerCase());
  if (!parsed.success) throw usage(`unknown category "${raw}"`, `Use: ${ResumeCategory.options.join(", ")}`);
  return parsed.data;
}

function sourceLabel(s: Pick<ResumeSummaryDTO, "hasLatex" | "fileName">): string {
  const parts = [s.hasLatex ? "LaTeX" : null, s.fileName].filter(Boolean);
  return parts.length ? parts.join(" + ") : "text";
}

function fitBadge(out: Ctx["out"], fit: "short" | "ok" | "long"): string {
  if (fit === "ok") return out.green("ok");
  if (fit === "long") return out.yellow("long");
  return out.dim("short");
}

function previewText(r: Resume): string {
  const text = (r.resumeText || "").trim();
  if (!text) return "";
  const lines = text.split(/\r?\n/);
  const maxLines = 25;
  const maxChars = 1500;
  let clipped = lines.slice(0, maxLines).join("\n");
  let truncated = lines.length > maxLines;
  if (clipped.length > maxChars) {
    clipped = clipped.slice(0, maxChars);
    truncated = true;
  }
  return truncated ? `${clipped}\n… (${text.length.toLocaleString()} chars total)` : clipped;
}
