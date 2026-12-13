import { budgetShape, describeBudget } from "./budget.js";
import type { PrepBudget, PrepItem, PrepRoundPlan, PrepSchedule, PrepScheduleDay, PrepTier } from "./schema.js";

/**
 * Split a budget across the plan (plan §5 "Schedule"):
 *  1. tiers decide what a short route may hold (15 m: tier 1 only; 1 h: tiers 1–2);
 *  2. each round gets its share of the time (round weight × gap), filled with its own items
 *     by priority; what's left is filled globally by priority;
 *  3. multi-day budgets learn the weakest things first and keep the last day for review —
 *     stories out loud, red flags, flashcards, questions to ask.
 * Pure and deterministic; an item that doesn't fit is listed as "if time", never dropped.
 */

const REVIEW_KINDS = new Set<PrepItem["kind"]>(["red_flag", "ask", "flashcards"]);

/** tiers a route of this many minutes may hold */
function maxTierFor(totalMinutes: number): PrepTier {
  if (totalMinutes <= 30) return 1;
  if (totalMinutes <= 90) return 2;
  return 3;
}

function isReview(it: PrepItem): boolean {
  // rehearsing a real story is review; finding a story for an empty slot is work
  return REVIEW_KINDS.has(it.kind) || (it.kind === "story" && !it.ref.endsWith(":suggested"));
}

export function buildSchedule(items: readonly PrepItem[], rounds: readonly PrepRoundPlan[], budget: PrepBudget, today: string): PrepSchedule {
  const shape = budgetShape(budget, today);
  const cost = (it: PrepItem) => (shape.depth === "skim" ? it.skimMinutes : it.minutes);
  const maxTier = maxTierFor(shape.totalMinutes);
  const eligible = items.filter((it) => it.tier <= maxTier);
  const chosen = new Set<string>();
  let left = shape.totalMinutes;

  // pass 0: a multi-day plan always keeps its review (flashcards, red flags) for the last day
  if (shape.days.length >= 2) {
    for (const it of eligible) {
      if (it.kind !== "flashcards" && it.kind !== "red_flag") continue;
      const c = cost(it);
      if (c > left) continue;
      chosen.add(it.id);
      left -= c;
    }
  }
  // pass 1: each round's share, its own items by priority (a shared item counts once)
  const byShare = [...rounds].sort((a, b) => b.weight - a.weight || a.index - b.index);
  for (const r of byShare) {
    let alloc = Math.floor(shape.totalMinutes * r.weight);
    for (const it of eligible) {
      if (chosen.has(it.id) || !it.rounds.includes(r.index)) continue;
      const c = cost(it);
      if (c > alloc || c > left) continue;
      chosen.add(it.id);
      alloc -= c;
      left -= c;
    }
  }
  // pass 2: whatever time is left, globally by priority
  for (const it of eligible) {
    if (chosen.has(it.id)) continue;
    const c = cost(it);
    if (c > left) continue;
    chosen.add(it.id);
    left -= c;
  }

  // lay the chosen items out over the days
  const picked = items.filter((it) => chosen.has(it.id));
  const multi = shape.days.length >= 2;
  const learn = multi ? picked.filter((it) => !isReview(it)) : picked;
  // the last day's order: flashcards, red flags, stories out loud, then questions to ask
  const reviewRank = (it: PrepItem) => (it.kind === "flashcards" ? 0 : it.kind === "red_flag" ? 1 : it.kind === "story" ? 2 : 3);
  const review = multi ? picked.filter(isReview).sort((a, b) => reviewRank(a) - reviewRank(b) || b.priority - a.priority) : [];
  const days: PrepScheduleDay[] = shape.days.map((d, i) => ({ day: i + 1, date: d.date, minutes: 0, focus: "", items: [] }));
  const room = shape.days.map((d) => d.minutes);
  const placed = new Set<string>();
  /** the first day in `order` with room for it */
  const place = (it: PrepItem, order: number[]) => {
    const c = cost(it);
    for (const d of order) {
      if (room[d]! >= c) {
        days[d]!.items.push({ itemId: it.id, minutes: c });
        days[d]!.minutes += c;
        room[d]! -= c;
        placed.add(it.id);
        return;
      }
    }
  };
  const last = days.length - 1;
  const forward = days.map((_, i) => i);
  if (multi) {
    const before = forward.slice(0, last);
    // reserve the last day for review first, then learn on the days before it; spill-over
    // learning lands on the last day, spill-over review as late as it fits
    for (const it of review) place(it, [last]);
    for (const it of learn) place(it, before);
    for (const it of learn) if (!placed.has(it.id)) place(it, [last]);
    for (const it of review) if (!placed.has(it.id)) place(it, [...before].reverse());
  } else {
    for (const it of learn) place(it, forward);
  }

  const titleOf = new Map(items.map((it) => [it.id, it.title]));
  for (const [i, d] of days.entries()) {
    if (!d.items.length) d.focus = "Rest, or catch up on anything left over.";
    else if (multi && i === last) d.focus = "Review: stories out loud, red flags, flashcards, your questions to ask.";
    else {
      const firsts = d.items
        .slice(0, 2)
        .map((x) => titleOf.get(x.itemId) ?? x.itemId)
        .map((t) => t.replace(/^(Practise|Defend|Rehearse your|Find a):?\s*/i, "").replace(/:\s*(learn|refresh)$/i, ""));
      d.focus = `${i === 0 ? "Weakest first" : "Next"}: ${firsts.join("; ")}`;
    }
  }

  const planned = days.reduce((s, d) => s + d.minutes, 0);
  const unscheduled = items.filter((it) => !placed.has(it.id)).map((it) => it.id);
  const parts = [
    `${describeBudget(budget)}: ${planned} of ${shape.totalMinutes} minutes planned across ${rounds.length} round${rounds.length === 1 ? "" : "s"}, weakest areas first`,
    shape.depth === "skim" ? "skim depth (read each card and outline it, don't work it through)" : null,
    maxTier < 3 ? `only tier ${maxTier === 1 ? "1" : "1–2"} items fit this budget` : null,
    shape.note,
  ].filter(Boolean);
  return {
    totalMinutes: shape.totalMinutes,
    plannedMinutes: planned,
    depth: shape.depth,
    days,
    unscheduled,
    note: `${parts.join("; ")}.`.replace(/\.\.$/, "."),
  };
}

/** item id → the date the schedule put it on (date budgets only) */
export function dueDates(schedule: PrepSchedule): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of schedule.days) if (d.date) for (const x of d.items) out.set(x.itemId, d.date);
  return out;
}
