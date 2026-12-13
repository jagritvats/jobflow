import type { InterviewBasis, InterviewProcess, InterviewReport, InterviewRound, InterviewScope, RoundType } from "./schema.js";
import { BASIS_RANK } from "./schema.js";
import { laterDate, mergeSources } from "./questions.js";
import { scopeMatch } from "./scope.js";
import { INTERVIEW_PARSE_VERSION } from "./version.js";

/**
 * Choosing what to show (plan §4 "interviewOutlook"): the strongest-basis process for the scope,
 * the rest listed as alternatives. Several observed loops of the same basis (your own, reported,
 * agent-researched) are ONE aggregated process — the modal round sequence, median durations —
 * whose confidence grows with how many reports agree and how recent they are, and which leans on
 * the prior (durations, timeline) while reports are few.
 */

const BASE_CONFIDENCE: Partial<Record<InterviewBasis, number>> = { user: 0.6, reported: 0.45, agent: 0.4, first_party: 0.6 };

/**
 * One observed loop as a process (reportCount 1, observed when it happened). A company's own
 * hiring page is stored as a report row too, but it is nobody's loop: reportCount 0.
 */
export function reportToProcess(report: InterviewReport): InterviewProcess {
  const when = report.happenedAt ?? report.sources.find((s) => s.fetchedAt)?.fetchedAt ?? (report.createdAt ? String(report.createdAt) : null);
  return {
    rounds: report.process.rounds,
    totalRounds: report.process.rounds.length,
    timelineWeeks: report.process.timelineWeeks ?? null,
    basis: report.basis,
    sources: report.sources,
    reportCount: report.basis === "first_party" ? 0 : 1,
    observedFrom: when,
    observedTo: when,
    confidence: BASE_CONFIDENCE[report.basis] ?? 0.4,
    scope: report.scope,
    parseVersion: INTERVIEW_PARSE_VERSION,
  };
}

const ms = (d: string | null | undefined): number => {
  if (!d) return NaN;
  const t = new Date(/^\d{4}-\d{2}$/.test(d) ? `${d}-01` : d).getTime();
  return Number.isFinite(t) ? t : NaN;
};

function newestOf(p: InterviewProcess): number {
  const ts = [ms(p.observedTo), ...p.sources.map((s) => ms(s.fetchedAt))].filter(Number.isFinite);
  return ts.length ? Math.max(...ts) : 0;
}

function median(xs: number[]): number | null {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
}

function mode<T>(xs: T[]): T | null {
  const counts = new Map<T, number>();
  let best: T | null = null;
  let bestN = 0;
  for (const x of xs) {
    const n = (counts.get(x) ?? 0) + 1;
    counts.set(x, n);
    if (n > bestN) {
      best = x;
      bestN = n;
    }
  }
  return best;
}

/** recency multiplier: a loop from 3 years ago says less about today's process */
function recencyFactor(newest: number, now: number): number {
  if (!newest) return 0.8;
  const months = (now - newest) / (30.44 * 86_400_000);
  return months <= 12 ? 1 : months <= 24 ? 0.85 : 0.7;
}

/**
 * Several observed loops (one basis) → one process: the most common round sequence when one
 * repeats, else the positional mode over the median length; per-round median duration /
 * difficulty, most common label / format / platform, topics by frequency. Missing durations and
 * timeline fall back to the prior's while there are fewer than 3 reports.
 */
export function aggregateProcesses(processes: InterviewProcess[], prior: InterviewProcess, now = Date.now()): InterviewProcess {
  const sorted = [...processes].sort((a, b) => newestOf(b) - newestOf(a)); // newest first breaks ties
  const seqOf = (p: InterviewProcess) => p.rounds.map((r) => r.type).join(">");
  const seqCounts = new Map<string, number>();
  for (const p of sorted) seqCounts.set(seqOf(p), (seqCounts.get(seqOf(p)) ?? 0) + 1);
  const [topSeq, topN] = [...seqCounts.entries()].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];

  let types: RoundType[];
  if (topN >= 2 && topSeq) types = topSeq.split(">") as RoundType[];
  else {
    const len = Math.round(median(sorted.map((p) => p.rounds.length)) ?? 0);
    types = [];
    for (let i = 0; i < len; i++) {
      const t = mode(sorted.map((p) => p.rounds[i]?.type).filter((x): x is RoundType => !!x));
      if (t) types.push(t);
    }
  }

  const reportCount = sorted.reduce((n, p) => n + Math.max(1, p.reportCount), 0);
  const few = reportCount < 3;
  const rounds: InterviewRound[] = types.map((type, i) => {
    // the same round in each report: same type at the same position, else the type anywhere
    const peers = sorted
      .map((p) => (p.rounds[i]?.type === type ? p.rounds[i] : p.rounds.find((r) => r.type === type)))
      .filter((r): r is InterviewRound => !!r);
    const priorRound = prior.rounds.find((r) => r.type === type);
    const dur = median(peers.map((r) => r.durationMin ?? NaN));
    const topicCounts = new Map<string, number>();
    for (const r of peers) for (const t of r.topics) topicCounts.set(t, (topicCounts.get(t) ?? 0) + 1);
    const qc = median(peers.map((r) => r.questionCount ?? NaN));
    return {
      type,
      label: mode(peers.map((r) => r.label).filter((x): x is string => !!x)),
      format: mode(peers.map((r) => r.format).filter((x): x is NonNullable<InterviewRound["format"]> => !!x)),
      durationMin: dur != null ? Math.round(dur) : few ? (priorRound?.durationMin ?? null) : null,
      difficulty: median(peers.map((r) => r.difficulty ?? NaN)),
      topics: [...topicCounts.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t).slice(0, 8),
      platform: mode(peers.map((r) => r.platform).filter((x): x is string => !!x)),
      questionCount: qc != null ? Math.round(qc) : null,
      quote: null,
      notes: dur == null && few && priorRound?.durationMin ? "duration from the typical process — the reports don't say" : null,
    };
  });

  const observed = sorted.flatMap((p) => [p.observedFrom, p.observedTo]).filter((x): x is string => !!x);
  const from = observed.reduce<string | null>((acc, d) => (acc == null || ms(d) < ms(acc) ? d : acc), null);
  const to = observed.reduce<string | null>((acc, d) => laterDate(acc, d), null);
  const timeline = median(sorted.map((p) => p.timelineWeeks ?? NaN));
  const basis = sorted[0]?.basis ?? "reported";
  const base = BASE_CONFIDENCE[basis] ?? 0.4;
  const confidence = Math.min(0.85, base + 0.08 * Math.log2(reportCount)) * recencyFactor(newestOf(sorted[0] ?? prior), now);
  return {
    rounds,
    totalRounds: rounds.length,
    timelineWeeks: timeline ?? (few ? prior.timelineWeeks : null),
    basis,
    sources: sorted.reduce<InterviewProcess["sources"]>((acc, p) => mergeSources(acc, p.sources), []),
    reportCount,
    observedFrom: from,
    observedTo: to,
    confidence: Math.round(confidence * 100) / 100,
    scope: { ...prior.scope, ...pickCompany(sorted) },
    parseVersion: INTERVIEW_PARSE_VERSION,
  };
}

function pickCompany(ps: InterviewProcess[]): Partial<InterviewScope> {
  const withId = ps.find((p) => p.scope.companyId);
  const withName = ps.find((p) => p.scope.companyName);
  const out: Partial<InterviewScope> = {};
  if (withId?.scope.companyId) out.companyId = withId.scope.companyId;
  if (withName?.scope.companyName) out.companyName = withName.scope.companyName;
  return out;
}

/** bases whose several processes are observations of one loop shape, to be aggregated */
const AGGREGATED: ReadonlySet<InterviewBasis> = new Set<InterviewBasis>(["user", "reported", "agent"]);

/**
 * The best process for the prior's scope and the rest as alternatives. Ordered by basis
 * (`BASIS_RANK`: stated > user > reported > agent > first_party > guess), then how closely the
 * scope matches, then recency, then report count. Observed loops of one basis are aggregated
 * first. The prior is always among the results, so `best` always exists.
 */
export function blendProcesses(
  processes: InterviewProcess[],
  prior: InterviewProcess,
  opts: { now?: number } = {},
): { best: InterviewProcess; alternatives: InterviewProcess[] } {
  const now = opts.now ?? Date.now();
  const target = prior.scope;
  const usable = processes.filter((p) => p && p.rounds.length > 0 && p.basis !== "guess");
  const candidates: InterviewProcess[] = [];
  for (const basis of Object.keys(BASIS_RANK) as InterviewBasis[]) {
    const group = usable.filter((p) => p.basis === basis);
    if (!group.length) continue;
    if (AGGREGATED.has(basis) && group.length >= 2) {
      // aggregate the loops that fit this role best; other-role loops stay separate alternatives
      const bestFit = Math.max(...group.map((p) => scopeMatch(p.scope, target)));
      const fit = group.filter((p) => scopeMatch(p.scope, target) >= bestFit - 1);
      const rest = group.filter((p) => !fit.includes(p));
      candidates.push(fit.length >= 2 ? aggregateProcesses(fit, prior, now) : fit[0]!, ...rest);
    } else candidates.push(...group);
  }
  candidates.push(prior);
  const ranked = candidates
    .map((p) => ({ p, rank: BASIS_RANK[p.basis], fit: scopeMatch(p.scope, target), newest: newestOf(p) }))
    .sort((a, b) => b.rank - a.rank || b.fit - a.fit || b.newest - a.newest || b.p.reportCount - a.p.reportCount)
    .map((x) => x.p);
  return { best: ranked[0]!, alternatives: ranked.slice(1) };
}
