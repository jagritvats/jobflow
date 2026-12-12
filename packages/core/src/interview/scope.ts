import { LevelBandOrder } from "../schema/enums.js";
import { normCompany } from "../normalize/titles.js";
import type { InterviewScope } from "./schema.js";

/**
 * Who a process / question applies to, compared. A company is matched by registry id when both
 * sides have one, else by normalized name — research pasted for "Acme Pvt Ltd" before the
 * company was in the registry still belongs to "Acme".
 */

/** the normalized company name a scope names ("" when none). */
export function scopeCompanyNorm(scope: Pick<InterviewScope, "companyName">): string {
  return scope.companyName ? normCompany(scope.companyName) : "";
}

/**
 * A stable company key for dedup: the normalized NAME first (it doesn't change when a company
 * is later registered and gains an id), else the id, else "any".
 */
export function companyKeyOf(scope: Pick<InterviewScope, "companyId" | "companyName">): string {
  const norm = scopeCompanyNorm(scope);
  if (norm) return `n:${norm}`;
  if (scope.companyId) return `id:${scope.companyId}`;
  return "any";
}

export function sameCompany(
  a: Pick<InterviewScope, "companyId" | "companyName">,
  b: Pick<InterviewScope, "companyId" | "companyName">,
): boolean {
  if (a.companyId && b.companyId) return a.companyId === b.companyId;
  const na = scopeCompanyNorm(a);
  return !!na && na === scopeCompanyNorm(b);
}

/**
 * How closely `s` describes the `target` scope (higher = closer): same company dominates, then
 * the role, then the level (adjacent bands count half), then the market and the segment.
 * Used to order processes of the same basis and to weight past questions.
 */
export function scopeMatch(s: InterviewScope, target: InterviewScope): number {
  let score = 0;
  if (sameCompany(s, target)) score += 4;
  if (s.archetype && target.archetype && s.archetype === target.archetype) score += 2;
  if (s.level && target.level) {
    const d = Math.abs(LevelBandOrder[s.level] - LevelBandOrder[target.level]);
    score += d === 0 ? 1 : d === 1 ? 0.5 : 0;
  }
  if (s.country && target.country && s.country === target.country) score += 0.5;
  if (s.segment && target.segment && s.segment === target.segment && s.segment !== "unknown") score += 0.5;
  return score;
}

/** a scope with every field unknown — the base the builders fill in. */
export function emptyScope(over: Partial<InterviewScope> = {}): InterviewScope {
  return { companyId: null, companyName: null, archetype: null, level: null, country: null, segment: null, ...over };
}
