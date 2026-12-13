import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildCandidateSkillIndex,
  dedup,
  rankPostings,
  recommendResume,
  scorePostingMulti,
  type Match,
  type Posting,
  type Profile,
  type Resume,
} from "@jobflow/core";
import { InMemoryRepository, type Repository } from "@jobflow/db";
import { rebuildMatches } from "../src/match.js";
import { backtestSalaryEstimates, loadSalaryEstimator } from "../src/salary.js";
import { renormalizePostings } from "../src/renormalize.js";
import { activePostingSummaries } from "../src/corpus.js";
import { localEmbedder } from "../src/embedder.js";
import { sampleProfile } from "../src/sample.js";
import { seedSyntheticCorpus } from "./synthetic-corpus.js";

/**
 * The whole-corpus passes now stream (`iterateActivePostings`) or hold summaries instead of
 * `listActivePostings()`. These pin that the RESULTS are unchanged: each is compared with the
 * old one-array computation over the same postings in the iterator's (id) order.
 */

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

async function corpusRepo(n = 400): Promise<InMemoryRepository> {
  const repo = new InMemoryRepository();
  await seedSyntheticCorpus(repo, n, localEmbedder);
  return repo;
}

/** capture what rebuildMatches persists */
function recordMatches(repo: Repository): Match[] {
  const saved: Match[] = [];
  const orig = repo.saveMatches.bind(repo);
  repo.saveMatches = async (ms: Match[]) => {
    saved.push(...ms);
    return orig(ms);
  };
  return saved;
}

const comparable = (ms: Match[]) => ms.map(({ id: _id, generatedAt: _at, ...rest }) => rest);

function asMatch(tenantId: string, s: ReturnType<typeof rankPostings>["ranked"][number], extra: Partial<Match> = {}) {
  return {
    tenantId, postingId: s.postingId, score: s.score, scoreBreakdown: s.breakdown, rulePass: s.rulePass,
    whyFit: s.flags.stack.note, gap: null, stackNote: s.flags.stack.note, levelNote: s.flags.levelNote,
    redFlags: s.flags.hardExclusionReason ? [...s.flags.redFlags, s.flags.hardExclusionReason] : s.flags.redFlags,
    resumeId: null, resumeSlug: null, resumeScores: null, resumeAdvice: null, ...extra,
  };
}

/** the pre-streaming dedup step over one loaded array */
async function referenceCanonical(repo: Repository) {
  const active = (await repo.listActivePostings()).sort(byId);
  const { canonicalByPostingId } = dedup(active);
  const ids = new Set(canonicalByPostingId.values());
  return { active, canonicalByPostingId, canonical: active.filter((p: Posting) => ids.has(p.id)) };
}

describe("rebuildMatches streams the corpus with unchanged results", () => {
  it("single-résumé ranking: same matches, order, canonical pointers and counts", async () => {
    const repo = await corpusRepo();
    const profile = sampleProfile(randomUUID());
    const saved = recordMatches(repo);
    const res = await rebuildMatches(repo, profile, { embedder: localEmbedder });

    const embedded = (await repo.getProfile(profile.tenantId)) as Profile; // with the embedding rebuild computed
    const ref = await referenceCanonical(repo);
    const { ranked, excluded } = rankPostings(ref.canonical, embedded);
    expect(comparable(saved)).toEqual([...ranked, ...excluded].map((s) => asMatch(profile.tenantId, s)));
    expect(res.scored).toBe(ref.canonical.length);
    expect(res.ranked).toBe(ranked.length);
    expect(res.excluded).toBe(excluded.length);
    expect(res.topPostingIds).toEqual(ranked.slice(0, 30).map((r) => r.postingId));
    // dedup really ran across sources, and its pointers were written as before
    expect(ref.canonical.length).toBeLessThan(ref.active.length);
    for (const p of ref.active) {
      const cid = ref.canonicalByPostingId.get(p.id)!;
      expect(p.canonicalId).toBe(cid === p.id ? null : cid);
    }
  });

  it("several résumés: same winners, per-résumé scores and advice", async () => {
    const repo = await corpusRepo(250);
    const profile = sampleProfile(randomUUID());
    const resume = (slug: string, skills: string[], isDefault = false): Resume => ({
      id: randomUUID(), tenantId: profile.tenantId, slug, name: slug, category: "custom", tags: [], targetArchetypes: [],
      skills, resumeText: `Built systems with ${skills.join(", ")}.`, resumeLatex: "", resumeFile: null, embedding: null,
      isDefault, createdAt: new Date(), updatedAt: new Date(),
    });
    await repo.saveResume(resume("backend", ["java", "kafka", "postgres"], true));
    await repo.saveResume(resume("frontend", ["typescript", "react"]));
    const saved = recordMatches(repo);
    await rebuildMatches(repo, profile, { embedder: localEmbedder });

    const embedded = (await repo.getProfile(profile.tenantId)) as Profile;
    const resumes = await repo.listResumes(profile.tenantId); // embedded by the rebuild
    const skillIndex = buildCandidateSkillIndex(resumes, [], [], embedded.prefs.stackProfile);
    const ref = await referenceCanonical(repo);
    const scoredAll = ref.canonical.map((p) => {
      const multi = scorePostingMulti(p, embedded, resumes);
      const advice = multi.winningResume ? recommendResume(p, multi.winningResume, resumes, multi.resumeScores, skillIndex) : null;
      return { multi, advice };
    });
    const ranked = scoredAll.filter((x) => x.multi.best.rulePass).sort((a, b) => b.multi.best.score - a.multi.best.score);
    const excluded = scoredAll.filter((x) => !x.multi.best.rulePass);
    const expected = [...ranked, ...excluded].map(({ multi, advice }) =>
      asMatch(profile.tenantId, multi.best, {
        resumeId: multi.winningResume?.id ?? null,
        resumeSlug: multi.winningResume?.slug ?? null,
        resumeScores: Object.keys(multi.resumeScores).length ? multi.resumeScores : null,
        resumeAdvice: advice,
      }),
    );
    expect(comparable(saved)).toEqual(expected);
    expect(saved.some((m) => m.resumeSlug === "frontend")).toBe(true);
  });
});

describe("salary passes read summaries with unchanged results", () => {
  it("the estimator prices every posting the same from summaries as from full postings", async () => {
    const repo = await corpusRepo();
    const now = new Date("2026-12-02T00:00:00Z");
    const full = (await repo.listActivePostings()).sort(byId);
    const summaries = await activePostingSummaries(repo);
    expect(summaries.map((s) => s.id)).toEqual(full.map((p) => p.id));
    const fromFull = await loadSalaryEstimator(repo, { now, postings: full });
    const fromSummaries = await loadSalaryEstimator(repo, { now }); // its default: summaries
    let priced = 0;
    for (let i = 0; i < full.length; i++) {
      const a = fromFull(full[i]!);
      expect(fromSummaries(summaries[i]!)).toEqual(a);
      if (a) priced++;
    }
    expect(priced).toBeGreaterThan(0);
  });

  it("the backtest report is the same from summaries as from full postings", async () => {
    const repo = await corpusRepo();
    const full = (await repo.listActivePostings()).sort(byId);
    const a = await backtestSalaryEstimates(repo, { withoutEmployerEvidence: true, calibrated: false, postings: full });
    const b = await backtestSalaryEstimates(repo, { withoutEmployerEvidence: true, calibrated: false });
    expect(b).toEqual(a);
    expect(a.evaluated).toBeGreaterThan(0);
  });
});

describe("renormalizePostings streams through a Repository", () => {
  it("scans every active posting via the iterator, same stats as a list-only store", async () => {
    const repo = await corpusRepo(120);
    let iterated = 0;
    const store = {
      listActivePostings: () => repo.listActivePostings(),
      updatePostingNormalized: repo.updatePostingNormalized.bind(repo),
      async *iterateActivePostings(opts?: { batchSize?: number }) {
        for await (const batch of repo.iterateActivePostings({ ...opts, batchSize: 50 })) {
          iterated += batch.length;
          yield batch;
        }
      },
    };
    const listOnly = { listActivePostings: store.listActivePostings, updatePostingNormalized: async () => {} };
    const expected = await renormalizePostings(listOnly);
    const got = await renormalizePostings(store);
    expect(got).toEqual(expected);
    expect(iterated).toBe(await repo.countActivePostings());
    expect(got.scanned).toBe(iterated);
  });
});
