import { PrepBudgetPreset, type PrepBudget } from "./schema.js";

/**
 * Time budgets → minutes and study days. Presets are a working estimate of focused time, not
 * wall-clock: "1d" is one full day of study (6 h), "3d" three evenings-plus (3 h each), "7d"
 * a week of two-hour sessions. An interview date studies `hoursPerDay` on each day before it.
 */

const PRESET: Record<PrepBudgetPreset, { days: number; minutesPerDay: number }> = {
  "15m": { days: 1, minutesPerDay: 15 },
  "1h": { days: 1, minutesPerDay: 60 },
  "4h": { days: 1, minutesPerDay: 240 },
  "1d": { days: 1, minutesPerDay: 360 },
  "3d": { days: 3, minutesPerDay: 180 },
  "7d": { days: 7, minutesPerDay: 120 },
};

/** a date-budget schedule never runs longer than this; further out, the plan covers the last stretch */
export const PREP_MAX_DAYS = 28;

const DAY_MS = 86_400_000;

/** YYYY-MM-DD → UTC midnight ms (NaN when it isn't a real date) */
function dayMs(d: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return NaN;
  const t = Date.parse(`${d}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d ? t : NaN;
}

/** `d` plus `n` days, YYYY-MM-DD */
export function addDays(d: string, n: number): string {
  return new Date(dayMs(d) + n * DAY_MS).toISOString().slice(0, 10);
}

/** whole days from `a` to `b` (negative when b is earlier) */
export function daysBetween(a: string, b: string): number {
  return Math.round((dayMs(b) - dayMs(a)) / DAY_MS);
}

/** true for a real calendar date written YYYY-MM-DD */
export function isIsoDate(d: string): boolean {
  return Number.isFinite(dayMs(d));
}

export interface BudgetShape {
  /** study days, in order; `date` set only for an interview-date budget */
  days: Array<{ date: string | null; minutes: number }>;
  totalMinutes: number;
  /** short budgets skim each card instead of working it */
  depth: "skim" | "full";
  /** a caveat to show (interview is today, schedule capped…) */
  note: string | null;
}

/**
 * The days and minutes a budget gives, counted from `today` (YYYY-MM-DD). For a date budget the
 * study days are today … the day before the interview; an interview today (or already past)
 * gets one short same-day session.
 */
export function budgetShape(budget: PrepBudget, today: string): BudgetShape {
  if (budget.kind === "preset") {
    const p = PRESET[budget.preset];
    const total = p.days * p.minutesPerDay;
    return {
      days: Array.from({ length: p.days }, () => ({ date: null, minutes: p.minutesPerDay })),
      totalMinutes: total,
      depth: total <= 60 ? "skim" : "full",
      note: null,
    };
  }
  const perDay = Math.round(budget.hoursPerDay * 60);
  const until = daysBetween(today, budget.date);
  if (!Number.isFinite(until) || until <= 0) {
    const minutes = Math.min(perDay, 90);
    return {
      days: [{ date: today, minutes }],
      totalMinutes: minutes,
      depth: "skim",
      note: until === 0 ? "The interview is today: one short skim of the essentials." : "That interview date has passed: one short skim, in case it moved.",
    };
  }
  const n = Math.min(until, PREP_MAX_DAYS);
  const first = until - n; // when capped, start closer to the interview
  const days = Array.from({ length: n }, (_, i) => ({ date: addDays(today, first + i), minutes: perDay }));
  const total = n * perDay;
  return {
    days,
    totalMinutes: total,
    depth: total <= 60 ? "skim" : "full",
    note: until > PREP_MAX_DAYS ? `The interview is ${until} days away; the schedule covers the last ${PREP_MAX_DAYS}.` : null,
  };
}

/**
 * Read a budget the way people type it: "15m", "1h", "4h", "1d", "3d", "7d", or an interview
 * date "2026-12-20" (optionally with hours per day). Returns null for anything else.
 */
export function parsePrepBudget(input: { budget?: string | null; date?: string | null; hoursPerDay?: number | null }): PrepBudget | null {
  const date = input.date?.trim();
  if (date) {
    if (!isIsoDate(date)) return null;
    const h = input.hoursPerDay;
    return { kind: "date", date, hoursPerDay: h != null && Number.isFinite(h) ? Math.min(12, Math.max(0.5, h)) : 2 };
  }
  const raw = (input.budget ?? "").trim().toLowerCase().replace(/\s+/g, "");
  if (!raw) return null;
  if (isIsoDate(raw)) return parsePrepBudget({ date: raw, hoursPerDay: input.hoursPerDay ?? null });
  const alias: Record<string, PrepBudgetPreset> = { "15min": "15m", "60m": "1h", "1hr": "1h", "4hr": "4h", "1day": "1d", "3days": "3d", "7days": "7d", "1w": "7d", "1week": "7d" };
  const p = PrepBudgetPreset.safeParse(alias[raw] ?? raw);
  return p.success ? { kind: "preset", preset: p.data } : null;
}

/** "4h", "interview 2026-12-20 (2 h/day)" */
export function describeBudget(b: PrepBudget): string {
  if (b.kind === "preset") {
    const words: Record<PrepBudgetPreset, string> = { "15m": "15 minutes", "1h": "1 hour", "4h": "4 hours", "1d": "1 day", "3d": "3 days", "7d": "7 days" };
    return words[b.preset];
  }
  return `interview on ${b.date} (${b.hoursPerDay} h/day)`;
}
