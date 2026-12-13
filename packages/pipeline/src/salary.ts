import type { Company, CompanyCompBenchmark, Posting, PostingSummary, SalaryEstimate } from "@jobflow/core";
import {
  LevelBandOrder,
  MARKET_CURRENCY,
  MARKET_LABEL,
  MID_LEVEL,
  calibrateSalaryScores,
  calibrationKey,
  companyPayTierOf,
  compSampleOf,
  estimateSalary,
  estimateTargetOf,
  SALARY_PARSE_VERSION,
  SALARY_PARSE_VERSION_KEY,
  hasStatedSalary,
  parseStatedSalary,
  salaryRoleFamily,
  type SalaryBand,
  type BacktestRow,
  type EstimateTarget,
  type MarketCalibration,
  type SalaryBenchmark,
  type SalaryMarket,
} from "@jobflow/core";
import {
  ADZUNA_MARKET,
  LEVELS_MARKET_SLUG,
  LEVELS_ROLE_SLUG,
  adzunaQuery,
  familyMedianFor,
  fetchAdzunaSalary,
  fetchLevelsMarket,
  hasAdzunaKeys,
  type LevelsComp,
  type LevelsCompanyMarket,
  type LevelsMarketLevel,
  type LevelsRoleSlug,
} from "@jobflow/adapters";
import type { Repository, SalaryCacheEntry } from "@jobflow/db";
import { activePostingSummaries } from "./corpus.js";

/**
 * Salary estimation, pipeline side (§11.4). The math is pure (`core/salary`); this file
 * gathers its evidence and persists the result:
 *
 *   estimatePostingSalaries   OFFLINE, cheap — prices every active posting that states no
 *                             pay from the corpus's posted ranges + cached benchmarks. Runs
 *                             after every poll, so estimates track the corpus.
 *   refreshSalaryBenchmarks   NETWORK, rate-limited, cloud-safe Tier 1 — levels.fyi
 *                             market×level pages and Adzuna role×level×country, cached.
 *   reparseStatedSalaries     backfill after an extractor fix (stored postings re-parsed).
 *   calibrateSalaryConfidence leave-one-out backtest → per-market confidence factors, so a
 *                             score means the same accuracy in every market.
 */

const ENG = new Set(["backend", "platform", "infra_devops", "sre", "fullstack", "frontend", "mobile", "data_ml", "data_analytics"]);

/**
 * levels.fyi reports TOTAL comp (base + stock + bonus); postings state base (US pay-
 * transparency ranges) or CTC (India, which folds in variable pay but rarely stock). These
 * scale a levels figure to what a posting would say — priors, stated openly in the basis.
 */
const LEVELS_TC_TO_POSTED: Partial<Record<SalaryMarket, number>> = { US: 0.78, IN: 0.85 };
const LEVELS_TC_TO_POSTED_DEFAULT = 0.85;
/** Global remote roles typically pay ~78% of US posted pay when location-adjusted. */
const REMOTE_VS_US_POSTED = 0.78;

const LEVELS_TTL_DAYS = 14;
const ADZUNA_TTL_DAYS = 14;
/** a miss is remembered briefly so a 404 isn't re-fetched every run */
const MISS_TTL_DAYS = 3;

// ── offline estimation ─────────────────────────────────────────────────────────────

export interface EstimateStats {
  /** postings with no stated pay that we tried to price */
  considered: number;
  estimated: number;
  /** estimates removed (the posting now states pay, or evidence dried up) */
  cleared: number;
  unchanged: number;
  /** no comparable or benchmark carried enough weight — left blank rather than guessed */
  noEvidence: number;
  /** no pay market could be inferred from the location — left blank on purpose */
  noMarket: number;
}

/** Prices one posting against the corpus's current evidence. */
export type SalaryEstimator = (
  posting: PostingSummary,
  opts?: {
    /**
     * drop the employer's own posted ranges and benchmarks — prices the posting as if its
     * company had never published pay (the backtest's hard case, and the leak-free one)
     */
    withoutEmployerEvidence?: boolean;
  },
) => SalaryEstimate | null;

/**
 * The production estimator bound to today's evidence: every posted range in the corpus,
 * each company's benchmarks, and the cached market benchmarks. The offline pass and the
 * backtest both use this, so what's measured is exactly what ships.
 */
export async function loadSalaryEstimator(
  repo: Repository,
  opts: {
    now?: Date;
    /** the active corpus (summaries suffice: pay never reads the JD or the embedding) */
    postings?: PostingSummary[];
    /** apply the cached per-market confidence calibration (default true; the backtest that
     *  derives it runs uncalibrated) */
    calibrated?: boolean;
  } = {},
): Promise<SalaryEstimator> {
  const now = opts.now ?? new Date();
  const active = opts.postings ?? (await activePostingSummaries(repo));
  const companies = new Map((await repo.listCompanies()).map((c) => [c.id, c]));
  const tierOf = (companyId: string) => {
    const co = companies.get(companyId);
    return companyPayTierOf(co?.tags, co?.fundingStage);
  };
  const comps = active.map((p) => compSampleOf(p, tierOf(p.companyId))).filter((c): c is NonNullable<typeof c> => c != null);
  const targets = active.map((p) => estimateTargetOf(p, tierOf(p.companyId))).filter((t): t is EstimateTarget => t != null);
  const cache = await loadBenchmarkCache(repo, targets);
  const calibration = opts.calibrated === false ? new Map<string, MarketCalibration>() : await loadCalibration(repo);

  return (p, o = {}) => {
    const t = estimateTargetOf(p, tierOf(p.companyId));
    if (!t) return null;
    const own = !o.withoutEmployerEvidence;
    const pool = own ? comps : comps.filter((c) => c.companyId !== p.companyId);
    const benchmarks = [...(own ? companyBenchmarks(companies.get(p.companyId), t, cache) : []), ...marketBenchmarks(t, cache)];
    return estimateSalary(t, pool, benchmarks, now, calibration.get(calibrationKey(t.market, salaryRoleFamily(t.archetype))));
  };
}

export async function estimatePostingSalaries(
  repo: Repository,
  /** `postings`: the active corpus when the caller already loaded it (one load per sync phase) */
  opts: { now?: Date; postings?: PostingSummary[] } = {},
): Promise<EstimateStats> {
  const stats: EstimateStats = { considered: 0, estimated: 0, cleared: 0, unchanged: 0, noEvidence: 0, noMarket: 0 };
  // the whole corpus is the comparables pool, so it's held at once — as summaries, not postings
  const active = opts.postings ?? (await activePostingSummaries(repo));
  const estimate = await loadSalaryEstimator(repo, { now: opts.now, postings: active });

  const updates: Array<{ id: string; estimate: SalaryEstimate | null }> = [];
  for (const p of active) {
    if (hasStatedSalary(p)) {
      if (p.salaryEstimate) {
        updates.push({ id: p.id, estimate: null }); // stated pay wins; never show both
        stats.cleared++;
      }
      continue;
    }
    stats.considered++;
    const hasMarket = estimateTargetOf(p) != null;
    const est = hasMarket ? estimate(p) : null;
    if (!hasMarket) stats.noMarket++;
    else if (!est) stats.noEvidence++;
    if (sameEstimate(p.salaryEstimate ?? null, est)) {
      if (est) stats.unchanged++;
      continue;
    }
    updates.push({ id: p.id, estimate: est });
    if (est) stats.estimated++;
    else stats.cleared++;
  }
  if (updates.length) await repo.saveSalaryEstimates(updates);
  return stats;
}

function sameEstimate(a: SalaryEstimate | null, b: SalaryEstimate | null): boolean {
  if (!a || !b) return a === b;
  return (
    a.min === b.min && a.median === b.median && a.max === b.max && a.currency === b.currency &&
    a.confidenceScore === b.confidenceScore && a.basis === b.basis
  );
}

// ── benchmarks → SalaryBenchmark ─────────────────────────────────────────────────────

/** Which levels.fyi page prices a ladder index: entry-level ≤ junior, senior ≥ senior. */
function levelsPageFor(level: number): { page: LevelsMarketLevel; level: number | null } {
  if (level <= LevelBandOrder.junior) return { page: "entry-level", level: LevelBandOrder.junior };
  if (level >= LevelBandOrder.senior) return { page: "senior", level: LevelBandOrder.senior };
  return { page: "all", level: null }; // the all-levels median sits around mid
}

function levelsKey(market: string, page: LevelsMarketLevel, role: LevelsRoleSlug = "software-engineer"): string {
  return role === "software-engineer" ? `lvm:v1:${market}:${page}` : `lvm:v2:${market}:${role}:${page}`;
}
/** the level WORD is what varies the Adzuna query — mid has none, so it pools all levels */
function adzunaKey(market: string, archetype: string, level: number): string {
  return `adz:v2:${market}:${archetype}:${adzunaQuery(archetype as Posting["roleArchetype"], level)}`;
}

async function loadBenchmarkCache(repo: Repository, targets: EstimateTarget[]): Promise<Map<string, SalaryCacheEntry>> {
  const keys = new Set<string>();
  let needUsAll = false;
  for (const t of targets) {
    if (!ENG.has(t.archetype)) continue;
    const page = levelsPageFor(t.level).page;
    const role = LEVELS_ROLE_SLUG[t.archetype] ?? "software-engineer";
    if (LEVELS_MARKET_SLUG[t.market]) {
      keys.add(levelsKey(t.market, page, "software-engineer"));
      if (role !== "software-engineer") keys.add(levelsKey(t.market, page, role));
      if (t.market !== "US") needUsAll = true;
    } else if (t.market === "REMOTE") {
      // global remote roles fall back to US levels.fyi adjusted for remote geo
      keys.add(levelsKey("US", page, "software-engineer"));
      if (role !== "software-engineer") keys.add(levelsKey("US", page, role));
    }
    if (ADZUNA_MARKET[t.market]) keys.add(adzunaKey(t.market, t.archetype, t.level));
  }
  if (needUsAll) keys.add(levelsKey("US", "all", "software-engineer"));
  const out = new Map<string, SalaryCacheEntry>();
  for (const k of keys) {
    const e = await repo.getSalaryCache(k);
    if (e && e.estMedian != null) out.set(k, e);
  }
  return out;
}

function marketBenchmarks(t: EstimateTarget, cache: Map<string, SalaryCacheEntry>): SalaryBenchmark[] {
  if (!ENG.has(t.archetype)) return [];
  const out: SalaryBenchmark[] = [];

  const lp = levelsPageFor(t.level);
  const role = LEVELS_ROLE_SLUG[t.archetype] ?? "software-engineer";
  if (t.market === "REMOTE") {
    const usLv = cache.get(levelsKey("US", lp.page, role)) ?? cache.get(levelsKey("US", lp.page, "software-engineer"));
    if (usLv?.estMedian != null) {
      out.push({
        source: "levelsfyi_remote",
        scope: "market",
        currency: "USD",
        median: usLv.estMedian,
        lo: usLv.estMin,
        hi: usLv.estMax,
        level: lp.level,
        reliability: 0.32,
        toPosted: (LEVELS_TC_TO_POSTED.US ?? 0.78) * REMOTE_VS_US_POSTED,
        detail: `levels.fyi US ${lp.page === "all" ? "all-levels" : lp.page} median adjusted for global remote`,
      });
    }
  } else {
    const specLv = role !== "software-engineer" ? cache.get(levelsKey(t.market, lp.page, role)) : undefined;
    const lv = specLv ?? cache.get(levelsKey(t.market, lp.page, "software-engineer"));
    if (lv?.estMedian != null) {
      const roleLabel = specLv ? ` (${role.replace(/-/g, " ")})` : "";
      const reliability = (lv.sampleCount ?? 0) >= 500 ? 0.48 : 0.4;
      out.push({
        source: "levelsfyi",
        scope: "market",
        currency: lv.currency,
        median: lv.estMedian,
        lo: lv.estMin,
        hi: lv.estMax,
        level: lp.level,
        reliability,
        toPosted: LEVELS_TC_TO_POSTED[t.market] ?? LEVELS_TC_TO_POSTED_DEFAULT,
        detail: `levels.fyi${roleLabel} ${lp.page === "all" ? "all-levels" : lp.page} median${lv.sampleCount ? ` (${lv.sampleCount.toLocaleString("en-US")} reports)` : ""}, total comp scaled to posted pay`,
      });
    }
  }

  const az = cache.get(adzunaKey(t.market, t.archetype, t.level));
  if (az?.estMedian != null) {
    const n = az.sampleCount ?? 0;
    out.push({
      source: "adzuna",
      scope: "market",
      currency: az.currency,
      median: az.estMedian,
      lo: az.estMin,
      hi: az.estMax,
      // the query named the level (senior/junior/…) unless it's mid, which pools every level
      level: t.level === MID_LEVEL ? null : t.level,
      reliability: 0.45 * (n / (n + 10)),
      detail: `Adzuna advertised pay (${n} ads)`,
    });
  }
  return out;
}

/** The employer's own pay: AmbitionBox CTC by designation (India), levels.fyi company ladders & US pay tier. */
function companyBenchmarks(
  company: Company | undefined,
  t: EstimateTarget,
  cache: Map<string, SalaryCacheEntry>,
): SalaryBenchmark[] {
  if (!company || !ENG.has(t.archetype)) return [];
  const out: SalaryBenchmark[] = [];
  let hasLocalLadder = false;

  for (const b of company.compBenchmarks ?? []) {
    if (b.market !== t.market || !b.roles.length) continue;
    hasLocalLadder = true;
    // the designation nearest the target's level; an unlevelled "Software Engineer" is
    // the base rung (≈ mid), trusted a little less
    const scored = b.roles.map((r) => {
      const lvl = r.levelBand ? LevelBandOrder[r.levelBand] : MID_LEVEL;
      return { r, lvl, d: Math.abs(lvl - t.level) };
    });
    scored.sort((x, y) => x.d - y.d || (y.r.n ?? 0) - (x.r.n ?? 0));
    const best = scored[0]!;
    // levels.fyi's employer ladders come from verified offer letters; AmbitionBox is
    // self-reported. An unlevelled designation is trusted less either way.
    const reliability = (b.source === "levelsfyi" ? 0.55 : 0.5) * (best.r.levelBand ? 1 : 0.8);
    out.push({
      source: `${b.source}_company`,
      scope: "company",
      currency: b.currency,
      median: best.r.median,
      lo: best.r.lo,
      hi: best.r.hi,
      level: best.lvl,
      reliability,
      toPosted: b.postedShare ?? (b.basis === "total_comp" ? (LEVELS_TC_TO_POSTED[t.market] ?? LEVELS_TC_TO_POSTED_DEFAULT) : 1),
      detail: `${sourceLabel(b.source)} ${company.name} ${best.r.title}${best.r.n ? ` (${best.r.n} salaries)` : ""}${b.basis === "total_comp" ? ", total comp scaled to posted pay" : ""}`,
    });
  }

  // levels.fyi's company page is US-scoped total comp, pooled across levels
  if (t.market === "US" && company.compSource === "levelsfyi" && company.compBreakdown?.length) {
    const levels: LevelsComp = {
      slug: "", currency: company.compCurrency ?? "USD", scopeLocation: "United States",
      medianAll: company.compMedian, families: company.compBreakdown, source: "levelsfyi", attribution: "",
    };
    const median = familyMedianFor(levels, t.archetype);
    if (median != null) {
      out.push({
        source: "levelsfyi_company",
        scope: "company",
        currency: levels.currency,
        median,
        lo: null,
        hi: null,
        level: null,
        reliability: 0.3,
        toPosted: LEVELS_TC_TO_POSTED.US,
        detail: `levels.fyi ${company.name} median (all levels, total comp scaled to posted pay)`,
      });
    }
  } else if (
    !hasLocalLadder &&
    t.market !== "US" &&
    t.market !== "REMOTE" &&
    company.compSource === "levelsfyi" &&
    company.compMedian != null &&
    company.compMedian > 0
  ) {
    // Cross-market employer pay tier: if a global employer's US levels.fyi page shows it pays
    // e.g. 1.5× the US market median and its local levels.fyi ladder wasn't available, apply
    // that clamped premium ratio to the local market's levels.fyi benchmark at modest trust.
    const usAll = cache.get(levelsKey("US", "all", "software-engineer"));
    const lp = levelsPageFor(t.level);
    const localLv = cache.get(levelsKey(t.market, lp.page, "software-engineer"));
    if (usAll?.estMedian && localLv?.estMedian && usAll.estMedian > 0) {
      const ratio = Math.max(0.7, Math.min(1.85, company.compMedian / usAll.estMedian));
      out.push({
        source: "levelsfyi_tier",
        scope: "company",
        currency: localLv.currency,
        median: localLv.estMedian * ratio,
        lo: localLv.estMin != null ? localLv.estMin * ratio : null,
        hi: localLv.estMax != null ? localLv.estMax * ratio : null,
        level: lp.level,
        reliability: 0.36,
        toPosted: LEVELS_TC_TO_POSTED[t.market] ?? LEVELS_TC_TO_POSTED_DEFAULT,
        detail: `levels.fyi ${company.name} US pay tier (${ratio.toFixed(2)}× US market) applied to ${MARKET_LABEL[t.market]} benchmark`,
      });
    }
  }
  return out;
}

function sourceLabel(source: string): string {
  return source === "ambitionbox" ? "AmbitionBox" : source === "glassdoor" ? "Glassdoor" : source === "levelsfyi" ? "levels.fyi" : source;
}

/** ladder index → the LevelBand a company level is stored under */
const INDEX_BAND = ["intern", "junior", "mid", "senior", "staff", "principal", "director"] as const;

/**
 * An employer's own level ladder for one market, as a company benchmark (levels.fyi
 * company × country). A miss is stored as `roles: []` so it isn't re-fetched every run.
 */
export function levelsCompanyBenchmark(
  lv: LevelsCompanyMarket | null,
  market: string,
  now: Date = new Date(),
): CompanyCompBenchmark {
  return {
    source: "levelsfyi",
    currency: lv?.currency ?? MARKET_CURRENCY[market as SalaryMarket] ?? "",
    market,
    basis: "total_comp",
    postedShare: lv?.postedShare ?? null,
    roles: (lv?.levels ?? []).map((l) => ({
      title: l.name,
      levelBand: INDEX_BAND[l.index] ?? null,
      median: l.median,
      lo: null,
      hi: null,
      n: null,
    })),
    fetchedAt: now.toISOString(),
  };
}

// ── network: refresh cached benchmarks ─────────────────────────────────────────────

export interface BenchmarkStats {
  levelsFetched: number;
  adzunaFetched: number;
  adzunaEnabled: boolean;
}

/**
 * Fetch the market benchmarks the estimator will need (cloud-safe Tier 1). levels.fyi: every
 * market with an engineering posting to price × the three level pages it publishes. Adzuna
 * (key-gated): one query per role×level×market among `postings` (the caller passes the top
 * matches — Adzuna's free tier is the scarce resource).
 */
export async function refreshSalaryBenchmarks(
  repo: Repository,
  opts: {
    /** the top matches Adzuna is spent on (its free tier is the scarce resource) */
    postings?: PostingSummary[];
    /** the active corpus when the caller already loaded it (one load per sync phase) */
    active?: PostingSummary[];
  } = {},
): Promise<BenchmarkStats> {
  const stats: BenchmarkStats = { levelsFetched: 0, adzunaFetched: 0, adzunaEnabled: hasAdzunaKeys() };
  const active = opts.active ?? (await activePostingSummaries(repo));
  const targets = active.filter((p) => !hasStatedSalary(p)).map((p) => estimateTargetOf(p)).filter((t): t is EstimateTarget => !!t && ENG.has(t.archetype));

  const markets = new Set(targets.map((t) => t.market).filter((m) => LEVELS_MARKET_SLUG[m]));
  // REMOTE fallback and cross-market company pay tiers both read US levels.fyi benchmarks
  if (targets.some((t) => t.market === "REMOTE") || markets.size > 0) markets.add("US");
  const rolesByMarket = new Map<string, Set<LevelsRoleSlug>>();
  for (const m of markets) rolesByMarket.set(m, new Set<LevelsRoleSlug>(["software-engineer"]));
  for (const t of targets) {
    const m = t.market === "REMOTE" ? "US" : t.market;
    const role = LEVELS_ROLE_SLUG[t.archetype];
    if (role && rolesByMarket.has(m)) rolesByMarket.get(m)!.add(role);
  }
  for (const [market, roles] of rolesByMarket) {
    for (const role of roles) {
      for (const page of ["all", "entry-level", "senior"] as const) {
        const key = levelsKey(market, page, role);
        if (await repo.getSalaryCache(key)) continue;
        const lv = await fetchLevelsMarket(market, page, role);
        await repo.putSalaryCache({
          key, roleArchetype: role.replace(/-/g, "_"), location: market,
          estMin: lv?.p25 ?? null, estMax: lv?.p75 ?? null, estMedian: lv?.median ?? null, sampleCount: lv?.sampleCount ?? null,
          currency: lv?.currency ?? "", source: "levelsfyi", confidence: "medium",
          ttlDays: lv ? LEVELS_TTL_DAYS : MISS_TTL_DAYS,
        });
        if (lv) stats.levelsFetched++;
      }
    }
  }

  if (stats.adzunaEnabled) {
    const wanted = (opts.postings ?? []).filter((p) => !hasStatedSalary(p)).map((p) => estimateTargetOf(p));
    const seen = new Set<string>();
    for (const t of wanted) {
      if (!t || !ENG.has(t.archetype) || !ADZUNA_MARKET[t.market]) continue;
      const key = adzunaKey(t.market, t.archetype, t.level);
      if (seen.has(key)) continue;
      seen.add(key);
      if (await repo.getSalaryCache(key)) continue;
      const az = await fetchAdzunaSalary(t.market, t.archetype, t.level);
      await repo.putSalaryCache({
        key, roleArchetype: t.archetype, location: t.market,
        estMin: az?.p25 ?? null, estMax: az?.p75 ?? null, estMedian: az?.median ?? null, sampleCount: az?.sampleCount ?? null,
        currency: az?.currency ?? "", source: "adzuna", confidence: "medium",
        ttlDays: az ? ADZUNA_TTL_DAYS : MISS_TTL_DAYS,
      });
      if (az) stats.adzunaFetched++;
    }
  }
  return stats;
}

// ── backfill: re-parse stated salaries with the current extractor ────────────────────

/** Legacy sources that sent a salary FIELD before `salaryRaw` was stored (so null-salaryRaw rows are capped, not dropped). */
const SALARY_FIELD_SOURCES = new Set([
  "lever", "ashby", "bamboohr", "breezy", "personio", "recruitee",
  "himalayas", "remoteok", "jobicy", "remotive", "adzuna", "careerjet", "jsearch",
  "cutshort", "wellfound", "reddit", "naukri", "peerlist", "darwinbox", "json_feed",
]);

export interface ReparseStats {
  scanned: number;
  changed: number;
  /** bands that no longer parse (boilerplate read as pay) — now "none" */
  removed: number;
  /** field-sourced bands we can't re-verify until the next poll — kept, capped at medium */
  capped: number;
}

/**
 * Re-run the stated-salary parse over stored postings. Exact when the posting carries its
 * `salaryRaw`. Legacy rows (stored before it was kept) re-parse from the JD; a field-sourced
 * band (Lever/Ashby/…) that the JD alone can't reproduce may be real (the field isn't in the
 * JD) or may be an old boilerplate misparse — we can't tell, so it's kept at `medium`: never
 * a hard exclusion, never a comparable, half weight in scoring. The board's next poll
 * re-parses it exactly from the stored field.
 */
export async function reparseStatedSalaries(repo: Repository): Promise<ReparseStats> {
  const stats: ReparseStats = { scanned: 0, changed: 0, removed: 0, capped: 0 };
  // per posting and reads the JD: streamed a batch at a time (rewriting a yielded row is safe)
  for await (const batch of repo.iterateActivePostings()) {
    for (const p of batch) {
      stats.scanned++;
      const cur = p.salary;
      const had = hasStatedSalary(p); // read before the write: a repo may hand back live objects
      let next = parseStatedSalary(p.salaryRaw ?? null, p.jdText, p.location);
      if (next.source === "none" && had && p.salaryRaw == null && SALARY_FIELD_SOURCES.has(p.source)) {
        if (cur.confidence === "medium" || cur.confidence === "low") continue; // already capped
        next = { ...cur, confidence: "medium" };
        stats.capped++;
      }
      const same = (next.source === "none" && !had) || sameBand(next, cur);
      if (same) continue;
      await repo.updatePostingSalary(p.id, next);
      stats.changed++;
      if (next.source === "none" && had) stats.removed++;
    }
  }
  return stats;
}

function sameBand(a: SalaryBand, b: SalaryBand): boolean {
  return (
    a.min === b.min && a.max === b.max && a.currency === b.currency && a.source === b.source && a.confidence === b.confidence &&
    (a.period ?? "year") === (b.period ?? "year") && (a.basis ?? null) === (b.basis ?? null) && !!a.equity === !!b.equity
  );
}

export interface SalaryReparseRun extends ReparseStats {
  fromVersion: number | null;
  toVersion: number;
}

/**
 * Re-parse stored salaries once per SALARY_PARSE_VERSION (core), the way `renormalizeIfStale`
 * does for locations: null when the store is current. A store recorded by NEWER code is left
 * alone. `force` re-runs regardless (the worker's `salary`). Idempotent.
 */
export async function reparseSalariesIfStale(repo: Repository, opts: { force?: boolean } = {}): Promise<SalaryReparseRun | null> {
  const recorded = await repo.getStoreMeta(SALARY_PARSE_VERSION_KEY);
  const parsed = recorded == null ? null : Number(recorded);
  const fromVersion = parsed != null && Number.isFinite(parsed) ? parsed : null;
  if (!opts.force && fromVersion != null && fromVersion >= SALARY_PARSE_VERSION) return null;
  const stats = await reparseStatedSalaries(repo);
  if (fromVersion == null || fromVersion < SALARY_PARSE_VERSION) await repo.setStoreMeta(SALARY_PARSE_VERSION_KEY, String(SALARY_PARSE_VERSION));
  return { ...stats, fromVersion, toVersion: SALARY_PARSE_VERSION };
}

// ── backtest: does the confidence score mean anything? ───────────────────────────────

export interface BacktestBucket {
  label: string;
  n: number;
  /** share of hidden true midpoints inside the estimated p25–p75 band (≈50% if calibrated) */
  inBand: number;
  /** share whose true range overlaps the estimated band at all */
  overlap: number;
  /** median |estimate median ÷ true midpoint − 1| */
  medianError: number;
}

export interface BacktestReport {
  mode: "all-evidence" | "without-employer-evidence";
  calibrated: boolean;
  /** postings with a trustworthy stated range (the answer key) */
  evaluated: number;
  /** of those, how many got an estimate */
  answered: number;
  overall: BacktestBucket;
  byConfidence: BacktestBucket[];
  byMarket: BacktestBucket[];
  /** one row per re-estimated posting — what calibration learns from */
  rows: BacktestRow[];
}

/**
 * Hide each stated range, estimate it from everything else, compare (§11.4). The estimator
 * already excludes the target from its own comparables, so this is leave-one-out; with
 * `withoutEmployerEvidence` it also drops the employer's other ranges and benchmarks —
 * the leak-free view (a req cross-posted to five cities can't vouch for itself).
 */
export async function backtestSalaryEstimates(
  repo: Repository,
  opts: {
    withoutEmployerEvidence?: boolean;
    calibrated?: boolean;
    /** the active corpus when the caller already loaded it */
    postings?: PostingSummary[];
  } = {},
): Promise<BacktestReport> {
  const active = opts.postings ?? (await activePostingSummaries(repo));
  const calibrated = opts.calibrated ?? true;
  const estimate = await loadSalaryEstimator(repo, { postings: active, calibrated });
  const rows: Array<{ conf: number; market: string; family: BacktestRow["family"]; inBand: boolean; overlap: boolean; err: number }> = [];
  let evaluated = 0;
  for (const p of active) {
    const truth = compSampleOf(p);
    if (!truth) continue;
    evaluated++;
    const e = estimate(p, { withoutEmployerEvidence: opts.withoutEmployerEvidence });
    if (!e) continue;
    rows.push({
      conf: e.confidenceScore,
      market: truth.market,
      family: salaryRoleFamily(p.roleArchetype),
      inBand: truth.mid >= e.min && truth.mid <= e.max,
      overlap: truth.hi >= e.min && truth.lo <= e.max,
      err: Math.abs(e.median / truth.mid - 1),
    });
  }
  const bucket = (label: string, rs: typeof rows): BacktestBucket => {
    const errs = rs.map((r) => r.err).sort((a, b) => a - b);
    return {
      label,
      n: rs.length,
      inBand: rs.length ? rs.filter((r) => r.inBand).length / rs.length : 0,
      overlap: rs.length ? rs.filter((r) => r.overlap).length / rs.length : 0,
      medianError: errs.length ? errs[Math.floor(errs.length / 2)]! : 0,
    };
  };
  const bands: Array<[string, number, number]> = [["< 0.30", 0, 0.3], ["0.30–0.50", 0.3, 0.5], ["0.50–0.70", 0.5, 0.7], ["≥ 0.70", 0.7, 1.01]];
  return {
    mode: opts.withoutEmployerEvidence ? "without-employer-evidence" : "all-evidence",
    calibrated,
    evaluated,
    answered: rows.length,
    overall: bucket("all", rows),
    byConfidence: bands.map(([l, lo, hi]) => bucket(l, rows.filter((r) => r.conf >= lo && r.conf < hi))),
    byMarket: [...new Set(rows.map((r) => r.market))].map((m) => bucket(m, rows.filter((r) => r.market === m))).sort((a, b) => b.n - a.n),
    rows: rows.map((r) => ({ market: r.market, family: r.family, confidence: r.conf, err: r.err })),
  };
}

// ── calibration ────────────────────────────────────────────────────────────────────────

// v2: per market × role family (v1 was per market; its rows are simply no longer read, and
// the new stamp makes the next poll recalibrate)
const CAL_KEY = (segment: string) => `cal:v2:${segment}`;
const CAL_STAMP = "cal:v2:_run";
const CAL_SEGMENTS = Object.keys(MARKET_CURRENCY).flatMap((m) => [calibrationKey(m, "eng"), calibrationKey(m, "other")]);
const CAL_TTL_DAYS = 7;

/**
 * Backtest the uncalibrated estimator leak-free (no employer evidence — the typical case)
 * and store a confidence factor per market × role family (`calibrateSalaryScores`), cached a
 * week. A segment without enough stated ranges to judge keeps factor 1 (its entry is cleared).
 */
export async function calibrateSalaryConfidence(
  repo: Repository,
  opts: { postings?: PostingSummary[] } = {},
): Promise<Map<string, MarketCalibration>> {
  const bt = await backtestSalaryEstimates(repo, { withoutEmployerEvidence: true, calibrated: false, postings: opts.postings });
  const cal = calibrateSalaryScores(bt.rows);
  for (const segment of CAL_SEGMENTS) {
    const c = cal.get(segment);
    await repo.putSalaryCache({
      key: CAL_KEY(segment), roleArchetype: null, location: segment,
      estMin: null, estMax: null, estMedian: c?.factor ?? null, sampleCount: c?.n ?? null,
      currency: "", source: "backtest", confidence: "medium", ttlDays: CAL_TTL_DAYS,
    });
  }
  await repo.putSalaryCache({
    key: CAL_STAMP, estMin: null, estMax: null, estMedian: bt.rows.length, sampleCount: bt.rows.length,
    currency: "", source: "backtest", confidence: "medium", ttlDays: CAL_TTL_DAYS,
  });
  return cal;
}

/** Recalibrate when last week's calibration has expired (cheap, offline). */
export async function ensureSalaryCalibration(repo: Repository, opts: { postings?: PostingSummary[] } = {}): Promise<boolean> {
  if (await repo.getSalaryCache(CAL_STAMP)) return false;
  await calibrateSalaryConfidence(repo, opts);
  return true;
}

async function loadCalibration(repo: Repository): Promise<Map<string, MarketCalibration>> {
  const out = new Map<string, MarketCalibration>();
  for (const segment of CAL_SEGMENTS) {
    const e = await repo.getSalaryCache(CAL_KEY(segment));
    if (e?.estMedian != null && e.sampleCount != null) out.set(segment, { factor: e.estMedian, n: e.sampleCount });
  }
  return out;
}
