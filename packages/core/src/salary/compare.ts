import type { Posting, SalaryBand } from "../schema/entities.js";
import type { SalaryConfidence } from "../schema/enums.js";
import { convertCurrency, convertWithInfo, type FxTable } from "./fx.js";
import type { PayView } from "./format.js";
import { isAnnualisedRate } from "./period.js";

/**
 * Pay comparisons in ONE currency (§11.4) — the salary floor, the min-salary view filter,
 * sort-by-pay and the salary score all go through here, so a ₹ posting and a $ floor are
 * compared on the same footing: annual figures, converted at a dated FX rate.
 *
 * A converted figure is less certain than a stated one. Two rules keep that honest:
 *  - soft uses (score, sort) take the band's confidence one step DOWN when converted;
 *  - hard decisions (the floor's exclusion, a view hiding a posting) only fire when the
 *    figure stays below the line after allowing for the rate's full uncertainty
 *    (`fxUncertainty`: 3% + 1% per month of rate age, ≤ 15%) — so a shaky conversion never
 *    excludes a posting (invariant #4).
 */

const DOWN: Record<SalaryConfidence, SalaryConfidence> = { high: "medium_high", medium_high: "medium", medium: "low", low: "low" };

export interface ComparablePay {
  /** annual, in the target currency */
  min: number | null;
  max: number | null;
  currency: string;
  /** the band's confidence, one step down when converted */
  confidence: SalaryConfidence;
  converted: boolean;
  rateDate: string | null;
  uncertainty: number;
}

export interface CompareOptions {
  fx?: FxTable;
  now?: Date;
}

export function hasStated(band: Pick<SalaryBand, "source" | "min" | "max">): boolean {
  return band.source !== "none" && (band.min != null || band.max != null);
}

/** A stated band as annual figures in `currency`; null when unstated or no rate is known. */
export function comparablePay(band: SalaryBand, currency: string, opts: CompareOptions = {}): ComparablePay | null {
  if (!hasStated(band)) return null;
  const lo = band.min != null ? convertWithInfo(band.min, band.currency, currency, opts) : null;
  const hi = band.max != null ? convertWithInfo(band.max, band.currency, currency, opts) : null;
  if ((band.min != null && !lo) || (band.max != null && !hi)) return null;
  const info = (hi ?? lo)!;
  return {
    min: lo?.amount ?? null,
    max: hi?.amount ?? null,
    currency: info.currency,
    confidence: info.converted ? DOWN[band.confidence] : band.confidence,
    converted: info.converted,
    rateDate: info.rateDate,
    uncertainty: info.uncertainty,
  };
}

/**
 * Is a STATED, HIGH-confidence ceiling clearly below `ratio × floor`? The only salary fact
 * strong enough to hide or exclude a posting:
 *  - stated, `high` (currency + range/cap + a pay word or the source's salary field);
 *  - a ceiling — "from ₹X" says nothing about the top;
 *  - an annual or monthly figure — an hourly/daily/weekly rate is annualised on an
 *    assumption about hours, so it never decides alone;
 *  - converted, it must stay below the line after adding the rate's uncertainty.
 */
export function statedCeilingBelow(
  band: SalaryBand,
  floor: number,
  floorCurrency: string,
  ratio = 1,
  opts: CompareOptions = {},
): { below: boolean; top: number | null; converted: boolean; rateDate: string | null } {
  const no = { below: false, top: null, converted: false, rateDate: null };
  if (!(floor > 0) || !hasStated(band) || band.max == null || band.confidence !== "high") return no;
  if (isAnnualisedRate(band.period)) return no;
  const c = convertWithInfo(band.max, band.currency, floorCurrency, opts);
  if (!c) return no; // an unknown currency is never compared by guesswork
  return { below: c.amount * (1 + c.uncertainty) < floor * ratio, top: c.amount, converted: c.converted, rateDate: c.rateDate };
}

/**
 * A posting's pay for "sort by pay", annual in `currency`: the stated top (else its floor),
 * else the estimate's median. null sorts last. Estimates and converted figures rank as
 * figures — sorting is a view, not a judgement — and the card says which they are.
 */
export function payForSort(p: Pick<Posting, "salary" | "salaryEstimate">, currency: string, opts: CompareOptions = {}): number | null {
  const c = comparablePay(p.salary, currency, opts);
  if (c) return c.max ?? c.min;
  const e = p.salaryEstimate;
  if (e) return convertWithInfo(e.median, e.currency, currency, opts)?.amount ?? null;
  return null;
}

// ── interactive feed salary slider helpers ──

const USD_TICKS = [
  0, 40_000, 60_000, 80_000, 100_000, 120_000, 140_000, 160_000, 180_000,
  200_000, 225_000, 250_000, 300_000, 350_000, 400_000, 500_000,
];
const INR_TICKS = [
  0, 500_000, 1_000_000, 1_500_000, 2_000_000, 2_500_000, 3_000_000, 3_500_000,
  4_000_000, 4_500_000, 5_000_000, 6_000_000, 7_500_000, 10_000_000, 12_500_000,
  15_000_000, 20_000_000,
];
const EUR_TICKS = [
  0, 30_000, 45_000, 60_000, 75_000, 90_000, 105_000, 120_000, 140_000,
  160_000, 180_000, 200_000, 250_000, 300_000,
];
const MID_DOLLAR_TICKS = [
  0, 50_000, 75_000, 100_000, 120_000, 140_000, 160_000, 180_000, 200_000,
  225_000, 250_000, 300_000, 350_000,
];

/** Curated annual tick ladder for an interactive salary slider (index 0 = "any"). */
export function salarySliderTicks(currency: string, fx?: FxTable): readonly number[] {
  const cur = currency.toUpperCase();
  if (cur === "INR") return INR_TICKS;
  if (cur === "USD") return USD_TICKS;
  if (cur === "EUR" || cur === "GBP" || cur === "CHF") return EUR_TICKS;
  if (cur === "CAD" || cur === "AUD" || cur === "SGD") return MID_DOLLAR_TICKS;
  return USD_TICKS.map((v) => {
    if (v === 0) return 0;
    const conv = convertCurrency(v, "USD", cur, fx);
    if (conv == null || !(conv > 0)) return v;
    const p = 10 ** (Math.floor(Math.log10(conv)) - 1);
    return Math.round(conv / p) * p;
  });
}

/** Snap an annual amount to the nearest tick index (returns 0 for <= 0). */
export function nearestSalaryTickIndex(amount: number, ticks: readonly number[]): number {
  if (!(amount > 0) || ticks.length <= 1) return 0;
  let best = 1;
  let bestDiff = Math.abs(ticks[1]! - amount);
  for (let i = 2; i < ticks.length; i++) {
    const diff = Math.abs(ticks[i]! - amount);
    if (diff < bestDiff) {
      best = i;
      bestDiff = diff;
    }
  }
  return best;
}

export type PayMinimumOutcome = "pass" | "unpriced" | "estimated" | "below_stated" | "below_estimate";

/**
 * Evaluate a card's PayView against an interactive minimum-pay filter.
 * - Unpriced cards return "unpriced" (caller keeps by default unless `hideUnpriced` or `statedOnly`).
 * - Cross-currency checks widen the card's upper figure by `(1 + fxUncertainty)` so FX drift
 *   never hides a borderline job.
 * - Estimates are checked on their upper bound (`max`, or `median * 1.25` for collapsed rough figures).
 */
export function payMeetsMinimum(
  comp: Pick<PayView, "currency" | "min" | "max" | "median" | "estimate" | "rough"> | null,
  minAnnual: number,
  targetCurrency: string,
  opts: CompareOptions & { statedOnly?: boolean; hideUnpriced?: boolean } = {},
): PayMinimumOutcome {
  if (!comp) {
    if (opts.statedOnly) return "estimated";
    return opts.hideUnpriced ? "unpriced" : "pass";
  }
  if (opts.statedOnly && comp.estimate) return "estimated";
  if (!(minAnnual > 0)) return "pass";

  let top: number | null;
  if (comp.estimate) {
    const hi = comp.max ?? comp.median ?? comp.min;
    const mid = comp.median ?? hi;
    top = comp.rough && mid != null && hi != null && hi <= mid ? mid * 1.25 : hi;
  } else {
    top = comp.max ?? comp.min;
  }
  if (top == null || !(top > 0)) return "pass";

  const conv = convertWithInfo(top, comp.currency, targetCurrency, opts);
  if (!conv) return "pass"; // unknown currency is never hidden by guesswork
  if (conv.amount * (1 + conv.uncertainty) < minAnnual) {
    return comp.estimate ? "below_estimate" : "below_stated";
  }
  return "pass";
}
