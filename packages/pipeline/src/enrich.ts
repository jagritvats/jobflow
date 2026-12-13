import { salaryMarketOf } from "@jobflow/core";
import { LEVELS_MARKET_SLUG, fetchLevelsComp, fetchLevelsCompanyMarket, slugFromName } from "@jobflow/adapters";
import type { Repository } from "@jobflow/db";
import {
  ensureSalaryCalibration,
  estimatePostingSalaries,
  levelsCompanyBenchmark,
  refreshSalaryBenchmarks,
  type EstimateStats,
} from "./salary.js";
import { activePostingSummaries } from "./corpus.js";

/**
 * Tier-1 enrichment (§11.4). The NETWORK half is GATED ON MATCH SCORE — rate-limited
 * sources are only worth spending on roles you'd act on — so it runs for the top-N matches;
 * the estimate itself is offline and re-prices every posting. Cloud-safe (no Tier-3).
 *
 *   1. per top company: levels.fyi comp benchmark (median + family breakdown), and its
 *      level ladder in each market its top postings are in (company × country), ~30d
 *   2. market benchmarks: levels.fyi market×level pages, Adzuna role×level×country (keyed)
 *   3. recalibrate confidence per market × role family from a backtest when last week's has expired
 *   4. estimate every active posting that states no pay → `posting.salaryEstimate`
 *      (never written into `posting.salary`, which is only ever what the posting says)
 */

export interface EnrichStats {
  companiesEnriched: number;
  /** employer level ladders fetched (levels.fyi company × country) */
  companyLaddersFetched: number;
  levelsMarketFetched: number;
  adzunaFetched: number;
  adzunaUsed: boolean;
  postingsEstimated: number;
  estimate: EstimateStats;
}

export async function enrichTopMatches(
  repo: Repository,
  opts: { tenantId: string; limit?: number; staleDays?: number; extraTopCompanies?: number } = { tenantId: "" },
): Promise<EnrichStats> {
  const limit = opts.limit ?? 40;
  const staleDays = opts.staleDays ?? 30;
  const extraTopCompanies = opts.extraTopCompanies ?? 20;
  let companiesEnriched = 0;
  let companyLaddersFetched = 0;

  const matches = await repo.listMatches(opts.tenantId, limit);
  // Fetch market-wide benchmarks FIRST (few requests, prices the entire corpus) before
  // per-company ladders so we never hit upstream rate limits before market pages populate.
  // the active corpus, read once for this run (benchmarks, top employers, calibration, estimates)
  // — as summaries: none of those read the JD or the embedding
  const active = await activePostingSummaries(repo);
  const bench = await refreshSalaryBenchmarks(repo, { postings: matches.map((m) => m.posting), active });
  // the pay markets each top company is hiring in (among its top matches + active postings)
  const marketsByCompany = new Map<string, Set<string>>();
  const orderedTargets: Array<{ companyId: string; companyName: string }> = [];
  const added = new Set<string>();
  const record = (companyId: string, companyName: string, market: string | null) => {
    if (!added.has(companyId)) {
      added.add(companyId);
      orderedTargets.push({ companyId, companyName });
    }
    if (market && LEVELS_MARKET_SLUG[market]) {
      const set = marketsByCompany.get(companyId) ?? new Set<string>();
      set.add(market);
      marketsByCompany.set(companyId, set);
    }
  };
  for (const m of matches) {
    record(m.posting.companyId, m.posting.companyName, salaryMarketOf(m.posting.location));
  }
  // Also enrich the highest-volume active employers (e.g. major India/US boards) so their
  // levels.fyi ladders price the bulk of the feed, not just one tenant's top-N matches.
  if (extraTopCompanies > 0) {
    const byCompany = new Map<string, { name: string; count: number; markets: Set<string> }>();
    for (const p of active) {
      const entry = byCompany.get(p.companyId) ?? { name: p.companyName, count: 0, markets: new Set<string>() };
      entry.count++;
      const mk = salaryMarketOf(p.location);
      if (mk && LEVELS_MARKET_SLUG[mk]) entry.markets.add(mk);
      byCompany.set(p.companyId, entry);
    }
    const topByVol = [...byCompany.entries()]
      .filter(([, v]) => v.markets.size > 0)
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, extraTopCompanies);
    for (const [cid, info] of topByVol) {
      for (const mk of info.markets) record(cid, info.name, mk);
    }
  }

  for (const target of orderedTargets) {
    const company = await repo.getCompany(target.companyId);
    const companyName = company?.name || target.companyName;

    // the employer's own ladder in each market it's hiring in here (verified offers)
    for (const market of marketsByCompany.get(target.companyId) ?? []) {
      const prior = company?.compBenchmarks?.find((b) => b.source === "levelsfyi" && b.market === market);
      if (prior && daysSince(prior.fetchedAt) < staleDays) continue;
      // pass the raw company name so fetchLevelsCompanyMarket tries slugCandidates()
      const lv = await fetchLevelsCompanyMarket(companyName, market);
      await repo.saveCompanyEnrichment(target.companyId, { compBenchmark: levelsCompanyBenchmark(lv, market) });
      if (lv) companyLaddersFetched++;
    }

    if (company?.enrichedAt && daysSince(company.enrichedAt) < staleDays) continue;
    const levels = await fetchLevelsComp(companyName || slugFromName(target.companyName));
    if (levels) {
      await repo.saveCompanyEnrichment(target.companyId, {
        compMedian: levels.medianAll,
        compCurrency: levels.currency,
        compSource: "levelsfyi",
        compBreakdown: levels.families.slice(0, 12),
      });
      companiesEnriched++;
    } else if (company && !company.enrichedAt) {
      // mark attempted so we don't refetch a miss every run
      await repo.saveCompanyEnrichment(target.companyId, { compSource: "none" });
    }
  }

  await ensureSalaryCalibration(repo, { postings: active });
  const estimate = await estimatePostingSalaries(repo, { postings: active });
  return {
    companiesEnriched,
    companyLaddersFetched,
    levelsMarketFetched: bench.levelsFetched,
    adzunaFetched: bench.adzunaFetched,
    adzunaUsed: bench.adzunaEnabled,
    postingsEstimated: estimate.estimated,
    estimate,
  };
}

function daysSince(t: string | Date): number {
  return (Date.now() - new Date(t as string).getTime()) / 86_400_000;
}
