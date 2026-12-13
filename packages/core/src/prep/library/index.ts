import { TOPIC_BY_ID } from "../../interview/topics.js";
import { BEHAVIORAL_CONCEPTS } from "./behavioral.js";
import { DESIGN_CONCEPTS } from "./design.js";
import { DSA_CONCEPTS } from "./dsa.js";
import { ENGINEERING_CONCEPTS } from "./engineering.js";
import type { ConceptEntry } from "./types.js";

export type { ConceptEntry } from "./types.js";

/** The concept library (plan §5): one skeleton entry per interview topic id. Data, not prose. */
export const CONCEPT_LIBRARY: readonly ConceptEntry[] = [...DSA_CONCEPTS, ...DESIGN_CONCEPTS, ...ENGINEERING_CONCEPTS, ...BEHAVIORAL_CONCEPTS];

const BY_ID: ReadonlyMap<string, ConceptEntry> = new Map(CONCEPT_LIBRARY.map((c) => [c.id, c]));

/**
 * The library entry for a topic id. A topic the library doesn't cover yet gets a bare
 * skeleton built from its taxonomy label (tier 2, no keywords) — never invented detail.
 */
export function conceptFor(topicId: string): ConceptEntry {
  const hit = BY_ID.get(topicId);
  if (hit) return hit;
  const label = TOPIC_BY_ID.get(topicId)?.label ?? topicId;
  return { id: topicId, tier: 2, oneLiner: `${label}: review the fundamentals.`, keywords: [], pitfalls: [], practice: `Practise one ${label.toLowerCase()} question out loud.` };
}

/** true when the library has a written entry for the topic (not a fallback skeleton) */
export function hasConcept(topicId: string): boolean {
  return BY_ID.has(topicId);
}
