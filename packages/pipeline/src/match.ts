import { createHash, randomUUID } from "node:crypto";
import {
  buildCandidateSkillIndex,
  dedup,
  projectProfileForResume,
  rankPostings,
  recommendResume,
  resumeEmbeddingText,
  scorePostingMulti,
  type Match,
  type Posting,
  type Profile,
  type Resume,
} from "@jobflow/core";
import type { Repository } from "@jobflow/db";
import { localEmbedder, type Embedder } from "./embedder.js";
import { loadFxRates } from "./fx.js";

export interface RebuildResult {
  scored: number;
  ranked: number;
  excluded: number;
  topPostingIds: string[];
  /** top matches carrying an LLM narrative this rebuild (cached + newly written) */
  narrated: number;
  /** of those, how many needed a fresh LLM call */
  narratedFresh: number;
}

/** The LLM re-rank write-up for one match (§11.6) — packages/llm's RerankNarrative shape. */
export interface Narrative {
  whyFit: string;
  gap: string;
  redFlags: string[];
  /** small nudge (-10..+10) for what the deterministic score missed */
  scoreAdjust: number;
}

/**
 * The re-ranker, handed in by the caller (pipeline doesn't depend on llm): the worker
 * binds packages/llm's `rerankMatch` — HONEST_VOICE + the Evidence Bank (invariant #3).
 */
export interface Narrator {
  /**
   * `ctx.profile` is the candidate as the WINNING base résumé presents them (its text, skills,
   * targets — `projectProfileForResume`), so the write-up judges the résumé that would be sent.
   * Narrators that ignore it fall back to the profile they were built with.
   */
  narrate(
    posting: Posting,
    prior: { stackNote: string | null; levelNote: string | null; redFlags: string[] },
    ctx?: { profile: Profile; resume: Resume | null },
  ): Promise<Narrative>;
  /** model id recorded on each cached narrative */
  model: string;
  /** how many top matches to narrate (default 15) — the LLM cost bound */
  top?: number;
}

/**
 * Recompute matches for a tenant: ensure the profile is embedded, dedup active
 * postings (canonical winner wins), score the canonical set with soft weights,
 * persist matches. The LLM re-ranker (packages/llm) runs after this on the top-N.
 */
export async function rebuildMatches(
  repo: Repository,
  profile: Profile,
  opts: {
    embedder?: Embedder;
    /**
     * LLM re-ranker for the top-N. Without one, narratives already cached for unchanged
     * postings are still applied — so a settings re-rank in the web doesn't wipe them.
     */
    narrator?: Narrator;
  } = {},
): Promise<RebuildResult> {
  const embedder = opts.embedder ?? localEmbedder;
  // score salary against the store's newest cached FX rates (a no-op when none are cached)
  await loadFxRates(repo).catch(() => null);

  const active = await repo.listActivePostings();

  // ensure a profile embedding from the SAME model as the postings': it's computed once
  // and saved, so after switching LLM_PROVIDER a stale one would be compared against
  // vectors of another size (cosine over mismatched dims is noise)
  const dims = active.find((p) => p.jdEmbedding?.length)?.jdEmbedding?.length;
  if (!profile.profileEmbedding || (dims && profile.profileEmbedding.length !== dims)) {
    const text = `${profile.prefs.stackProfile.join(" ")} ${profile.prefs.targetArchetypes.join(" ")} ${profile.masterResume}`;
    profile = { ...profile, profileEmbedding: await embedder(text) };
    await repo.saveProfile(profile);
  }

  // dedup → keep canonical winners only (richest source per cluster)
  const { canonicalByPostingId } = dedup(active);
  const activeById = new Map(active.map((p) => [p.id, p]));
  for (const [pid, cid] of canonicalByPostingId) {
    const stored = activeById.get(pid)?.canonicalId ?? null;
    const want = pid === cid ? null : cid;
    // a posting that is its own canonical again (its old cluster split, or the winner went
    // stale) must drop the pointer — the browse feed hides anything that still has one.
    if (stored !== want) await repo.setCanonical(pid, want);
  }
  const canonicalIds = new Set(canonicalByPostingId.values());
  const canonical: Posting[] = active.filter((p) => canonicalIds.has(p.id));

  // Load multi-résumé variants (if any) and ensure each has a matching-dim cached embedding
  let resumes: Resume[] = await repo.listResumes(profile.tenantId);
  if (resumes.length) {
    const updated: Resume[] = [];
    for (const r of resumes) {
      if (!r.embedding || (dims && r.embedding.length !== dims)) {
        const emb = await embedder(resumeEmbeddingText(r));
        const saved = await repo.saveResume({ ...r, embedding: emb, updatedAt: new Date() });
        updated.push(saved);
      } else {
        updated.push(r);
      }
    }
    resumes = updated;
  }

  const now = new Date();
  let matches: Match[];
  let rankedCount: number;
  let excludedCount: number;
  let topPostingIds: string[];

  if (resumes.length) {
    const [evidence, kbDocs] = await Promise.all([
      repo.listEvidence(profile.tenantId),
      repo.listKnowledge(profile.tenantId),
    ]);
    const skillIndex = buildCandidateSkillIndex(resumes, evidence, kbDocs, profile.prefs.stackProfile);
    const scoredAll = canonical.map((p) => {
      const multi = scorePostingMulti(p, profile, resumes);
      const advice = multi.winningResume
        ? recommendResume(p, multi.winningResume, resumes, multi.resumeScores, skillIndex)
        : null;
      return { multi, advice };
    });
    const ranked = scoredAll.filter((x) => x.multi.best.rulePass).sort((a, b) => b.multi.best.score - a.multi.best.score);
    const excluded = scoredAll.filter((x) => !x.multi.best.rulePass);
    rankedCount = ranked.length;
    excludedCount = excluded.length;
    topPostingIds = ranked.slice(0, 30).map((x) => x.multi.best.postingId);
    matches = [...ranked, ...excluded].map(({ multi, advice }) => {
      const s = multi.best;
      return {
        id: randomUUID(),
        tenantId: profile.tenantId,
        postingId: s.postingId,
        score: s.score,
        scoreBreakdown: s.breakdown,
        rulePass: s.rulePass,
        whyFit: s.flags.stack.note,
        gap: null,
        stackNote: s.flags.stack.note,
        levelNote: s.flags.levelNote,
        redFlags: s.flags.hardExclusionReason
          ? [...s.flags.redFlags, s.flags.hardExclusionReason]
          : s.flags.redFlags,
        resumeId: multi.winningResume?.id ?? null,
        resumeSlug: multi.winningResume?.slug ?? null,
        resumeScores: Object.keys(multi.resumeScores).length ? multi.resumeScores : null,
        resumeAdvice: advice,
        generatedAt: now,
      };
    });
  } else {
    const { ranked, excluded } = rankPostings(canonical, profile);
    rankedCount = ranked.length;
    excludedCount = excluded.length;
    topPostingIds = ranked.slice(0, 30).map((r) => r.postingId);
    matches = [...ranked, ...excluded].map((s) => ({
      id: randomUUID(),
      tenantId: profile.tenantId,
      postingId: s.postingId,
      score: s.score,
      scoreBreakdown: s.breakdown,
      rulePass: s.rulePass,
      whyFit: s.flags.stack.note,
      gap: null,
      stackNote: s.flags.stack.note,
      levelNote: s.flags.levelNote,
      redFlags: s.flags.hardExclusionReason
        ? [...s.flags.redFlags, s.flags.hardExclusionReason]
        : s.flags.redFlags,
      resumeId: null,
      resumeSlug: null,
      resumeScores: null,
      resumeAdvice: null,
      generatedAt: now,
    }));
  }

  const byId = new Map(canonical.map((p) => [p.id, p]));
  const top = opts.narrator?.top ?? DEFAULT_NARRATE_TOP;
  const n = await applyNarratives(
    repo,
    profile,
    matches.filter((m) => m.rulePass).sort((a, b) => b.score - a.score).slice(0, top),
    byId,
    opts.narrator,
    new Map(resumes.map((r) => [r.id, r])),
  );

  await repo.saveMatches(matches);

  return {
    scored: canonical.length,
    ranked: rankedCount,
    excluded: excludedCount,
    topPostingIds,
    narrated: n.narrated,
    narratedFresh: n.fresh,
  };
}

const DEFAULT_NARRATE_TOP = 15;

/**
 * Attach LLM narratives to the top matches (§11.6), in place. Each narrative is cached in
 * `generation` (kind "rerank") under a hash of what it was written from — the posting's
 * content and the profile/evidence it's judged against — so every rank reuses it until
 * either changes, and a paid model is only called for new or changed top cards. With several
 * résumés the candidate is the WINNING résumé's projection, its id is in the hash, and the
 * narrative is cached in that résumé's slot (a different winner is a different write-up).
 */
async function applyNarratives(
  repo: Repository,
  profile: Profile,
  top: Match[],
  postings: Map<string, Posting>,
  narrator: Narrator | undefined,
  resumesById: Map<string, Resume> = new Map(),
): Promise<{ narrated: number; fresh: number }> {
  let narrated = 0;
  let fresh = 0;
  if (!top.length) return { narrated, fresh };
  const evidence = await repo.listEvidence(profile.tenantId);
  const evidenceKey = evidence.map((e) => e.id).sort();
  // one projected candidate + key per winning résumé (null = single-résumé mode)
  const views = new Map<string | null, { profile: Profile; resume: Resume | null; key: string }>();
  const viewFor = (resumeId: string | null) => {
    const resume = resumeId ? (resumesById.get(resumeId) ?? null) : null;
    const id = resume?.id ?? null;
    let v = views.get(id);
    if (!v) {
      const p = resume ? projectProfileForResume(profile, resume) : profile;
      const base = [p.yoe, p.levelBand, p.prefs.stackProfile, p.prefs.targetArchetypes, p.prefs.salaryFloor, p.prefs.currency, evidenceKey];
      // single-résumé mode keeps the pre-multi-résumé key, so cached write-ups stay valid
      const key = hash(JSON.stringify(resume ? [resume.id, hash(p.masterResume), ...base] : base));
      v = { profile: p, resume, key };
      views.set(id, v);
    }
    return v;
  };
  for (const m of top) {
    const posting = postings.get(m.postingId);
    if (!posting) continue;
    const view = viewFor(m.resumeId ?? null);
    const profileKey = view.key;
    const inputHash = hash(`${profileKey}|${posting.embedKey ?? hash(`${posting.title}
${posting.jdText}`)}`);
    let narrative: Narrative | null = null;
    const cached = await repo.getGeneration(profile.tenantId, posting.id, "rerank", "", view.resume?.id ?? null);
    if (cached?.inputHash === inputHash) {
      try {
        narrative = JSON.parse(cached.content) as Narrative;
      } catch {
        narrative = null;
      }
    }
    if (!narrative && narrator) {
      try {
        narrative = await narrator.narrate(
          posting,
          { stackNote: m.stackNote, levelNote: m.levelNote, redFlags: m.redFlags },
          { profile: view.profile, resume: view.resume },
        );
        await repo.saveGeneration({
          id: randomUUID(),
          tenantId: profile.tenantId,
          postingId: posting.id,
          baseResumeId: view.resume?.id ?? null,
          kind: "rerank",
          prompt: "",
          content: JSON.stringify(narrative),
          model: narrator.model,
          inputHash,
          createdAt: new Date(),
        });
        fresh++;
      } catch {
        narrative = null; // provider down → the deterministic notes stand
      }
    }
    if (!narrative) continue;
    m.whyFit = narrative.whyFit || m.whyFit;
    m.gap = narrative.gap || m.gap;
    m.redFlags = [...new Set([...m.redFlags, ...(narrative.redFlags ?? [])])].slice(0, 6);
    m.score = Math.max(0, Math.min(100, Math.round(m.score + Math.max(-10, Math.min(10, narrative.scoreAdjust ?? 0)))));
    narrated++;
  }
  return { narrated, fresh };
}

function hash(s: string): string {
  return createHash("sha1").update(s).digest("hex").slice(0, 24);
}
