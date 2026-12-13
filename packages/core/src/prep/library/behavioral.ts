import type { ConceptEntry } from "./types.js";

/**
 * Behavioural themes. These are about HOW to tell a story, never what the story is: the
 * story itself comes from the candidate's own material (a `real` story card) or stays an
 * empty `suggested` slot.
 */
export const BEHAVIORAL_CONCEPTS: readonly ConceptEntry[] = [
  {
    id: "behavioral.ownership",
    tier: 1,
    oneLiner: "Show a problem you took end to end: what you decided, what you did, what changed.",
    keywords: ["situation in one line", "your decision", "what you did (I, not we)", "measurable result", "what you'd change"],
    pitfalls: ["Narrating the team's work as yours", "No result, or a result you can't explain"],
    practice: "Tell one ownership story in two minutes, out loud, timed.",
  },
  {
    id: "behavioral.conflict",
    tier: 1,
    oneLiner: "A disagreement handled with data and respect, ending in a decision both sides could live with.",
    keywords: ["the other view, fairly stated", "what you proposed", "how it was decided", "the relationship after"],
    pitfalls: ["Making the other person the villain", "A story where you were simply right"],
    practice: "Tell a disagreement story where you state the other side's reasoning before yours.",
  },
  {
    id: "behavioral.failure",
    tier: 1,
    oneLiner: "Something that went wrong, your part in it, and what you changed afterwards.",
    keywords: ["what broke", "your share of the cause", "how it was fixed", "the change that stuck"],
    pitfalls: ["A fake failure ('I work too hard')", "Blaming others"],
    practice: "Tell a failure story that ends with a concrete change you made to how you work.",
  },
  {
    id: "behavioral.leadership",
    tier: 2,
    oneLiner: "Moving people or decisions forward without (or beyond) formal authority.",
    keywords: ["influence without authority", "mentoring", "setting direction", "unblocking others"],
    pitfalls: ["Title-based leadership only", "No sign of what others gained"],
    practice: "Tell a story where you got a decision made or helped someone grow.",
  },
  {
    id: "behavioral.ambiguity",
    tier: 1,
    oneLiner: "Unclear goals or too much to do: how you scoped, prioritised and still shipped.",
    keywords: ["what was unclear", "how you narrowed it", "trade-offs made", "what you shipped first"],
    pitfalls: ["Waiting for clarity instead of creating it", "No trade-off named"],
    practice: "Tell a story where you cut scope to ship; name what you deliberately left out.",
  },
  {
    id: "behavioral.motivation",
    tier: 1,
    oneLiner: "Why this role, why now, why you — specific to the company, true to your path.",
    keywords: ["tell me about yourself (90 seconds)", "why this company", "why you're moving", "what you want next"],
    pitfalls: ["Generic praise of the company", "Negativity about a current employer"],
    practice: "Write and say a 90-second 'tell me about yourself' that ends at this role.",
  },
];
