import "server-only";
import { z } from "zod";
import { PrepItemStatus, PrepTrack, parsePrepBudget, type PrepBudget } from "@jobflow/core";

/**
 * Shared pieces of the /api/prep routes: reading a budget (preset or interview date) and the
 * request bodies. The plan itself is built by @jobflow/service (`getPrepPlan`).
 */

const blank = (v: string | null | undefined) => (v == null || v.trim() === "" ? undefined : v.trim());

/** `{ budget?, date?, hoursPerDay? }` → a budget; undefined = none given; null = given but unreadable */
export function readBudget(b: { budget?: string | null; date?: string | null; hoursPerDay?: number | string | null }): PrepBudget | null | undefined {
  const budget = blank(b.budget ?? null);
  const date = blank(b.date ?? null);
  if (!budget && !date) return undefined;
  const hours = b.hoursPerDay == null || b.hoursPerDay === "" ? null : Number(b.hoursPerDay);
  if (hours != null && !(hours >= 0.5 && hours <= 12)) return null;
  return parsePrepBudget({ budget: budget ?? null, date: date ?? null, hoursPerDay: hours });
}

export const BUDGET_HELP = "Budget must be 15m, 1h, 4h, 1d, 3d or 7d, or an interview date (YYYY-MM-DD) with 0.5–12 hours a day.";

export const PlanBody = z.object({
  postingId: z.string().uuid("postingId must be an id."),
  budget: z.string().max(20).optional(),
  date: z.string().max(10).optional(),
  hoursPerDay: z.number().optional(),
  track: PrepTrack.optional(),
  rebuild: z.boolean().optional(),
});

export const ItemBody = z.object({
  postingId: z.string().uuid("postingId must be an id."),
  itemId: z.string().min(3).max(300),
  status: PrepItemStatus,
});
