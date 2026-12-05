import type { Evidence, KnowledgeDoc, Posting, Profile, Resume, ResumeAdvice, ResumeCategory } from "../schema/entities.js";
import type { RoleArchetype } from "../schema/enums.js";
import { skillsInText } from "../resume/skills.js";
import { isBulletLine, bulletText, stripMarkdown } from "../resume/text.js";
import { scorePosting, DEFAULT_WEIGHTS, type ScoredMatch, type ScoreWeights } from "./score.js";
import { canonicalStack, isDomainSkill, skillText, transfer } from "./stack.js";

/**
 * Multi-résumé ranking, apply/tailor/gap advice, and 1-page lint (§4, §11).
 *
 * Job-finding insight: a candidate applying across multiple tracks (e.g. backend, ai,
 * startup, platform) shouldn't dilute their profile into one muddy average. Each base
 * résumé scores the posting using its OWN skills, target archetypes and embedding while
 * keeping global constraints (salary floor, location, seniority, contact) on the profile.
 * The best-scoring résumé wins the rank; honest advice tells the user whether to apply
 * with that PDF immediately (`use_as_is`), pull in known skills from another résumé /
 * Evidence Bank / Knowledge Base (`tailor`), or expect a genuine skill gap (`gap`).
 */

const CATEGORY_ARCHETYPES: Readonly<Record<ResumeCategory, readonly RoleArchetype[]>> = {
  backend: ["backend", "fullstack"],
  ai: ["data_ml", "backend", "data_analytics"],
  startup: ["fullstack", "backend", "frontend"],
  platform: ["platform", "infra_devops", "sre"],
  frontend: ["frontend", "fullstack"],
  fullstack: ["fullstack", "backend", "frontend"],
  data: ["data_ml", "data_analytics"],
  mobile: ["mobile", "frontend"],
  custom: [],
};

export function defaultArchetypesForCategory(category: ResumeCategory): RoleArchetype[] {
  return [...(CATEGORY_ARCHETYPES[category] ?? [])];
}

/** Normalize a résumé slug ("Backend SDE-2" → "backend-sde-2"). */
export function normalizeResumeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/** Build the embedding text for one base résumé (mirrors buildProfileEmbeddingText). */
export function resumeEmbeddingText(resume: Pick<Resume, "skills" | "targetArchetypes" | "tags" | "resumeText">): string {
  return [
    resume.skills.join(" "),
    resume.targetArchetypes.join(" "),
    resume.tags.join(" "),
    resume.resumeText.slice(0, 4000),
  ]
    .filter(Boolean)
    .join("\n");
}

/** Project a résumé-scoped view of `profile` without mutating global preferences. */
export function projectProfileForResume(profile: Profile, resume: Resume): Profile {
  const skills = resume.skills.length ? resume.skills : profile.prefs.stackProfile;
  const targets = resume.targetArchetypes.length ? resume.targetArchetypes : profile.prefs.targetArchetypes;
  return {
    ...profile,
    masterResume: resume.resumeText || profile.masterResume,
    resumeLatex: resume.resumeLatex || profile.resumeLatex,
    profileEmbedding: resume.embedding ?? profile.profileEmbedding,
    prefs: {
      ...profile.prefs,
      stackProfile: skills,
      targetArchetypes: targets,
    },
  };
}

// ── close-call stage/source tie-breaking (≤ 2 points only; never overrides a real win) ──

const STARTUP_SOURCES = new Set(["wellfound", "yc", "consider", "getro", "hn_whoishiring", "peerlist"]);
const ENTERPRISE_SOURCES = new Set(["naukri", "workday", "eightfold", "oracle", "jibe", "amazon"]);
const AI_TITLE_RE = /\b(ai|llm|agent(?:ic)?|genai|gen[- ]ai|rag|nlp|ml|machine learning|deep learning|applied scientist)\b/i;
const PLATFORM_TITLE_RE = /\b(platform|infra(?:structure)?|devops|sre|site reliability|kubernetes|k8s|cloud engineer|observability|ci\/cd)\b/i;
const STARTUP_TITLE_RE = /\b(founding|0[- ]to[- ]1|full[- ]?stack|product engineer|generalist)\b/i;

function preferredCategoryFor(posting: Posting): ResumeCategory | null {
  const title = posting.title ?? "";
  if (AI_TITLE_RE.test(title) || posting.roleArchetype === "data_ml") return "ai";
  if (PLATFORM_TITLE_RE.test(title) || posting.roleArchetype === "infra_devops" || posting.roleArchetype === "sre" || posting.roleArchetype === "platform") return "platform";
  if (STARTUP_SOURCES.has(posting.source) || STARTUP_TITLE_RE.test(title)) return "startup";
  if (ENTERPRISE_SOURCES.has(posting.source)) return "backend";
  return null;
}

export interface MultiScoreResult {
  best: ScoredMatch;
  winningResume: Resume | null;
  resumeScores: Record<string, number>;
  runnerUp: { resume: Resume; scored: ScoredMatch } | null;
}

/**
 * Score one posting against every base résumé and pick the winner.
 * When `resumes` is empty, behaves identically to `scorePosting(posting, profile)`.
 */
export function scorePostingMulti(
  posting: Posting,
  profile: Profile,
  resumes: readonly Resume[],
  weights: ScoreWeights = DEFAULT_WEIGHTS,
): MultiScoreResult {
  if (!resumes.length) {
    return { best: scorePosting(posting, profile, weights), winningResume: null, resumeScores: {}, runnerUp: null };
  }

  const scored = resumes.map((resume) => ({
    resume,
    scored: scorePosting(posting, projectProfileForResume(profile, resume), weights),
  }));

  const resumeScores: Record<string, number> = {};
  for (const s of scored) resumeScores[s.resume.slug] = s.scored.score;

  const prefCat = preferredCategoryFor(posting);
  scored.sort((a, b) => {
    const diff = b.scored.score - a.scored.score;
    // Only apply stage/source affinity tie-breaking on genuine close calls (≤ 2 points)
    if (Math.abs(diff) <= 2 && prefCat) {
      const aMatch = a.resume.category === prefCat || a.resume.slug === prefCat ? 1 : 0;
      const bMatch = b.resume.category === prefCat || b.resume.slug === prefCat ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
    }
    if (diff !== 0) return diff;
    const stackDiff = b.scored.breakdown.stackAdjacency - a.scored.breakdown.stackAdjacency;
    if (Math.abs(stackDiff) > 0.01) return stackDiff;
    const archDiff = b.scored.breakdown.archetype - a.scored.breakdown.archetype;
    if (Math.abs(archDiff) > 0.01) return archDiff;
    if (a.resume.isDefault !== b.resume.isDefault) return a.resume.isDefault ? -1 : 1;
    return a.resume.slug.localeCompare(b.resume.slug);
  });

  const winner = scored[0]!;
  const second = scored[1] ?? null;
  return {
    best: winner.scored,
    winningResume: winner.resume,
    resumeScores,
    runnerUp: second,
  };
}

/**
 * Pre-extract candidate-wide skills once per rebuild so `recommendResume` stays fast across
 * 15,000+ postings.
 */
export interface CandidateSkillIndex {
  /** canonical skill -> where it exists outside a given résumé */
  byResumeId: Map<string, Set<string>>;
  /** skills found in Evidence Bank + enabled Knowledge Base notes */
  evidenceAndKb: Set<string>;
}

export function buildCandidateSkillIndex(
  resumes: readonly Resume[],
  evidence: readonly Pick<Evidence, "headline" | "detail" | "tags">[],
  kbDocs: readonly Pick<KnowledgeDoc, "title" | "body" | "tags" | "kind" | "enabled">[],
): CandidateSkillIndex {
  const byResumeId = new Map<string, Set<string>>();
  for (const r of resumes) {
    const extracted = r.resumeText ? [...skillsInText(r.resumeText)] : [];
    byResumeId.set(r.id, new Set(canonicalStack([...r.skills, ...extracted])));
  }
  const extraRaw: string[] = [];
  for (const e of evidence) {
    extraRaw.push(...(e.tags ?? []), ...skillsInText(`${e.headline} ${e.detail}`));
  }
  for (const d of kbDocs) {
    if (!d.enabled || d.kind === "rules") continue;
    extraRaw.push(...(d.tags ?? []), ...skillsInText(`${d.title} ${d.body}`));
  }
  return { byResumeId, evidenceAndKb: new Set(canonicalStack(extraRaw)) };
}

/**
 * Honest application advice for one job:
 *   - `use_as_is`: winning résumé already covers the JD's core skills — apply now.
 *   - `tailor`:    winning résumé omits JD skills you genuinely have in another résumé,
 *                  Evidence Bank or KB — tailoring can pull them in honestly (invariant #3).
 *   - `gap`:       JD asks for skills absent from all your material — tailoring won't invent them.
 */
export function recommendResume(
  posting: Posting,
  winningResume: Resume,
  allResumes: readonly Resume[],
  resumeScores: Readonly<Record<string, number>>,
  skillIndex: CandidateSkillIndex,
): ResumeAdvice {
  const winScore = resumeScores[winningResume.slug] ?? 0;

  // Runner-up if within 3 points (close call)
  let runnerUp: ResumeAdvice["runnerUp"] = null;
  const others = allResumes
    .filter((r) => r.id !== winningResume.id)
    .map((r) => ({ slug: r.slug, name: r.name, score: resumeScores[r.slug] ?? 0 }))
    .sort((a, b) => b.score - a.score);
  if (others[0] && winScore - others[0].score <= 3) {
    runnerUp = others[0];
  }

  // Gather JD technical skills (exclude company-domain labels like fintech_domain)
  const mustHaveSet = new Set(
    posting.requirements
      .filter((r) => r.strength === "must_have" && !isDomainSkill(r.skill))
      .map((r) => r.skill),
  );
  const jdCanonical = Array.from(
    new Set(
      canonicalStack([
        ...mustHaveSet,
        ...posting.jdSkills.filter((s) => !isDomainSkill(s)),
      ]).filter((s) => !isDomainSkill(s)),
    ),
  );

  const winOwned = Array.from(skillIndex.byResumeId.get(winningResume.id) ?? new Set<string>());
  const otherOwnedSet = new Set<string>(skillIndex.evidenceAndKb);
  for (const r of allResumes) {
    if (r.id === winningResume.id) continue;
    for (const s of skillIndex.byResumeId.get(r.id) ?? []) otherOwnedSet.add(s);
  }
  const otherOwned = Array.from(otherOwnedSet);

  const covered: string[] = [];
  const addable: string[] = [];
  const missing: string[] = [];
  const missingMust: string[] = [];

  for (const sk of jdCanonical) {
    const hasDirectly = winOwned.includes(sk);
    const hasTransfer = hasDirectly || winOwned.some((o) => transfer(o, sk) >= 0.75);
    if (hasTransfer) {
      covered.push(sk);
      continue;
    }
    const inOther = otherOwned.includes(sk) || otherOwned.some((o) => transfer(o, sk) >= 0.85);
    if (inOther) {
      addable.push(sk);
    } else {
      missing.push(sk);
      if (mustHaveSet.has(sk)) missingMust.push(sk);
    }
  }

  // Prioritize must-haves first in display lists
  const sortMustFirst = (arr: string[]) =>
    [...arr].sort((a, b) => (mustHaveSet.has(b) ? 1 : 0) - (mustHaveSet.has(a) ? 1 : 0)).map(skillText);

  const coveredNames = sortMustFirst(covered);
  const addableNames = sortMustFirst(addable);
  const missingNames = sortMustFirst(missing);
  const coveragePct = jdCanonical.length ? Math.round((100 * covered.length) / jdCanonical.length) : null;

  const hasAddableMust = addable.some((s) => mustHaveSet.has(s));
  const shouldTailor = addable.length > 0 && (hasAddableMust || addable.length >= 2 || (coveragePct != null && coveragePct < 80));
  const hasRealGap = missingMust.length > 0 || (jdCanonical.length >= 3 && (coveragePct ?? 100) < 55 && missing.length >= 2);

  let action: ResumeAdvice["action"];
  let summary: string;
  const closeBit = runnerUp ? ` (close: ${runnerUp.slug} ${runnerUp.score})` : "";

  if (shouldTailor) {
    action = "tailor";
    const pulls = addableNames.slice(0, 3).join(", ");
    const gapBit = missingMust.length ? ` · gap: ${missingMust.slice(0, 2).map(skillText).join(", ")}` : "";
    summary = `Tailor ${winningResume.slug} — pull in ${pulls}${gapBit}${closeBit}`;
  } else if (hasRealGap) {
    action = "gap";
    const gaps = (missingMust.length ? missingMust.map(skillText) : missingNames).slice(0, 3).join(", ");
    summary = `Best: ${winningResume.slug} · gap: ${gaps} not in your material${closeBit}`;
  } else {
    action = "use_as_is";
    const covBit = coveragePct != null ? ` (${coveragePct}% skill match)` : "";
    summary = `Apply with ${winningResume.slug} as-is${covBit}${closeBit}`;
  }

  return {
    action,
    resumeSlug: winningResume.slug,
    resumeName: winningResume.name,
    score: winScore,
    runnerUp,
    coveredSkills: coveredNames.slice(0, 12),
    addableSkills: addableNames.slice(0, 8),
    missingSkills: missingNames.slice(0, 8),
    coveragePct,
    summary,
  };
}

// ── 1-page / wording lint (inspired by Resume Workspace core.js) ──

export interface ResumeLintIssue {
  level: "warn" | "error";
  message: string;
  snippet?: string;
}

export interface ResumeLintResult {
  words: number;
  pageFit: "short" | "ok" | "long";
  longBullets: number;
  issues: ResumeLintIssue[];
  keywordCoverage: { pct: number; hit: string[]; miss: string[] } | null;
}

/** Deterministic 1-page fit, bullet-length, banned-pattern & JD-keyword lint. Pure. */
export function lintResume(
  text: string,
  opts: { jdSkills?: readonly string[]; maxWords?: number; maxBulletChars?: number; bannedPatterns?: readonly { pattern: string; why: string }[] } = {},
): ResumeLintResult {
  const clean = stripMarkdown(text);
  const words = clean.split(/\s+/).filter(Boolean).length;
  const maxWords = opts.maxWords ?? 720;
  const maxBulletChars = opts.maxBulletChars ?? 210;
  const pageFit: ResumeLintResult["pageFit"] = words < 380 ? "short" : words > maxWords ? "long" : "ok";
  const issues: ResumeLintIssue[] = [];

  if (pageFit === "long") {
    issues.push({ level: "warn", message: `${words} words (over ~${maxWords}) — likely spills onto page 2` });
  }

  let longBullets = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!isBulletLine(line)) continue;
    const body = stripMarkdown(bulletText(line));
    if (body.length > maxBulletChars) {
      longBullets++;
      if (longBullets <= 3) {
        issues.push({
          level: "warn",
          message: `Long bullet (${body.length} chars, over ${maxBulletChars}) — likely wraps to 3+ lines`,
          snippet: body.slice(0, 75) + "…",
        });
      }
    }
  }

  for (const rule of opts.bannedPatterns ?? []) {
    try {
      const re = new RegExp(rule.pattern, "i");
      const m = clean.match(re);
      if (m) issues.push({ level: "error", message: rule.why, snippet: m[0] });
    } catch {
      /* ignore malformed regex */
    }
  }

  let keywordCoverage: ResumeLintResult["keywordCoverage"] = null;
  const jdSkills = canonicalStack((opts.jdSkills ?? []).filter((s) => !isDomainSkill(s)));
  if (jdSkills.length) {
    const resumeSkills = new Set(canonicalStack([...skillsInText(clean)]));
    const hit: string[] = [];
    const miss: string[] = [];
    for (const sk of jdSkills) {
      if (resumeSkills.has(sk)) hit.push(skillText(sk));
      else miss.push(skillText(sk));
    }
    keywordCoverage = { pct: Math.round((100 * hit.length) / jdSkills.length), hit, miss };
  }

  return { words, pageFit, longBullets, issues, keywordCoverage };
}
