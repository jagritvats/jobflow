import { sha256Hex } from "../util/hash.js";
import type { PrepPlanInput } from "./build.js";
import { PREP_PLAN_VERSION } from "./version.js";

/**
 * Fingerprint of everything a plan depends on. A stored plan whose hash differs is rebuilt
 * (keeping the status of items that survive). Long texts go in as their own hashes so the
 * payload stays small. `today` counts only for an interview-date budget — the dates move with
 * it; a fixed budget doesn't go stale overnight.
 */
export function prepInputHash(input: PrepPlanInput): string {
  const h = (s: string) => sha256Hex(s).slice(0, 16);
  const b = input.outlook.best;
  const payload = JSON.stringify({
    v: PREP_PLAN_VERSION,
    posting: [input.posting.id, input.posting.title, input.posting.companyName, [...input.posting.jdSkills].sort(), input.posting.requirements.map((r) => `${r.skill}:${r.strength}`).sort(), input.posting.roleArchetype ?? null],
    process: [b.basis, b.totalRounds, b.confidence, b.rounds.map((r) => [r.type, r.label, r.durationMin, [...r.topics].sort()])],
    questions: input.outlook.questions.flatMap((g) => g.items.map((q) => `${q.id}:${q.seenCount}:${h(q.text)}:${q.approach ? h(q.approach) : ""}`)),
    scope: [input.outlook.scope.archetype, input.outlook.scope.segment],
    resume: input.resume ? [input.resume.id, input.resume.slug, input.resume.name, h(input.resume.text), [...input.resume.skills].sort()] : null,
    evidence: input.evidence.map((e) => `${e.id}:${h([e.project, e.headline, e.detail, e.metric ?? "", [...e.tags].sort().join(",")].join("|"))}`).sort(),
    knowledge: input.knowledge.map((c) => `${c.docId}:${h(`${c.heading}|${c.text}`)}`),
    declared: [...(input.declaredSkills ?? [])].sort(),
    missing: [...(input.advice?.missingSkills ?? [])].sort(),
    budget: input.budget,
    track: input.track,
    today: input.budget.kind === "date" ? input.today : null,
  });
  return sha256Hex(payload);
}
