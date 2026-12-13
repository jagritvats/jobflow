import { writeFile } from "node:fs/promises";
import type { Command } from "commander";
import { ROUND_LABEL, describeBudget, parsePrepBudget, type PrepBudget } from "@jobflow/core";
import { PrepInputError, exportPrepPlanMarkdown, getPrepPlan, setPrepItemStatus, type PrepPlanView } from "@jobflow/service";
import type { Ctx } from "../context.js";
import { notFound, usage } from "../errors.js";
import { resolvePosting } from "../refs.js";

/**
 * `jobflow prep <job>` — the deterministic prep plan for a job's interviews (docs/guides/interview-prep.md):
 * per round, the topics, practice outlines, stories, red flags and a schedule for the budget.
 * Offline; outlines only, never model answers; it never touches a score.
 */

interface PrepOpts {
  budget?: string;
  date?: string;
  hours?: string;
  export?: string;
  out?: string;
  rebuild?: boolean;
  done?: string[];
  skip?: string[];
  todo?: string[];
}

const COVER: Record<string, string> = { missing: "gap", thin: "thin", strong: "refresher", unknown: "practise" };

function budgetOf(o: PrepOpts): PrepBudget | null {
  if (!o.budget && !o.date) return null;
  const hours = o.hours != null ? Number(o.hours) : null;
  if (hours != null && !(hours >= 0.5 && hours <= 12)) throw usage("--hours is study hours per day, 0.5 to 12.");
  const b = parsePrepBudget({ budget: o.budget ?? null, date: o.date ?? null, hoursPerDay: hours });
  if (!b) throw usage(`Budget must be 15m, 1h, 4h, 1d, 3d or 7d, or --date YYYY-MM-DD (got "${o.date ?? o.budget}").`);
  return b;
}

function printPlan(ctx: Ctx, v: PrepPlanView): void {
  const { out } = ctx;
  const p = v.plan;
  const titles = new Map(p.items.map((it) => [it.id, it.title]));
  const mark = (id: string) => (v.statuses[id] === "done" ? out.green("✓") : v.statuses[id] === "skipped" ? out.dim("–") : v.statuses[id] === "doing" ? out.yellow("…") : "○");

  out.line(out.bold(`Prep plan · ${p.title}${p.companyName ? ` · ${p.companyName}` : ""}`));
  out.line(
    out.dim(
      `${p.process.totalRounds} rounds (${p.process.basisLabel}) · ${describeBudget(p.budget)} · ${p.track} focus` +
        (p.baseResume ? ` · judged against résumé ${p.baseResume.slug ?? p.baseResume.name}` : "") +
        ` · ${v.progress.done}/${v.progress.total} done`,
    ),
  );
  for (const n of p.notes) out.line(out.dim(`  › ${n}`));
  out.line();

  out.line(out.bold("Schedule") + out.dim(`  ${p.schedule.note}`));
  for (const d of p.schedule.days) {
    out.line(`  ${out.cyan(`Day ${d.day}${d.date ? ` · ${d.date}` : ""}`)} ${out.dim(`${d.minutes} min · ${d.focus}`)}`);
    for (const x of d.items) out.line(`    ${mark(x.itemId)} ${titles.get(x.itemId) ?? x.itemId} ${out.dim(`${x.minutes}m · ${x.itemId}`)}`);
  }
  if (p.schedule.unscheduled.length) out.line(out.dim(`  + ${p.schedule.unscheduled.length} more if time allows (--export md lists them)`));
  out.line();

  out.line(out.bold("Rounds"));
  for (const r of p.rounds) {
    out.line(`  ${r.index + 1}. ${out.bold(r.name || ROUND_LABEL[r.type])} ${out.dim(`· ${Math.round(r.weight * 100)}% of time · ${r.lens.replace(/_/g, " ")}`)}`);
    out.line(`     ${r.tests}`);
    if (r.topics.length) out.line(`     ${out.dim("topics:")} ${r.topics.slice(0, 6).map((t) => `${t.label} ${out.dim(`[${COVER[t.coverage] ?? t.coverage}]`)}`).join(", ")}`);
    for (const q of r.practice.slice(0, 3)) out.line(`     ${out.dim(q.origin === "bank" ? "asked before:" : "drill:")} ${q.text}`);
  }

  const stories = p.stories;
  if (stories.length) {
    out.line();
    out.line(out.bold("Stories"));
    for (const s of stories) out.line(`  ${s.kind === "real" ? out.green("●") : out.yellow("○")} ${s.themeLabel}: ${s.title}`);
  }
  if (p.redFlags.length) {
    out.line();
    out.line(out.bold("Likely probes on your résumé"));
    for (const f of p.redFlags) out.line(`  • ${f.claim}\n    ${out.dim(`→ ${f.probe}`)}`);
  }
  out.line();
  out.hint("Tick items: jobflow prep <job> --done <item id> · full cram sheet: --export md [--out prep.md] · docs/guides/interview-prep.md");
}

export function register(program: Command, ctx: Ctx): void {
  program
    .command("prep")
    .description("a prep plan for a job's interviews: topics, practice outlines, stories, résumé probes and a schedule")
    .argument("<job>", "a job ref (3, an id or prefix)")
    .option("--budget <budget>", "how long you have: 15m, 1h, 4h, 1d, 3d or 7d (default: the saved plan's, else 4h)")
    .option("--date <YYYY-MM-DD>", "or the interview date: a day-by-day schedule until then")
    .option("--hours <n>", "with --date: study hours per day (default 2)")
    .option("--export <format>", "md: print the whole plan as a Markdown cram sheet")
    .option("-o, --out <file>", "with --export md: write it to a file")
    .option("--rebuild", "rebuild the plan even if nothing changed")
    .option("--done <ids...>", "mark items done (ids as shown, e.g. concept:hld.caching)")
    .option("--skip <ids...>", "mark items skipped")
    .option("--todo <ids...>", "reset items to todo")
    .addHelpText(
      "after",
      `
Examples:
  jobflow prep 3                         the plan for row 3 of the last listing (4 hours by default)
  jobflow prep 3 --date 2026-12-20       a day-by-day plan until the interview
  jobflow prep 3 --budget 1h             just the essentials
  jobflow prep 3 --export md -o prep.md  the full cram sheet
  jobflow prep 3 --done concept:hld.caching

Outlines only, never model answers. "Suggested" stories are empty slots: fill them with
something that happened. Prep never changes a score. Docs: docs/guides/interview-prep.md`,
    )
    .action(async (ref: string, o: PrepOpts) => {
      if (o.export && o.export.toLowerCase() !== "md" && o.export.toLowerCase() !== "markdown") throw usage("--export takes md.");
      if (o.out && !o.export) throw usage("--out goes with --export md.");
      const budget = budgetOf(o);
      const { posting } = await resolvePosting(ctx, ref);
      const repo = await ctx.repo();
      const opts = { ...(budget ? { budget } : {}), ...(o.rebuild ? { rebuild: true } : {}) };
      const view = await getPrepPlan(repo, ctx.tenantId, posting.id, opts);

      const marks: Array<[string, "done" | "skipped" | "todo"]> = [
        ...(o.done ?? []).map((id) => [id, "done"] as [string, "done"]),
        ...(o.skip ?? []).map((id) => [id, "skipped"] as [string, "skipped"]),
        ...(o.todo ?? []).map((id) => [id, "todo"] as [string, "todo"]),
      ];
      for (const [id, status] of marks) {
        try {
          await setPrepItemStatus(repo, ctx.tenantId, posting.id, id, status);
        } catch (e) {
          if (e instanceof PrepInputError) throw notFound(`No item "${id}" in this plan.`, "Item ids are shown next to each scheduled item (e.g. concept:hld.caching).");
          throw e;
        }
      }
      if (marks.length) {
        const after = await getPrepPlan(repo, ctx.tenantId, posting.id);
        ctx.out.emit({ updated: marks.map(([itemId, status]) => ({ itemId, status })), progress: after.progress }, (d) =>
          ctx.out.ok(`Marked ${d.updated.length} item${d.updated.length === 1 ? "" : "s"}. Progress: ${d.progress.done}/${d.progress.total} done.`),
        );
        return;
      }

      if (o.export) {
        const ex = await exportPrepPlanMarkdown(repo, ctx.tenantId, posting.id);
        if (o.out) {
          await writeFile(ctx.userPath(o.out), ex.markdown.endsWith("\n") ? ex.markdown : `${ex.markdown}\n`);
          ctx.out.emit({ file: o.out, filename: ex.filename }, () => ctx.out.ok(`Wrote the prep plan to ${o.out}`));
        } else {
          ctx.out.emit({ filename: ex.filename, markdown: ex.markdown }, () => ctx.io.out(ex.markdown.endsWith("\n") ? ex.markdown : `${ex.markdown}\n`));
        }
        return;
      }
      ctx.out.emit(view, () => printPlan(ctx, view));
    });
}
