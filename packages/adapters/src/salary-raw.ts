/**
 * Shared structured salary formatting & schema.org JSON-LD `baseSalary` extraction.
 * Emits canonical text that `@jobflow/core`'s `parseStatedSalary` parses cleanly
 * (preserving cap-only ranges via `"up to ..."`, never emitting `"0 - X"`).
 */

/** Normalize a period / interval token ("YEAR", "M", "per-hour-wage", "monthly"…) → `"per <unit>"`. */
export function periodLabel(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s) return null;
  if (s === "y" || /year|annual|annum/.test(s)) return "per year";
  if (s === "m" || /month/.test(s)) return "per month";
  if (s === "w" || /week/.test(s)) return "per week";
  if (s === "d" || /day|daily/.test(s)) return "per day";
  if (s === "h" || /hour/.test(s)) return "per hour";
  return null;
}

/** Round to at most 2 decimal places so floats like 15.500000000000002 stay clean while keeping 15.5 / 25.5. */
function fmtNum(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return String(rounded);
}

function posNum(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * Format a structured min/max salary range into a canonical string for `salaryRaw`:
 * - min + max (min < max): `"<CUR> <lo> - <hi> <period>"`
 * - min only (or min === max): `"<CUR> <lo> <period>"`
 * - cap only (min null/<=0, max > 0): `"up to <CUR> <hi> <period>"`
 * Never emits `"0 - X"` or inverted ranges (`hi < lo`).
 */
export function formatRangeRaw(
  lo: number | null | undefined,
  hi: number | null | undefined,
  currency?: string | null,
  period?: string | null,
): string | null {
  const min = posNum(lo);
  const max = posNum(hi);
  if (min == null && max == null) return null;
  if (min != null && max != null && max < min) return null;

  const cur = currency?.trim() || "";
  const per = period?.trim() || "";
  const prefix = cur ? `${cur} ` : "";
  const suffix = per ? ` ${per}` : "";

  if (min != null && max != null && max !== min) {
    return `${prefix}${fmtNum(min)} - ${fmtNum(max)}${suffix}`;
  }
  if (min != null) {
    return `${prefix}${fmtNum(min)}${suffix}`;
  }
  return `up to ${prefix}${fmtNum(max!)}${suffix}`;
}

/** Parse a number or numeric string ("120,000", "45.50") to a finite number, else null. */
export function parseNum(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const cleaned = v.trim().replace(/,/g, "");
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Extract schema.org `JobPosting.baseSalary` (`MonetaryAmount` / `QuantitativeValue`,
 * nested, flat, or array) into a canonical `salaryRaw` string.
 */
export function extractLdSalary(jp: Record<string, unknown> | null | undefined): string | null {
  if (!jp || typeof jp !== "object") return null;
  const raw = jp.baseSalary;
  if (raw == null) return null;
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const formatted = extractMonetaryAmount(entry);
      if (formatted) return formatted;
    }
    return null;
  }
  return extractMonetaryAmount(raw);
}

function extractMonetaryAmount(entry: unknown): string | null {
  if (typeof entry === "string") {
    const s = entry.trim();
    return s && /\d/.test(s) ? s : null;
  }
  if (!entry || typeof entry !== "object") return null;
  const obj = entry as Record<string, unknown>;

  const val = obj.value;
  if (val && typeof val === "object" && !Array.isArray(val)) {
    const qv = val as Record<string, unknown>;
    const cur = strOrNull(obj.currency) ?? strOrNull(obj.currencyCode) ?? strOrNull(qv.currency) ?? strOrNull(qv.currencyCode);
    const unit = periodLabel(strOrNull(qv.unitText) ?? strOrNull(obj.unitText));
    const min = parseNum(qv.minValue);
    const max = parseNum(qv.maxValue);
    if (min != null || max != null) {
      return formatRangeRaw(min, max, cur, unit);
    }
    const single = parseNum(qv.value);
    if (single != null) {
      return formatRangeRaw(single, null, cur, unit);
    }
    if (typeof qv.value === "string") {
      const s = qv.value.trim();
      if (s && /\d/.test(s)) return s;
    }
    return null;
  }

  const cur = strOrNull(obj.currency) ?? strOrNull(obj.currencyCode);
  const unit = periodLabel(strOrNull(obj.unitText));
  const min = parseNum(obj.minValue);
  const max = parseNum(obj.maxValue);
  if (min != null || max != null) {
    return formatRangeRaw(min, max, cur, unit);
  }
  const single = parseNum(val);
  if (single != null) {
    return formatRangeRaw(single, null, cur, unit);
  }
  if (typeof val === "string") {
    const s = val.trim();
    if (s && /\d/.test(s)) return s;
  }
  return null;
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}
