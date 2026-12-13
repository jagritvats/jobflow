import { z } from "zod";
import { InterviewBasis, QuestionLevel, RoundType } from "../interview/schema.js";

/**
 * Prep plans (plan §5, M4) — the shapes every surface shares (invariant #6).
 *
 * A plan is DETERMINISTIC and offline: it turns what we know about a loop (the interview
 * outlook) plus the candidate's own material into rounds → topics → practice → stories → red
 * flags → questions to ask → a schedule. Honesty rules, enforced by `buildPrepPlan`:
 *  - nothing personal is invented (invariant #3): a story is `real` only when it rests on an
 *    Evidence Bank entry or a knowledge-base chunk; otherwise it is a `suggested` slot that
 *    says "confirm or replace" and carries no made-up content;
 *  - no model answers: practice cards carry an outline of HOW to approach a question, never
 *    an answer to it;
 *  - the plan says what it rests on (the outlook's basis) — a plan built on a guessed loop
 *    says so.
 */

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a date like 2026-12-20");

/** Fixed time budgets: a 15-minute skim up to a week of evenings. */
export const PrepBudgetPreset = z.enum(["15m", "1h", "4h", "1d", "3d", "7d"]);
export type PrepBudgetPreset = z.infer<typeof PrepBudgetPreset>;

/** Either a fixed budget, or "my interview is on <date>" (study `hoursPerDay` until then). */
export const PrepBudget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("preset"), preset: PrepBudgetPreset }),
  z.object({
    kind: z.literal("date"),
    /** the interview day (YYYY-MM-DD); the plan schedules the days before it */
    date: IsoDate,
    hoursPerDay: z.number().min(0.5).max(12).default(2),
  }),
]);
export type PrepBudget = z.infer<typeof PrepBudget>;

/** Track focus (from the company type + role): shifts topic weight and the questions to ask. */
export const PrepTrack = z.enum(["trad", "startup", "ai"]);
export type PrepTrack = z.infer<typeof PrepTrack>;

/** Who sits across the table — decides what a round rewards and what to ask them. */
export const InterviewerLens = z.enum(["recruiter", "engineer", "hiring_manager", "staff", "founder"]);
export type InterviewerLens = z.infer<typeof InterviewerLens>;

/**
 * How well the candidate's material covers a topic:
 *  - `missing` the job wants it and nothing the candidate has shows it
 *  - `thin`    it's in their material, but not on the résumé they'd send
 *  - `strong`  the winning résumé shows it — a refresher only
 *  - `unknown` a staple of the round that résumés don't speak to (DSA patterns, estimation…)
 */
export const PrepCoverage = z.enum(["missing", "thin", "strong", "unknown"]);
export type PrepCoverage = z.infer<typeof PrepCoverage>;

/** 1 = do it even on a 15-minute budget, 2 = core, 3 = if there's time. */
export const PrepTier = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export type PrepTier = z.infer<typeof PrepTier>;

/** One topic of a round, with why it ranks where it does. */
export const PrepTopic = z.object({
  id: z.string(),
  label: z.string(),
  /** 0–1: how much the job asks for it (must-have skill > listed skill > round staple) */
  jdWeight: z.number().min(0).max(1),
  /** 0–1: how squarely this round tests it (known from the loop > typical for the round > adjacent) */
  relevance: z.number().min(0).max(1),
  coverage: PrepCoverage,
  /** jdWeight × relevance × gap factor — the sort key */
  score: z.number().min(0),
  tier: PrepTier,
  /** one line: "must-have (Kafka) · not in your material" */
  reason: z.string(),
  /** the JD skills that put it here (canonical ids) */
  skills: z.array(z.string()).default([]),
});
export type PrepTopic = z.infer<typeof PrepTopic>;

// ── cards (the `SCHEMA.md` shape, skeletons only — depth comes from expansion, M5) ──

/** A concept refresher: one line, keywords to be able to say, pitfalls. No long prose. */
export const ConceptCard = z.object({
  id: z.string(),
  topicId: z.string(),
  label: z.string(),
  tier: PrepTier,
  oneLiner: z.string(),
  keywords: z.array(z.string()),
  pitfalls: z.array(z.string()),
  /** a generic practice prompt for the topic (not company data) */
  practice: z.string(),
  coverage: PrepCoverage,
});
export type ConceptCard = z.infer<typeof ConceptCard>;

/**
 * A practice question with an outline approach. `bank` questions are paraphrased past
 * questions (with their basis and sources); `generic` ones are per-topic drills. The outline
 * is HOW to work it, never an answer.
 */
export const QuestionCard = z.object({
  id: z.string(),
  origin: z.enum(["bank", "generic"]),
  text: z.string(),
  roundType: RoundType,
  topics: z.array(z.string()).default([]),
  level: QuestionLevel.nullable().default(null),
  format: z.string().default("other"),
  /** bank only: where it came from and how often it was seen */
  basis: InterviewBasis.nullable().default(null),
  seenCount: z.number().int().nonnegative().default(0),
  sourceUrl: z.string().nullable().default(null),
  /** steps to work it (clarify → approach → build → test), never a model answer */
  outline: z.array(z.string()),
  /** an approach the source or the user gave, shown with its basis — not ours */
  givenApproach: z.string().nullable().default(null),
});
export type QuestionCard = z.infer<typeof QuestionCard>;

/**
 * A story to prepare for a behavioural theme. `real` rests on the candidate's own entry
 * (Evidence Bank id or knowledge chunk) and its STAR fields quote that material; `suggested`
 * is an empty slot ("Suggested (confirm): …") with prompts — never presented as real.
 */
export const StoryCard = z.object({
  id: z.string(),
  theme: z.string(),
  themeLabel: z.string(),
  kind: z.enum(["real", "suggested"]),
  title: z.string(),
  evidenceId: z.string().nullable().default(null),
  /** knowledge-base source, when the story comes from a note: "<doc title> › <heading>" */
  knowledgeRef: z.string().nullable().default(null),
  star: z.object({
    situation: z.string(),
    task: z.string(),
    action: z.string(),
    result: z.string(),
  }),
  /** what to check before saying it out loud (numbers, "I" vs "we", dates) */
  verify: z.array(z.string()),
});
export type StoryCard = z.infer<typeof StoryCard>;

/** A résumé claim an interviewer is likely to probe, and how to defend it from your own material. */
export const RedFlagCard = z.object({
  id: z.string(),
  kind: z.enum(["metric", "ownership", "tenure", "thin_skill"]),
  /** the claim as written (excerpt) */
  claim: z.string(),
  probe: z.string(),
  risk: z.string(),
  defence: z.string(),
  /** Evidence Bank entries that back it (empty = nothing in your material does) */
  evidenceIds: z.array(z.string()).default([]),
});
export type RedFlagCard = z.infer<typeof RedFlagCard>;

/** Questions worth asking one kind of interviewer. Generic, track-aware; nothing about you. */
export const AskCard = z.object({
  id: z.string(),
  lens: InterviewerLens,
  lensLabel: z.string(),
  questions: z.array(z.string()),
});
export type AskCard = z.infer<typeof AskCard>;

export const Flashcard = z.object({
  id: z.string(),
  front: z.string(),
  back: z.string(),
  topicId: z.string().nullable().default(null),
});
export type Flashcard = z.infer<typeof Flashcard>;

// ── checklist + schedule ──

export const PrepItemKind = z.enum(["concept", "question", "story", "red_flag", "ask", "flashcards"]);
export type PrepItemKind = z.infer<typeof PrepItemKind>;

export const PrepItemStatus = z.enum(["todo", "doing", "done", "skipped"]);
export type PrepItemStatus = z.infer<typeof PrepItemStatus>;

/**
 * One thing to do. `id` is `<kind>:<ref>` and stable across rebuilds when the same card
 * survives, so a rebuilt plan keeps its ticked boxes.
 */
export const PrepItem = z.object({
  id: z.string(),
  kind: PrepItemKind,
  /** the card id it works on */
  ref: z.string(),
  title: z.string(),
  tier: PrepTier,
  /** full-depth minutes, and the skim version used on short budgets */
  minutes: z.number().int().positive(),
  skimMinutes: z.number().int().positive(),
  /** round indexes (0-based) it serves */
  rounds: z.array(z.number().int().nonnegative()).default([]),
  /** sort key (higher first): round weight × topic score, by kind */
  priority: z.number().min(0),
});
export type PrepItem = z.infer<typeof PrepItem>;

export const PrepScheduleDay = z.object({
  /** 1-based */
  day: z.number().int().positive(),
  /** YYYY-MM-DD when the budget is an interview date, else null */
  date: IsoDate.nullable().default(null),
  minutes: z.number().int().nonnegative(),
  focus: z.string(),
  items: z.array(z.object({ itemId: z.string(), minutes: z.number().int().positive() })),
});
export type PrepScheduleDay = z.infer<typeof PrepScheduleDay>;

export const PrepSchedule = z.object({
  /** minutes the budget allows */
  totalMinutes: z.number().int().nonnegative(),
  /** minutes actually planned (≤ total) */
  plannedMinutes: z.number().int().nonnegative(),
  /** short budgets skim every card; longer ones work them in full */
  depth: z.enum(["skim", "full"]),
  days: z.array(PrepScheduleDay),
  /** items that didn't fit: do them if time allows */
  unscheduled: z.array(z.string()),
  /** one line of how the time was split */
  note: z.string(),
});
export type PrepSchedule = z.infer<typeof PrepSchedule>;

/** One round of the loop, prepared. */
export const PrepRoundPlan = z.object({
  index: z.number().int().nonnegative(),
  type: RoundType,
  name: z.string(),
  /** the source's own label for the round ("Round 2 – Machine Coding"), if any */
  sourceLabel: z.string().nullable().default(null),
  durationMin: z.number().int().positive().nullable().default(null),
  /** share of the prep time this round gets (0–1, all rounds sum to ~1) */
  weight: z.number().min(0).max(1),
  /** what the round tests, in one line */
  tests: z.string(),
  lens: InterviewerLens,
  /** what that interviewer is listening for */
  lensNote: z.string(),
  topics: z.array(PrepTopic),
  practice: z.array(QuestionCard),
  storyIds: z.array(z.string()).default([]),
  redFlagIds: z.array(z.string()).default([]),
  askId: z.string().nullable().default(null),
});
export type PrepRoundPlan = z.infer<typeof PrepRoundPlan>;

export const PrepPlan = z.object({
  version: z.number().int().positive(),
  postingId: z.string().nullable(),
  title: z.string(),
  companyName: z.string().nullable(),
  /** YYYY-MM-DD the plan was built for (dates in the schedule count from it) */
  builtFor: IsoDate,
  budget: PrepBudget,
  track: PrepTrack,
  /** the base résumé the plan was judged from (the job's winning résumé) */
  baseResume: z.object({ id: z.string().nullable(), slug: z.string().nullable(), name: z.string() }).nullable(),
  /** what the loop rests on, from the outlook */
  process: z.object({
    basis: InterviewBasis,
    basisLabel: z.string(),
    totalRounds: z.number().int().nonnegative(),
    confidence: z.number().min(0).max(1),
  }),
  rounds: z.array(PrepRoundPlan),
  concepts: z.array(ConceptCard),
  stories: z.array(StoryCard),
  redFlags: z.array(RedFlagCard),
  asks: z.array(AskCard),
  flashcards: z.array(Flashcard),
  items: z.array(PrepItem),
  schedule: PrepSchedule,
  /** what the plan couldn't know or had to guess, in plain words */
  notes: z.array(z.string()),
});
export type PrepPlan = z.infer<typeof PrepPlan>;

// ── storage records (packages/db, migration 0027) ──

/** A stored plan: one per (tenant, posting). `inputHash` decides when to rebuild. */
export const PrepPlanRecord = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  postingId: z.string().uuid(),
  baseResumeId: z.string().uuid().nullable().default(null),
  /** the preset ("4h"), or "date" when the budget is an interview date */
  budget: z.string(),
  interviewDate: IsoDate.nullable().default(null),
  plan: PrepPlan,
  inputHash: z.string(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
export type PrepPlanRecord = z.infer<typeof PrepPlanRecord>;

/** The tenant's progress on one plan item. Keyed (planId, kind, ref). */
export const PrepItemState = z.object({
  planId: z.string().uuid(),
  tenantId: z.string().uuid(),
  kind: PrepItemKind,
  ref: z.string(),
  status: PrepItemStatus.default("todo"),
  /** YYYY-MM-DD the schedule put it on, when the budget has dates */
  due: IsoDate.nullable().default(null),
  updatedAt: z.string().optional(),
});
export type PrepItemState = z.infer<typeof PrepItemState>;

/** `<kind>:<ref>` — the item id the plan, the store and the surfaces share. */
export function prepItemId(kind: PrepItemKind, ref: string): string {
  return `${kind}:${ref}`;
}

/** split an item id back into kind + ref (null when it isn't one) */
export function parsePrepItemId(id: string): { kind: PrepItemKind; ref: string } | null {
  const at = id.indexOf(":");
  if (at <= 0) return null;
  const kind = PrepItemKind.safeParse(id.slice(0, at));
  const ref = id.slice(at + 1);
  return kind.success && ref ? { kind: kind.data, ref } : null;
}
