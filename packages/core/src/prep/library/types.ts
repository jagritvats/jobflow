import type { PrepTier } from "../schema.js";

/**
 * One concept-library entry (plan §5): a SKELETON per interview topic — one line, the words
 * to be able to say, the classic mistakes, and a generic practice prompt. No long prose and no
 * links: depth comes from expansion (M5) or the candidate's own notes. Keyed by the topic ids
 * in `interview/topics.ts`.
 *
 * `tier` is how often the topic comes up for rounds that test it: 1 = nearly always,
 * 2 = common, 3 = specialist.
 */
export interface ConceptEntry {
  id: string;
  tier: PrepTier;
  oneLiner: string;
  keywords: readonly string[];
  pitfalls: readonly string[];
  practice: string;
}
