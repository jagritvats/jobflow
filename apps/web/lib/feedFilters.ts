import type { FeedCard, FeedData } from "@jobflow/service";
import {
  convertCurrency,
  knownCurrency,
  nearestSalaryTickIndex,
  payMeetsMinimum,
  salarySliderTicks,
  type FxTable,
} from "@jobflow/core";

export type CurrencyBucket = "USD" | "INR" | "OTHER";
export const CURRENCY_BUCKETS: readonly CurrencyBucket[] = ["USD", "INR", "OTHER"];
const BUCKET_SET = new Set<string>(CURRENCY_BUCKETS);

export type ResumeActionFilter = "use_as_is" | "tailor" | "gap" | "close_call";
export const RESUME_ACTIONS: readonly ResumeActionFilter[] = ["use_as_is", "tailor", "gap", "close_call"];
const RESUME_ACTION_SET = new Set<string>(RESUME_ACTIONS);
const RESUME_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,40}$/;

export type CompanyTypeFilter = "startup" | "corporate";
export const COMPANY_TYPES: readonly CompanyTypeFilter[] = ["startup", "corporate"];
const COMPANY_TYPE_SET = new Set<string>(COMPANY_TYPES);

/** A Jobs tab: the whole ranked list, one of your saved searches, or a collection. */
export type FeedTab = { kind: "all" } | { kind: "view"; id: string } | { kind: "saved" } | { kind: "hidden" };

export type FeedPayMeta = FeedData["pay"];
export type FeedFxLike = FxTable | FeedPayMeta["fx"];

export interface FeedFilters {
  minScore: number;
  maxYears: number;
  presets: Set<string>;
  roles: Set<string>;
  modes: Set<string>;
  geos: Set<string>;
  /** Winning base résumé slugs (lowercase); empty = all résumés. */
  resumes: Set<string>;
  /** Subset of "use_as_is" | "tailor" | "gap" | "close_call"; empty = all apply-readiness states. */
  resumeActions: Set<string>;
  /** Subset of "startup" | "corporate"; empty = all company types. */
  companyTypes: Set<string>;
  hideUsOnly: boolean;
  hideServices: boolean;
  hideAgency: boolean;
  hideUnworkable: boolean;
  minTrust: number;
  /** Subset of "USD" | "INR" | "OTHER"; empty = all currencies. */
  currencies: Set<string>;
  /** Annual minimum pay in `effectiveSliderCurrency`; 0 = any. */
  minPay: number;
  /** Explicit slider currency override (e.g. "INR" | "USD"), or null = auto. */
  payCurrency: string | null;
  /** Keep only postings that state a pay figure (hides estimates and unpriced). */
  statedPayOnly: boolean;
  /** Hide postings with neither stated pay nor a model estimate. */
  hideUnpriced: boolean;
}

/** Plain JSON-serializable URL filter state (safe across the RSC → Client boundary). */
export interface SerializedFeedFilters {
  currencies: CurrencyBucket[];
  minPay: number;
  payCurrency: string | null;
  statedPayOnly: boolean;
  hideUnpriced: boolean;
  resumes: string[];
  resumeActions: ResumeActionFilter[];
  companyTypes?: CompanyTypeFilter[];
}

export const NO_FILTERS: FeedFilters = {
  minScore: 0,
  maxYears: 0,
  presets: new Set(),
  roles: new Set(),
  modes: new Set(),
  geos: new Set(),
  resumes: new Set(),
  resumeActions: new Set(),
  companyTypes: new Set(),
  hideUsOnly: false,
  hideServices: false,
  hideAgency: false,
  hideUnworkable: false,
  minTrust: 0,
  currencies: new Set(),
  minPay: 0,
  payCurrency: null,
  statedPayOnly: false,
  hideUnpriced: false,
};

export function emptyFilters(): FeedFilters {
  return {
    ...NO_FILTERS,
    presets: new Set(),
    roles: new Set(),
    modes: new Set(),
    geos: new Set(),
    resumes: new Set(),
    resumeActions: new Set(),
    companyTypes: new Set(),
    currencies: new Set(),
  };
}

export function hydrateFilters(initial?: Partial<SerializedFeedFilters> | null): FeedFilters {
  const base = emptyFilters();
  if (!initial) return base;
  if (Array.isArray(initial.currencies)) {
    for (const c of initial.currencies) {
      const up = c.trim().toUpperCase();
      if (BUCKET_SET.has(up)) base.currencies.add(up);
    }
  }
  if (typeof initial.minPay === "number" && Number.isFinite(initial.minPay) && initial.minPay > 0) {
    base.minPay = Math.round(initial.minPay);
  }
  if (typeof initial.payCurrency === "string" && initial.payCurrency.trim()) {
    const up = initial.payCurrency.trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(up) && knownCurrency(up)) base.payCurrency = up;
  }
  base.statedPayOnly = Boolean(initial.statedPayOnly);
  base.hideUnpriced = Boolean(initial.hideUnpriced);
  if (Array.isArray(initial.resumes)) {
    for (const r of initial.resumes) {
      const slug = r.trim().toLowerCase();
      if (RESUME_SLUG_RE.test(slug)) base.resumes.add(slug);
    }
  }
  if (Array.isArray(initial.resumeActions)) {
    for (const a of initial.resumeActions) {
      const low = a.trim().toLowerCase();
      if (RESUME_ACTION_SET.has(low)) base.resumeActions.add(low);
    }
  }
  if (Array.isArray(initial.companyTypes)) {
    for (const ct of initial.companyTypes) {
      const low = ct.trim().toLowerCase();
      if (COMPANY_TYPE_SET.has(low)) base.companyTypes.add(low);
    }
  }
  return base;
}

/** Normalize a feed FX snapshot into an FxTable for core's salary helpers. */
export function toFxTable(fx?: FeedFxLike | null): FxTable | undefined {
  if (!fx) return undefined;
  return "source" in fx ? fx : { asOf: fx.asOf, source: "feed", perUsd: fx.perUsd };
}

/** Bucket a card's pricing currency into USD / INR / OTHER (or null when unknown). */
export function currencyBucketOf(card: Pick<FeedCard, "payCurrency" | "comp">): CurrencyBucket | null {
  const raw = (card.payCurrency ?? card.comp?.currency ?? null)?.trim().toUpperCase() || null;
  if (!raw) return null;
  if (raw === "USD") return "USD";
  if (raw === "INR") return "INR";
  return "OTHER";
}

/** Most frequent known pricing currency across a list of cards (deterministic tie-break). */
export function dominantCurrency(
  cards: ReadonlyArray<Pick<FeedCard, "payCurrency" | "comp">>,
  fx?: FeedFxLike | null,
): string | null {
  const fxTable = toFxTable(fx);
  const counts = new Map<string, number>();
  for (const c of cards) {
    const cur = (c.payCurrency ?? c.comp?.currency ?? null)?.trim().toUpperCase();
    if (!cur || !knownCurrency(cur, fxTable)) continue;
    counts.set(cur, (counts.get(cur) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [cur, n] of counts) {
    if (n > bestCount || (n === bestCount && best != null && cur < best)) {
      best = cur;
      bestCount = n;
    }
  }
  return best;
}

/**
 * Currency the min-pay slider currently operates in:
 * 1. Explicit slider override (`filters.payCurrency`), if set.
 * 2. Sole selected currency filter when it is `"USD"` or `"INR"`.
 * 3. Reader's display currency → floor currency → dominant card currency → `"USD"`.
 */
export function effectiveSliderCurrency(
  filters: Pick<FeedFilters, "payCurrency" | "currencies">,
  feedPay?: Pick<FeedPayMeta, "displayCurrency" | "floorCurrency"> & { fx?: FeedPayMeta["fx"] } | null,
  cards: ReadonlyArray<Pick<FeedCard, "payCurrency" | "comp">> = [],
): string {
  if (filters.payCurrency) return filters.payCurrency.toUpperCase();
  if (filters.currencies.size === 1) {
    const only = [...filters.currencies][0]?.toUpperCase();
    if (only === "USD" || only === "INR") return only;
  }
  return (
    feedPay?.displayCurrency?.toUpperCase() ||
    feedPay?.floorCurrency?.toUpperCase() ||
    dominantCurrency(cards, feedPay?.fx) ||
    "USD"
  );
}

/** Currencies offered by the slider's inline currency switcher button. */
export function sliderCurrencyChoices(
  feedPay?: Pick<FeedPayMeta, "displayCurrency" | "floorCurrency"> & { fx?: FeedPayMeta["fx"] } | null,
  cards: ReadonlyArray<Pick<FeedCard, "payCurrency" | "comp">> = [],
  currentCur?: string | null,
): string[] {
  const fxTable = toFxTable(feedPay?.fx);
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (code: string | null | undefined) => {
    const up = code?.trim().toUpperCase();
    if (!up || seen.has(up) || !knownCurrency(up, fxTable)) return;
    seen.add(up);
    out.push(up);
  };
  add("USD");
  add("INR");
  add(feedPay?.displayCurrency);
  add(feedPay?.floorCurrency);
  add(currentCur);
  // Add any other known currencies actually present in this feed, ordered by frequency
  const counts = new Map<string, number>();
  for (const c of cards) {
    const cur = (c.payCurrency ?? c.comp?.currency ?? null)?.trim().toUpperCase();
    if (!cur || seen.has(cur) || !knownCurrency(cur, fxTable)) continue;
    counts.set(cur, (counts.get(cur) ?? 0) + 1);
  }
  const extras = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  for (const [cur] of extras) add(cur);
  return out;
}

/** Convert an annual minPay into `toCur` and snap to the nearest tick on `toCur`'s ladder. */
export function convertMinPay(minPay: number, fromCur: string, toCur: string, fx?: FeedFxLike | null): number {
  if (!(minPay > 0)) return 0;
  const f = fromCur.toUpperCase();
  const t = toCur.toUpperCase();
  const fxTable = toFxTable(fx);
  if (f === t) return minPay;
  const converted = convertCurrency(minPay, f, t, fxTable);
  if (converted == null || !(converted > 0)) return 0;
  const ticks = salarySliderTicks(t, fxTable);
  return ticks[nearestSalaryTickIndex(converted, ticks)] ?? 0;
}

/**
 * Toggle a currency bucket filter. When switching cleanly to a single USD/INR bucket
 * (or changing the effective slider currency while `minPay > 0`), convert & snap `minPay`
 * so a ₹40L threshold is never misread as $4,000,000.
 */
export function toggleCurrencyFilter(
  filters: FeedFilters,
  bucket: CurrencyBucket,
  feedPay?: Pick<FeedPayMeta, "displayCurrency" | "floorCurrency"> & { fx?: FeedPayMeta["fx"] } | null,
  cards: ReadonlyArray<Pick<FeedCard, "payCurrency" | "comp">> = [],
): FeedFilters {
  const prevCur = effectiveSliderCurrency(filters, feedPay, cards);
  const nextCurrencies = new Set(filters.currencies);
  if (nextCurrencies.has(bucket)) nextCurrencies.delete(bucket);
  else nextCurrencies.add(bucket);

  // If the filter now singles out USD or INR, let the slider follow that currency automatically
  let nextPayCurrency = filters.payCurrency;
  if (nextCurrencies.size === 1) {
    const only = [...nextCurrencies][0];
    if (only === "USD" || only === "INR") nextPayCurrency = null;
  }

  const nextCur = effectiveSliderCurrency({ currencies: nextCurrencies, payCurrency: nextPayCurrency }, feedPay, cards);
  const nextMinPay =
    filters.minPay > 0 && nextCur !== prevCur
      ? convertMinPay(filters.minPay, prevCur, nextCur, feedPay?.fx)
      : filters.minPay;

  return {
    ...filters,
    currencies: nextCurrencies,
    payCurrency: nextPayCurrency,
    minPay: nextMinPay,
  };
}

/** Explicitly switch the slider currency (e.g. clicking the inline ₹/$ button), converting `minPay`. */
export function switchSliderCurrency(
  filters: FeedFilters,
  nextCur: string,
  feedPay?: Pick<FeedPayMeta, "displayCurrency" | "floorCurrency"> & { fx?: FeedPayMeta["fx"] } | null,
  cards: ReadonlyArray<Pick<FeedCard, "payCurrency" | "comp">> = [],
): FeedFilters {
  const prevCur = effectiveSliderCurrency(filters, feedPay, cards);
  const target = nextCur.toUpperCase();
  const nextMinPay =
    filters.minPay > 0 && target !== prevCur
      ? convertMinPay(filters.minPay, prevCur, target, feedPay?.fx)
      : filters.minPay;
  return {
    ...filters,
    payCurrency: target,
    minPay: nextMinPay,
  };
}

type SearchParamsInput = Record<string, string | string[] | undefined> | URLSearchParams;

function readParam(sp: SearchParamsInput, key: string): string | null {
  if (sp instanceof URLSearchParams) return sp.get(key);
  const v = sp[key];
  if (Array.isArray(v)) return v[0] ?? null;
  return typeof v === "string" ? v : null;
}

/** Parse URL search params (`cur`, `minPay`, `payCur`, `stated`, `priced`, `res`, `act`) into serializable filter state. */
export function parseInitialFilters(searchParams: SearchParamsInput): SerializedFeedFilters {
  const curRaw = readParam(searchParams, "cur") ?? "";
  const seen = new Set<CurrencyBucket>();
  for (const part of curRaw.split(",")) {
    const up = part.trim().toUpperCase();
    if (BUCKET_SET.has(up)) seen.add(up as CurrencyBucket);
  }
  const currencies = CURRENCY_BUCKETS.filter((b) => seen.has(b));

  const minPayRaw = readParam(searchParams, "minPay");
  const minPayNum = minPayRaw != null && minPayRaw.trim() !== "" ? Number(minPayRaw) : NaN;
  const minPay = Number.isFinite(minPayNum) && minPayNum > 0 ? Math.round(minPayNum) : 0;

  const payCurRaw = readParam(searchParams, "payCur")?.trim().toUpperCase() ?? "";
  const payCurrency = /^[A-Z]{3}$/.test(payCurRaw) && knownCurrency(payCurRaw) ? payCurRaw : null;

  const resRaw = readParam(searchParams, "res") ?? "";
  const seenRes = new Set<string>();
  for (const part of resRaw.split(",")) {
    const slug = part.trim().toLowerCase();
    if (RESUME_SLUG_RE.test(slug)) seenRes.add(slug);
  }
  const resumes = [...seenRes].sort();

  const actRaw = readParam(searchParams, "act") ?? "";
  const seenAct = new Set<ResumeActionFilter>();
  for (const part of actRaw.split(",")) {
    const low = part.trim().toLowerCase();
    if (RESUME_ACTION_SET.has(low)) seenAct.add(low as ResumeActionFilter);
  }
  const resumeActions = RESUME_ACTIONS.filter((a) => seenAct.has(a));

  const coRaw = readParam(searchParams, "co") ?? "";
  const seenCo = new Set<CompanyTypeFilter>();
  for (const part of coRaw.split(",")) {
    const low = part.trim().toLowerCase();
    if (COMPANY_TYPE_SET.has(low)) seenCo.add(low as CompanyTypeFilter);
  }
  const companyTypes = COMPANY_TYPES.filter((ct) => seenCo.has(ct));

  const flag = (k: string) => {
    const v = readParam(searchParams, k)?.trim().toLowerCase();
    return v === "1" || v === "true";
  };

  return {
    currencies,
    minPay,
    payCurrency,
    statedPayOnly: flag("stated"),
    hideUnpriced: flag("priced"),
    resumes,
    resumeActions,
    ...(companyTypes.length > 0 ? { companyTypes } : {}),
  };
}

/** Serialize active tab + pay/currency/résumé filters to a query string (no leading "?"). */
export function serializeFilterParams(
  tab: FeedTab,
  filters: Pick<FeedFilters, "currencies" | "minPay" | "payCurrency" | "statedPayOnly" | "hideUnpriced" | "resumes" | "resumeActions" | "companyTypes">,
  effectiveCur?: string | null,
): string {
  const params = new URLSearchParams();
  if (tab.kind === "view") params.set("view", tab.id);

  const curList = CURRENCY_BUCKETS.filter((b) => filters.currencies.has(b));
  if (curList.length > 0) params.set("cur", curList.join(","));

  if (filters.minPay > 0) params.set("minPay", String(Math.round(filters.minPay)));

  const soleCur = curList.length === 1 && (curList[0] === "USD" || curList[0] === "INR") ? curList[0] : null;
  if (filters.payCurrency) {
    params.set("payCur", filters.payCurrency.toUpperCase());
  } else if (filters.minPay > 0 && effectiveCur && effectiveCur.toUpperCase() !== soleCur) {
    params.set("payCur", effectiveCur.toUpperCase());
  }

  if (filters.statedPayOnly) params.set("stated", "1");
  if (filters.hideUnpriced) params.set("priced", "1");

  const resList = [...filters.resumes].map((s) => s.trim().toLowerCase()).filter((s) => RESUME_SLUG_RE.test(s)).sort();
  if (resList.length > 0) params.set("res", resList.join(","));

  const actList = RESUME_ACTIONS.filter((a) => filters.resumeActions.has(a));
  if (actList.length > 0) params.set("act", actList.join(","));

  const coList = COMPANY_TYPES.filter((ct) => filters.companyTypes.has(ct));
  if (coList.length > 0) params.set("co", coList.join(","));

  return params.toString();
}

/**
 * The FIRST filter that hides a card (so the hidden report adds up), or null.
 * Invariant #4: unpriced cards stay shown by default unless `hideUnpriced` or `statedPayOnly`
 * is enabled, and cross-currency min-pay checks include FX uncertainty margin.
 */
export function hiddenBy(
  c: FeedCard,
  f: FeedFilters,
  sliderCurrency = "USD",
  fx?: FeedFxLike | null,
): string | null {
  if (f.minScore && c.score < f.minScore) return "min score";
  if (f.resumes.size) {
    const winSlug = c.bestResume?.slug?.toLowerCase() ?? "";
    if (!winSlug || !f.resumes.has(winSlug)) return "best résumé";
  }
  if (f.resumeActions.size) {
    const act = c.bestResume?.advice?.action ?? null;
    if (!act || !f.resumeActions.has(act)) return "apply readiness";
  }
  if (f.companyTypes.size) {
    const ct = c.companyType ?? null;
    if (!ct || !f.companyTypes.has(ct)) return "company type";
  }
  if (f.currencies.size) {
    const bucket = currencyBucketOf(c);
    if (!bucket || !f.currencies.has(bucket)) return "pay currency";
  }
  if (f.minPay > 0 || f.statedPayOnly || f.hideUnpriced) {
    const outcome = payMeetsMinimum(c.comp, f.minPay, sliderCurrency, {
      fx: toFxTable(fx),
      statedOnly: f.statedPayOnly,
      hideUnpriced: f.hideUnpriced,
    });
    if (outcome === "estimated") return "stated pay only";
    if (outcome === "unpriced") return "no pay info";
    if (outcome === "below_stated") return "min pay";
    if (outcome === "below_estimate") return "min pay (est.)";
  }
  if (f.maxYears > 0 && c.experience.min != null && c.experience.min > f.maxYears) return "years asked"; // unknown YoE is never hidden
  if (f.roles.size && !f.roles.has(c.archetype)) return "role type";
  if (f.presets.size && !(c.presets ?? []).some((p) => f.presets.has(p))) return "preset";
  if (f.modes.size && !f.modes.has(c.location.mode)) return "work mode";
  if (f.geos.size && c.location.mode === "remote" && !f.geos.has(c.location.remoteGeo)) return "remote region";
  if (f.hideUsOnly && c.location.remoteGeo === "us_only") return "US-only remote";
  if (f.hideUnworkable && c.workable === false) return "not workable for you";
  if (f.hideAgency && c.agency) return "staffing agency";
  if (f.hideServices && c.services) return "IT services";
  if (f.minTrust > 0 && c.trust * 100 < f.minTrust) return "source trust";
  return null;
}

/** Count active filters for the mobile filter badge pill. */
export function countActiveFilters(f: FeedFilters): number {
  return (
    f.presets.size +
    f.roles.size +
    f.modes.size +
    f.geos.size +
    f.resumes.size +
    f.resumeActions.size +
    f.companyTypes.size +
    f.currencies.size +
    (f.minScore > 0 ? 1 : 0) +
    (f.minPay > 0 ? 1 : 0) +
    (f.statedPayOnly ? 1 : 0) +
    (!f.statedPayOnly && f.hideUnpriced ? 1 : 0) +
    (f.maxYears > 0 ? 1 : 0) +
    (f.hideUsOnly ? 1 : 0) +
    (f.hideServices ? 1 : 0) +
    (f.hideAgency ? 1 : 0) +
    (f.hideUnworkable ? 1 : 0) +
    (f.minTrust > 0 ? 1 : 0)
  );
}

export function hasActiveFilters(f: FeedFilters): boolean {
  return countActiveFilters(f) > 0 || f.payCurrency !== null;
}
