import { z } from "zod";
import { LevelBand, RoleArchetype } from "../schema/enums.js";

/**
 * Interview research — the shapes every surface shares (invariant #6).
 *
 * Honesty first: every process, round and question carries where it came from (`basis` +
 * `sources`), and a guess is always labelled a guess. Nothing here ever feeds the match score
 * or filters a job (invariant #4) — it is prep information, not a ranking signal.
 *
 * We store STRUCTURE, never copied review prose: round types, durations, short paraphrased
 * question text and a source URL. That keeps us inside the terms of the sites candidates
 * report on and keeps the data useful across companies.
 */

/** Round taxonomy: the union of what candidates report and what companies publish. */
export const RoundType = z.enum([
  "recruiter_screen",
  "resume_walkthrough",
  "online_assessment",
  "dsa",
  "machine_coding",
  "lld",
  "system_design",
  "ai_system_design",
  "ai_assisted_coding",
  "take_home",
  "pair_programming",
  "domain_deep_dive",
  "project_deep_dive",
  "behavioral",
  "hiring_manager",
  "founder_cto",
  "bar_raiser",
  "hr_offer",
  "presentation",
  "reference_check",
  "other",
]);
export type RoundType = z.infer<typeof RoundType>;

/**
 * Where a process comes from, strongest first (`BASIS_RANK`):
 * - `stated`      the job description itself lists the steps
 * - `user`        the candidate's own loop with this company
 * - `reported`    other candidates' reports (AmbitionBox, Glassdoor, GfG… — captured locally)
 * - `agent`       researched by the user's AI agent, every claim with a source URL
 * - `first_party` the company's own "how we hire" page
 * - `guess`       the typical process for this kind of company (segment prior) — not company data
 */
export const InterviewBasis = z.enum(["stated", "user", "reported", "agent", "first_party", "guess"]);
export type InterviewBasis = z.infer<typeof InterviewBasis>;

export const BASIS_RANK: Record<InterviewBasis, number> = {
  stated: 6,
  user: 5,
  reported: 4,
  agent: 3,
  first_party: 2,
  guess: 1,
};

export const InterviewSourceKind = z.enum([
  "jd",
  "company_page",
  "ambitionbox",
  "glassdoor",
  "leetcode",
  "gfg",
  "reddit",
  "blind",
  "web",
  "user",
  "agent",
  "prior",
]);
export type InterviewSourceKind = z.infer<typeof InterviewSourceKind>;

export const InterviewSource = z.object({
  kind: InterviewSourceKind,
  url: z.string().url().nullable().default(null),
  /** when the source was read (ISO). */
  fetchedAt: z.string().nullable().default(null),
  /** short human note, e.g. "Glassdoor, 14 reports 2024–25" or "segment prior: Indian product startups". */
  note: z.string().max(300).nullable().default(null),
});
export type InterviewSource = z.infer<typeof InterviewSource>;

/** Company segment the prior table is keyed on (derived, see `companySegment`). */
export const CompanySegment = z.enum([
  "big_tech",
  "product_company",
  "product_startup",
  "it_services",
  "bank_finance",
  "global_capability_center",
  "unknown",
]);
export type CompanySegment = z.infer<typeof CompanySegment>;

/** Who the process applies to. Every field optional: a company-wide report has no role. */
export const InterviewScope = z.object({
  companyId: z.string().uuid().nullable().default(null),
  companyName: z.string().nullable().default(null),
  archetype: RoleArchetype.nullable().default(null),
  level: LevelBand.nullable().default(null),
  /** ISO 3166-1 alpha-2 of the office / market, e.g. "IN". */
  country: z.string().length(2).nullable().default(null),
  segment: CompanySegment.nullable().default(null),
});
export type InterviewScope = z.infer<typeof InterviewScope>;

export const QuestionFormat = z.enum(["coding", "design", "verbal", "mcq", "take_home", "sql", "debugging", "other"]);
export type QuestionFormat = z.infer<typeof QuestionFormat>;

/** How hard a question is pitched — the same ladder the prep cards use later. */
export const QuestionLevel = z.enum(["warmup", "core", "senior", "curveball"]);
export type QuestionLevel = z.infer<typeof QuestionLevel>;

export const InterviewRound = z.object({
  type: RoundType,
  /** the source's own label, e.g. "Round 2 - Machine Coding" (short). */
  label: z.string().max(120).nullable().default(null),
  format: z.enum(["online", "onsite", "phone", "video", "async"]).nullable().default(null),
  durationMin: z.number().int().positive().max(600).nullable().default(null),
  /** 1 (easy) … 5 (hard), when the source gives one. */
  difficulty: z.number().min(1).max(5).nullable().default(null),
  /** topic ids (see interview/topics.ts) this round covered or is known to cover. */
  topics: z.array(z.string()).default([]),
  /** OA specifics, when this is an online assessment. */
  platform: z.string().max(60).nullable().default(null),
  questionCount: z.number().int().positive().max(100).nullable().default(null),
  /** a short verbatim quote from the source that names this round (JD / company page only). */
  quote: z.string().max(300).nullable().default(null),
  notes: z.string().max(500).nullable().default(null),
});
export type InterviewRound = z.infer<typeof InterviewRound>;

/** A whole hiring process for a scope, with its provenance. */
export const InterviewProcess = z.object({
  rounds: z.array(InterviewRound),
  totalRounds: z.number().int().nonnegative(),
  /** typical time from first call to offer, in weeks. */
  timelineWeeks: z.number().positive().max(52).nullable().default(null),
  basis: InterviewBasis,
  sources: z.array(InterviewSource).default([]),
  /** how many independent reports this rests on (0 for stated / guess). */
  reportCount: z.number().int().nonnegative().default(0),
  observedFrom: z.string().nullable().default(null),
  observedTo: z.string().nullable().default(null),
  /** 0–1: how much to trust that THIS candidate's loop will look like this. */
  confidence: z.number().min(0).max(1),
  scope: InterviewScope,
  /** bumped when the parser / prior changes, so stored rows re-derive once. */
  parseVersion: z.number().int().default(1),
});
export type InterviewProcess = z.infer<typeof InterviewProcess>;

/** One past question, paraphrased (≤ 300 chars) — never a copied write-up. */
export const InterviewQuestion = z.object({
  id: z.string().uuid(),
  /** null = shared public-source data; set = this tenant's own (their loops, agent research). */
  tenantId: z.string().uuid().nullable().default(null),
  scope: InterviewScope,
  roundType: RoundType,
  text: z.string().min(5).max(300),
  topics: z.array(z.string()).default([]),
  format: QuestionFormat.default("other"),
  level: QuestionLevel.nullable().default(null),
  difficulty: z.number().min(1).max(5).nullable().default(null),
  /** how many reports mention it (dedup merges bump this). */
  seenCount: z.number().int().positive().default(1),
  lastSeen: z.string().nullable().default(null),
  basis: InterviewBasis,
  sources: z.array(InterviewSource).min(1),
  /** a short approach / outline, when the source or the user gave one — labelled by `basis`. */
  approach: z.string().max(1500).nullable().default(null),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
export type InterviewQuestion = z.infer<typeof InterviewQuestion>;

/** One observed loop (a candidate report, the user's own loop, or an agent's finding). */
export const InterviewReport = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid().nullable().default(null),
  scope: InterviewScope,
  basis: InterviewBasis,
  /** when the loop happened (ISO date or YYYY-MM), if known. */
  happenedAt: z.string().nullable().default(null),
  outcome: z.enum(["offer", "rejected", "withdrew", "pending", "unknown"]).default("unknown"),
  process: z.object({
    rounds: z.array(InterviewRound),
    timelineWeeks: z.number().positive().max(52).nullable().default(null),
  }),
  sources: z.array(InterviewSource).min(1),
  /** dedup key: same source URL (or same text hash) for the same tenant updates in place. */
  sourceKey: z.string(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});
export type InterviewReport = z.infer<typeof InterviewReport>;

/**
 * What an AI agent (MCP tool or a pasted chatbot reply) submits after researching a
 * company + role. Lenient on input — `normalizeResearchSubmission` drops what it can't stand
 * behind (no source URL, over-long text, unknown round types) and says why.
 */
export const InterviewResearchSubmission = z.object({
  company: z.string().min(1),
  role: z.string().nullable().optional(),
  level: z.string().nullable().optional(),
  country: z.string().nullable().optional(),
  summary: z.string().max(2000).nullable().optional(),
  process: z
    .object({
      rounds: z.array(z.record(z.unknown())).default([]),
      timelineWeeks: z.number().nullable().optional(),
      sources: z.array(z.unknown()).default([]),
    })
    .nullable()
    .optional(),
  reports: z.array(z.record(z.unknown())).default([]),
  questions: z.array(z.record(z.unknown())).default([]),
  /** what the agent looked for and couldn't find — shown to the user, never filled in. */
  unknowns: z.array(z.string()).default([]),
});
export type InterviewResearchSubmission = z.infer<typeof InterviewResearchSubmission>;

/** One of the caller's own reports, as the outlook lists it (so it can be shown and deleted). */
export interface InterviewOwnReport {
  id: string;
  basis: InterviewBasis;
  happenedAt: string | null;
  outcome: InterviewReport["outcome"];
  /** the round sequence, for a one-line summary */
  rounds: RoundType[];
  sources: InterviewSource[];
  archetype: InterviewScope["archetype"];
  updatedAt: string | null;
}

/** One of the caller's own questions, as the outlook lists it. */
export interface InterviewOwnQuestion {
  id: string;
  basis: InterviewBasis;
  roundType: RoundType;
  text: string;
  sources: InterviewSource[];
  updatedAt: string | null;
}

/** What the service returns for a job: the best process plus everything else we know. */
export interface InterviewOutlook {
  postingId: string | null;
  scope: InterviewScope;
  /** the strongest-basis process for this scope (always present: falls back to the prior). */
  best: InterviewProcess;
  /** other processes we hold for this company/role (weaker basis or other scopes). */
  alternatives: InterviewProcess[];
  /** the online assessment, if any round is one — surfaced on its own for quick prep. */
  onlineAssessment: InterviewRound | null;
  /** top past questions for this scope, grouped by round type, best first. */
  questions: Array<{ roundType: RoundType; items: InterviewQuestion[] }>;
  /** what we don't know yet, in plain words ("no reported loops for this company"). */
  gaps: string[];
  /** when the freshest underlying source was read. */
  freshAt: string | null;
  /**
   * The caller's OWN items for this company (their notes, captures, agent research), with ids
   * so a surface can list and delete them. Shared rows (tenant null) never appear here.
   */
  own: { reports: InterviewOwnReport[]; questions: InterviewOwnQuestion[] };
}
