import { z } from "zod";
import { PrepPlan, ROUND_LABEL, describeBudget, prepPlanMarkdown, type PrepItemStatus } from "@jobflow/core";
import type { PrepPlanView } from "@jobflow/service";

/**
 * The `get_prep_plan` tool's output: the full core `PrepPlan` (one schema, invariant #6) plus
 * the user's progress, and a compact text rendering for the agent to read first.
 */

export const PrepPlanOut = {
  postingId: z.string(),
  planId: z.string().nullable().describe("the stored plan's id; null when no plan has been saved for this job yet"),
  stored: z.boolean().describe("false = built for this answer and not saved (this tool never writes)"),
  progress: z.object({ done: z.number(), skipped: z.number(), total: z.number() }),
  statuses: z.record(z.string()).describe("item id → doing | done | skipped (items not listed are todo)"),
  plan: PrepPlan,
};

export function prepPlanOut(v: PrepPlanView) {
  return { postingId: v.postingId, planId: v.planId, stored: v.stored, progress: v.progress, statuses: v.statuses as Record<string, string>, plan: v.plan };
}

const COVER: Record<string, string> = { missing: "gap", thin: "thin", strong: "refresher", unknown: "practise" };

/** The plan as text: the loop and its basis, the schedule, each round's focus, stories, red flags, notes. */
export function prepPlanText(v: PrepPlanView, opts: { markdown?: boolean } = {}): string {
  const p = v.plan;
  if (opts.markdown) return prepPlanMarkdown(p, { statuses: v.statuses as Record<string, PrepItemStatus> });
  const titleOf = new Map(p.items.map((it) => [it.id, it.title]));
  const lines = [
    `Prep plan · ${p.title}${p.companyName ? ` · ${p.companyName}` : ""}`,
    `Loop: ${p.process.totalRounds} rounds, ${p.process.basisLabel} · budget ${describeBudget(p.budget)} · focus ${p.track} · built for ${p.builtFor}${p.baseResume ? ` · judged from résumé ${p.baseResume.slug ?? p.baseResume.name}` : ""}`,
    `Progress: ${v.progress.done}/${v.progress.total} done${v.progress.skipped ? `, ${v.progress.skipped} skipped` : ""}${v.stored ? "" : " (preview, not saved)"}`,
    `Schedule: ${p.schedule.note}`,
  ];
  for (const d of p.schedule.days) {
    lines.push(`  Day ${d.day}${d.date ? ` (${d.date})` : ""}, ${d.minutes} min: ${d.items.map((x) => `${v.statuses[x.itemId] === "done" ? "✓ " : ""}${titleOf.get(x.itemId) ?? x.itemId} (${x.minutes}m)`).join("; ") || "rest"}`);
  }
  lines.push("Rounds:");
  for (const r of p.rounds) {
    const bank = r.practice.filter((q) => q.origin === "bank").length;
    lines.push(
      `  ${r.index + 1}. ${ROUND_LABEL[r.type]} (${Math.round(r.weight * 100)}% of time): ${r.tests}` +
        `\n     topics: ${r.topics.slice(0, 5).map((t) => `${t.label} [${COVER[t.coverage] ?? t.coverage}]`).join(", ") || "none"}` +
        (r.practice.length ? `\n     practice: ${r.practice.length} item${r.practice.length === 1 ? "" : "s"}${bank ? ` (${bank} past question${bank === 1 ? "" : "s"})` : ""}` : ""),
    );
  }
  const real = p.stories.filter((s) => s.kind === "real");
  const suggested = p.stories.filter((s) => s.kind === "suggested");
  if (p.stories.length) {
    lines.push(
      `Stories: ${real.length} from the user's material (${real.map((s) => s.themeLabel).join(", ") || "none"}); ${suggested.length} suggested slot${suggested.length === 1 ? "" : "s"} (${suggested.map((s) => s.themeLabel).join(", ") || "none"}) — slots are NOT stories: never present one as something that happened.`,
    );
  }
  if (p.redFlags.length) {
    lines.push("Red flags (résumé claims likely to be probed):");
    for (const f of p.redFlags) lines.push(`  - ${f.claim} → ${f.probe}`);
  }
  for (const n of p.notes) lines.push(`Note: ${n}`);
  lines.push("Outlines only: practice cards say how to work a question, never the answer. Ask with markdown: true for the full cram sheet. Prep information only; it never changes a score.");
  return lines.join("\n");
}
