import type { InterviewBasis, InterviewQuestion, InterviewScope, InterviewSource, RoundType } from "./schema.js";
import { BASIS_RANK } from "./schema.js";
import { companyKeyOf, sameCompany } from "./scope.js";

/**
 * The past-question bank (plan §4, M2): dedup, merge and ranking. Questions are short
 * paraphrases (≤ 300 chars) with sources — never a copied write-up. The same question reported
 * twice for one company is ONE question seen twice; a second sighting from a source we already
 * hold is not a new sighting (re-importing the same research must not inflate counts).
 */

export const QUESTION_MAX_CHARS = 300;

const STOP = new Set([
  "a", "an", "the", "of", "to", "in", "on", "for", "and", "or", "is", "are", "was", "be", "with", "you", "your",
  "how", "would", "will", "can", "could", "do", "does", "we", "i", "it", "its", "this", "that", "given", "using",
  "from", "by", "at", "as", "into", "what", "which", "q", "question", "asked", "me", "us", "please",
]);

/** lower-case, punctuation-free, single-spaced; a leading "Q3:" / "Question:" dropped. */
export function normalizeQuestionText(text: string): string {
  return (text ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/^\s*(?:q(?:uestion)?\s*\d*\s*[:.)\-–]\s*)/, "")
    .replace(/[^a-z0-9+#\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** content words of a question, in order, plurals folded ("arrays" ≈ "array"). */
export function questionTokens(text: string): string[] {
  return normalizeQuestionText(text)
    .split(" ")
    .filter((w) => w && !STOP.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
}

/**
 * Dedup key: same company + the same content words. Stored as `question_key`, unique per
 * (tenant, key) — an exact key, so near-duplicates that differ in a word are merged at read
 * time by `rankQuestions` (`similarQuestions`) instead.
 */
export function questionKey(scope: Pick<InterviewScope, "companyId" | "companyName">, text: string): string {
  return `${companyKeyOf(scope)}|${questionTokens(text).slice(0, 24).join(" ")}`;
}

/** two question texts that say the same thing (≥ 80% of their content words shared). */
export function similarQuestions(a: string, b: string): boolean {
  const ta = new Set(questionTokens(a));
  const tb = new Set(questionTokens(b));
  if (!ta.size || !tb.size) return false;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter) >= 0.8;
}

/**
 * Cap a question at `max` chars at a sentence boundary (else a word boundary, with "…"), and
 * say whether it was cut — callers surface that rather than silently trimming.
 */
export function capQuestionText(text: string, max = QUESTION_MAX_CHARS): { text: string; truncated: boolean } {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return { text: t, truncated: false };
  const cut = t.slice(0, max);
  const sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  if (sentence >= max * 0.4) return { text: cut.slice(0, sentence + 1).trim(), truncated: true };
  const sp = cut.lastIndexOf(" ", max - 2);
  return { text: `${(sp > max * 0.5 ? cut.slice(0, sp) : cut.slice(0, max - 1)).trimEnd()}…`, truncated: true };
}

/**
 * What makes two sources "the same sighting": the URL when there is one; else the kind + note
 * + day (a user pasting the same notes twice in a day is one sighting, two loops are two).
 */
export function sourceIdentity(s: Pick<InterviewSource, "kind" | "url" | "note" | "fetchedAt">): string {
  if (s.url) return `url:${s.url.replace(/[#?].*$/, "").replace(/\/+$/, "").toLowerCase()}`;
  return `${s.kind}:${(s.note ?? "").toLowerCase()}:${(s.fetchedAt ?? "").slice(0, 10)}`;
}

/** sources a ∪ b, deduped by `sourceIdentity`, a's first, capped. */
export function mergeSources(a: readonly InterviewSource[], b: readonly InterviewSource[], cap = 20): InterviewSource[] {
  const seen = new Set<string>();
  const out: InterviewSource[] = [];
  for (const s of [...a, ...b]) {
    const id = sourceIdentity(s);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(s);
    if (out.length >= cap) break;
  }
  return out;
}

const time = (d: string | null | undefined): number => {
  if (!d) return NaN;
  const t = new Date(/^\d{4}-\d{2}$/.test(d) ? `${d}-01` : d).getTime();
  return Number.isFinite(t) ? t : NaN;
};

/** the later of two dates (either may be missing), as stored. */
export function laterDate(a: string | null | undefined, b: string | null | undefined): string | null {
  const [ta, tb] = [time(a), time(b)];
  if (!Number.isFinite(ta)) return Number.isFinite(tb) ? (b ?? null) : null;
  if (!Number.isFinite(tb)) return a ?? null;
  return ta >= tb ? (a ?? null) : (b ?? null);
}

/**
 * Merge an incoming copy of a question into the stored one (same tenant + key). The stored id,
 * text and createdAt stay; the count grows only when the incoming copy brings a source we don't
 * hold (a new sighting), by its own count; sources merge; `lastSeen` is the later; a stronger
 * basis and a known round type / format / level replace weaker or unknown ones.
 */
export function mergeQuestion(existing: InterviewQuestion, incoming: InterviewQuestion, now: string = new Date().toISOString()): InterviewQuestion {
  const held = new Set(existing.sources.map(sourceIdentity));
  const fresh = incoming.sources.some((s) => !held.has(sourceIdentity(s)));
  return {
    ...existing,
    roundType: existing.roundType === "other" ? incoming.roundType : existing.roundType,
    topics: [...new Set([...existing.topics, ...incoming.topics])].slice(0, 12),
    format: existing.format === "other" ? incoming.format : existing.format,
    level: existing.level ?? incoming.level,
    difficulty: existing.difficulty ?? incoming.difficulty,
    seenCount: existing.seenCount + (fresh ? incoming.seenCount : 0),
    lastSeen: laterDate(existing.lastSeen, incoming.lastSeen),
    basis: BASIS_RANK[incoming.basis] > BASIS_RANK[existing.basis] ? incoming.basis : existing.basis,
    sources: mergeSources(existing.sources, incoming.sources),
    approach: existing.approach ?? incoming.approach,
    // a company-wide copy learns the role / level from a scoped one, never the other way round
    scope: {
      ...existing.scope,
      companyId: existing.scope.companyId ?? incoming.scope.companyId,
      archetype: existing.scope.archetype ?? incoming.scope.archetype,
      level: existing.scope.level ?? incoming.scope.level,
      country: existing.scope.country ?? incoming.scope.country,
      segment: existing.scope.segment ?? incoming.scope.segment,
    },
    updatedAt: now,
  };
}

const BASIS_WEIGHT: Record<InterviewBasis, number> = { stated: 1, user: 1.1, reported: 1, agent: 0.9, first_party: 1, guess: 0.5 };

/** how much a question of scope `q` tells a candidate for `target`. */
function scopeWeight(q: InterviewScope, target: InterviewScope): number {
  const arch = !!q.archetype && q.archetype === target.archetype;
  if (sameCompany(q, target)) return arch ? 1 : q.archetype == null ? 0.85 : 0.7;
  const seg = !!q.segment && q.segment !== "unknown" && q.segment === target.segment;
  if (seg && arch) return 0.4;
  if (seg) return 0.25;
  return 0.1;
}

function recencyWeight(lastSeen: string | null, now: number): number {
  const t = time(lastSeen);
  if (!Number.isFinite(t)) return 0.6;
  const months = (now - t) / (30.44 * 86_400_000);
  return months <= 12 ? 1 : months <= 24 ? 0.75 : 0.5;
}

/** the ranking score `rankQuestions` sorts on (exported for display / tests). */
export function questionScore(q: InterviewQuestion, target: InterviewScope, now = Date.now()): number {
  return (1 + Math.log2(Math.max(1, q.seenCount))) * recencyWeight(q.lastSeen, now) * scopeWeight(q.scope, target) * BASIS_WEIGHT[q.basis];
}

/**
 * Past questions for a scope, best first: near-duplicates of the same company merged (counts
 * and sources combined), then ranked by seenCount × recency × scope match (same company + role
 * > same company > same segment + role) × basis.
 */
export function rankQuestions(
  questions: readonly InterviewQuestion[],
  scope: InterviewScope,
  opts: { limit?: number; now?: number } = {},
): InterviewQuestion[] {
  const now = opts.now ?? Date.now();
  const merged: InterviewQuestion[] = [];
  const byKey = new Map<string, number>();
  for (const q of questions) {
    const key = questionKey(q.scope, q.text);
    let at = byKey.get(key);
    if (at == null) at = merged.findIndex((m) => sameCompany(m.scope, q.scope) && similarQuestions(m.text, q.text));
    if (at != null && at >= 0) {
      merged[at] = mergeQuestion(merged[at]!, q, merged[at]!.updatedAt ?? new Date(now).toISOString());
      byKey.set(key, at);
    } else {
      byKey.set(key, merged.length);
      merged.push(q);
    }
  }
  const ranked = merged
    .map((q) => ({ q, s: questionScore(q, scope, now) }))
    .sort((a, b) => b.s - a.s || b.q.seenCount - a.q.seenCount || a.q.text.localeCompare(b.q.text))
    .map((x) => x.q);
  return opts.limit != null ? ranked.slice(0, Math.max(0, opts.limit)) : ranked;
}

/** ranked questions grouped by round type, groups in the order their best question ranks. */
export function groupQuestionsByRound(questions: readonly InterviewQuestion[]): Array<{ roundType: RoundType; items: InterviewQuestion[] }> {
  const groups = new Map<RoundType, InterviewQuestion[]>();
  for (const q of questions) {
    const list = groups.get(q.roundType) ?? [];
    list.push(q);
    groups.set(q.roundType, list);
  }
  return [...groups.entries()].map(([roundType, items]) => ({ roundType, items }));
}
