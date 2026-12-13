import { describeBudget } from "./budget.js";
import { LENS_LABEL } from "./rounds.js";
import type { PrepItemStatus, PrepPlan, QuestionCard, StoryCard } from "./schema.js";

/**
 * One Markdown cram sheet per job (plan §5 "Export"): the schedule as a checklist, each round
 * with what it tests, topics, practice outlines, stories and red flags, then the concept
 * cards, questions to ask and flashcards. Suggested stories stay labelled as suggestions.
 */

const COVERAGE_MD: Record<string, string> = { missing: "gap", thin: "thin", strong: "refresher", unknown: "practise" };
const TRACK_MD: Record<string, string> = { trad: "established company", startup: "startup", ai: "AI role" };

const esc = (s: string) => s.replace(/\r?\n/g, " ").trim();
const box = (status: PrepItemStatus | undefined) => (status === "done" ? "[x]" : "[ ]");
const statusTag = (status: PrepItemStatus | undefined) => (status === "doing" ? " _(in progress)_" : status === "skipped" ? " _(skipped)_" : "");

function questionMd(q: QuestionCard): string[] {
  const meta = [q.origin === "bank" ? `past question, ${q.basis ?? "sourced"}${q.seenCount > 1 ? `, seen ×${q.seenCount}` : ""}` : "generic drill", q.level].filter(Boolean).join(" · ");
  const out = [`- **${esc(q.text)}** _(${meta})_${q.sourceUrl ? ` [source](${q.sourceUrl})` : ""}`];
  out.push(`  - Approach: ${q.outline.map(esc).join(" → ")}`);
  if (q.givenApproach) out.push(`  - Approach given with the question (${q.basis ?? "source"}): ${esc(q.givenApproach)}`);
  return out;
}

function storyMd(s: StoryCard): string[] {
  const head = s.kind === "real" ? `**${esc(s.title)}** _(from your ${s.evidenceId ? "Evidence Bank" : `notes: ${esc(s.knowledgeRef ?? "")}`})_` : `**${esc(s.title)}**`;
  return [
    `- ${s.themeLabel}: ${head}`,
    `  - S: ${esc(s.star.situation)}`,
    `  - T: ${esc(s.star.task)}`,
    `  - A: ${esc(s.star.action)}`,
    `  - R: ${esc(s.star.result)}`,
    ...s.verify.map((v) => `  - Check: ${esc(v)}`),
  ];
}

export function prepPlanMarkdown(plan: PrepPlan, opts: { statuses?: Readonly<Record<string, PrepItemStatus>> } = {}): string {
  const st = opts.statuses ?? {};
  const items = new Map(plan.items.map((it) => [it.id, it]));
  const L: string[] = [];
  L.push(`# Prep plan: ${esc(plan.title)}${plan.companyName ? ` at ${esc(plan.companyName)}` : ""}`);
  L.push("");
  L.push(
    `- Loop: ${plan.process.totalRounds} round${plan.process.totalRounds === 1 ? "" : "s"}, ${plan.process.basisLabel}` +
      (plan.process.basis !== "stated" && plan.process.basis !== "guess" ? ` (confidence ${Math.round(plan.process.confidence * 100)}%)` : ""),
  );
  L.push(`- Budget: ${describeBudget(plan.budget)} · focus: ${TRACK_MD[plan.track] ?? plan.track}`);
  if (plan.baseResume) L.push(`- Judged from your résumé: ${esc(plan.baseResume.name)}${plan.baseResume.slug ? ` (${plan.baseResume.slug})` : ""}`);
  L.push(`- Built for ${plan.builtFor} · plan version ${plan.version}`);
  if (plan.notes.length) {
    L.push("");
    for (const n of plan.notes) L.push(`> ${esc(n)}`);
  }

  L.push("", "## Schedule", "", esc(plan.schedule.note), "");
  for (const d of plan.schedule.days) {
    L.push(`### Day ${d.day}${d.date ? ` (${d.date})` : ""} · ${d.minutes} min`, "", `_${esc(d.focus)}_`, "");
    for (const x of d.items) L.push(`- ${box(st[x.itemId])} ${esc(items.get(x.itemId)?.title ?? x.itemId)} · ${x.minutes} min${statusTag(st[x.itemId])}`);
    L.push("");
  }
  if (plan.schedule.unscheduled.length) {
    L.push("### If time allows", "");
    for (const id of plan.schedule.unscheduled) L.push(`- ${box(st[id])} ${esc(items.get(id)?.title ?? id)}${statusTag(st[id])}`);
    L.push("");
  }

  L.push("## Rounds", "");
  const stories = new Map(plan.stories.map((s) => [s.id, s]));
  const flags = new Map(plan.redFlags.map((f) => [f.id, f]));
  for (const r of plan.rounds) {
    const meta = [r.sourceLabel && r.sourceLabel.toLowerCase() !== r.name.toLowerCase() ? `“${esc(r.sourceLabel)}”` : null, r.durationMin ? `${r.durationMin} min` : null, `${Math.round(r.weight * 100)}% of prep time`]
      .filter(Boolean)
      .join(" · ");
    L.push(`### ${r.index + 1}. ${r.name}${meta ? ` (${meta})` : ""}`, "");
    L.push(`- Tests: ${esc(r.tests)}`);
    L.push(`- Interviewer: ${LENS_LABEL[r.lens]}. ${esc(r.lensNote)}`);
    if (r.topics.length) {
      L.push("- Topics:");
      for (const t of r.topics) L.push(`  - ${t.label} _(tier ${t.tier}, ${COVERAGE_MD[t.coverage] ?? t.coverage}: ${esc(t.reason)})_`);
    }
    if (r.practice.length) {
      L.push("- Practice:");
      for (const q of r.practice) L.push(...questionMd(q).map((l) => `  ${l}`));
    }
    const rs = r.storyIds.map((id) => stories.get(id)).filter((s): s is StoryCard => !!s);
    if (rs.length) {
      L.push("- Stories:");
      for (const s of rs) L.push(...storyMd(s).map((l) => `  ${l}`));
    }
    if (r.redFlagIds.length) L.push(`- Red flags to be ready for: ${r.redFlagIds.length} (see below)`);
    L.push("");
  }

  if (plan.redFlags.length) {
    L.push("## Red flags", "");
    for (const id of plan.redFlags.map((f) => f.id)) {
      const f = flags.get(id)!;
      L.push(`- **${esc(f.claim)}**`, `  - Probe: ${esc(f.probe)}`, `  - Risk: ${esc(f.risk)}`, `  - Defence: ${esc(f.defence)}`);
    }
    L.push("");
  }

  if (plan.concepts.length) {
    L.push("## Concepts", "");
    for (const c of plan.concepts) {
      L.push(`- **${c.label}** _(tier ${c.tier}, ${COVERAGE_MD[c.coverage] ?? c.coverage})_: ${esc(c.oneLiner)}`);
      if (c.keywords.length) L.push(`  - Say: ${c.keywords.map(esc).join(", ")}`);
      if (c.pitfalls.length) L.push(`  - Avoid: ${c.pitfalls.map(esc).join("; ")}`);
    }
    L.push("");
  }

  if (plan.asks.length) {
    L.push("## Questions to ask", "");
    for (const a of plan.asks) {
      L.push(`- ${a.lensLabel}:`);
      for (const q of a.questions) L.push(`  - ${esc(q)}`);
    }
    L.push("");
  }

  if (plan.flashcards.length) {
    L.push("## Flashcards", "");
    for (const f of plan.flashcards) L.push(`- Q: ${esc(f.front)}`, `  - A: ${esc(f.back)}`);
    L.push("");
  }

  L.push("---", "", "_Built by JobFlow from your own material. Outlines only, no model answers; suggested stories are slots to fill, not stories._", "");
  return L.join("\n");
}
