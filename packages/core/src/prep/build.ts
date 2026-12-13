import type { Evidence, Requirement, ResumeAdvice } from "../schema/entities.js";
import type { RoleArchetype } from "../schema/enums.js";
import type { InterviewOutlook, InterviewQuestion, InterviewRound, RoundType } from "../interview/schema.js";
import { BASIS_LABEL, ROUND_LABEL } from "../interview/describe.js";
import { priorProcess } from "../interview/prior.js";
import { TOPIC_BY_ID, isTopicId, topicsForRound, topicsForSkills, topicsInText, type TopicGroup } from "../interview/topics.js";
import type { KnowledgeChunk } from "../knowledge/index.js";
import { canonicalStack, skillText, transfer } from "../match/stack.js";
import { extractMetrics } from "../resume/evidence.js";
import { parseRoles } from "../resume/roles.js";
import { sectionLines, splitSections } from "../resume/sections.js";
import { skillsInText } from "../resume/skills.js";
import { bulletText, isBulletLine } from "../resume/text.js";
import { sha256Hex } from "../util/hash.js";
import { conceptFor } from "./library/index.js";
import { ROUND_PREP, LENS_LABEL, askQuestions, outlineFor } from "./rounds.js";
import { buildSchedule } from "./schedule.js";
import {
  prepItemId,
  type AskCard,
  type ConceptCard,
  type Flashcard,
  type InterviewerLens,
  type PrepBudget,
  type PrepCoverage,
  type PrepItem,
  type PrepPlan,
  type PrepRoundPlan,
  type PrepTier,
  type PrepTopic,
  type PrepTrack,
  type QuestionCard,
  type RedFlagCard,
  type StoryCard,
} from "./schema.js";
import { PREP_PLAN_VERSION } from "./version.js";

/**
 * The deterministic base prep plan (plan §5, M4). Pure: the same input gives the same plan,
 * byte for byte, so the stored plan's input hash says exactly when to rebuild.
 *
 * Grounding (invariant #3): personal content only ever QUOTES the candidate's own material —
 * an Evidence Bank entry, a knowledge-base chunk, a résumé line. Where there is none, the plan
 * leaves a labelled `suggested` slot with prompts, never a made-up story. Practice cards carry
 * outlines of how to work a question, never model answers. Nothing here touches a score.
 */

export interface PrepPlanInput {
  posting: {
    id: string | null;
    title: string;
    companyName: string | null;
    jdSkills: readonly string[];
    requirements: readonly Requirement[];
    roleArchetype?: RoleArchetype | null;
  };
  outlook: Pick<InterviewOutlook, "best" | "questions" | "scope">;
  /** the WINNING base résumé for this job (or the profile's single résumé); null = none on file */
  resume: { id: string | null; slug: string | null; name: string; text: string; skills: readonly string[] } | null;
  evidence: ReadonlyArray<Pick<Evidence, "id" | "project" | "headline" | "detail" | "metric" | "tags">>;
  /** the job-relevant knowledge-base chunks (`selectKnowledge`), not the whole base */
  knowledge: readonly KnowledgeChunk[];
  /** the profile's declared skills — the candidate's own claim, so material too */
  declaredSkills?: readonly string[];
  /** the résumé advice for this job: its `missingSkills` are gaps no material shows */
  advice?: Pick<ResumeAdvice, "missingSkills" | "addableSkills"> | null;
  budget: PrepBudget;
  track: PrepTrack;
  /** YYYY-MM-DD the plan is built on (dates in the schedule count from it) */
  today: string;
}

const AI_TITLE_RE = /\b(ai|llm|genai|gen[- ]ai|rag|nlp|ml|machine learning|deep learning|applied scientist|agents?)\b/i;

/**
 * Track focus from what we know about the job: AI roles → `ai`, startups → `startup`,
 * everything else → `trad`. The company type comes from `classifyCompanyType` (null = unknown).
 */
export function prepTrackFor(input: { companyType?: "startup" | "corporate" | null; archetype?: RoleArchetype | null; title?: string | null }): PrepTrack {
  if (input.archetype === "data_ml" || AI_TITLE_RE.test(input.title ?? "")) return "ai";
  if (input.companyType === "startup") return "startup";
  return "trad";
}

/** per-track multiplier on a topic group's JD weight */
const TRACK_BOOST: Record<PrepTrack, Partial<Record<TopicGroup, number>>> = {
  trad: { dsa: 1.15, lld: 1.1 },
  startup: { machine_coding: 1.15, behavioral: 1.1, hld: 1.05 },
  ai: { ai_ml: 1.25, hld: 1.05 },
};

const GAP_FACTOR: Record<PrepCoverage, number> = { missing: 1, thin: 0.75, unknown: 0.65, strong: 0.35 };

const COVERAGE_TEXT: Record<PrepCoverage, string> = {
  missing: "not in your material",
  thin: "in your material, not on this résumé",
  strong: "on your résumé: a refresher",
  unknown: "résumés don't show this: practise it",
};

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const shortHash = (s: string) => sha256Hex(s).slice(0, 10);
const excerpt = (s: string, max = 160) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
};
const lower = (s: string) => s.toLowerCase();

// ── the candidate's material, as skills ──

interface Material {
  resumeSkills: Set<string>;
  /** skills shown outside the résumé: declared, Evidence Bank, knowledge chunks */
  otherSkills: Set<string>;
  /** Evidence Bank + knowledge only (not declared) — "is there a story behind it?" */
  storySkills: Set<string>;
  missingNames: Set<string>;
}

function materialOf(input: PrepPlanInput): Material {
  const resumeSkills = new Set(canonicalStack([...(input.resume?.skills ?? []), ...skillsInText(input.resume?.text ?? "")]));
  const story: string[] = [];
  for (const e of input.evidence) story.push(...e.tags, ...skillsInText(`${e.project} ${e.headline} ${e.detail}`));
  for (const c of input.knowledge) story.push(...skillsInText(`${c.heading}\n${c.text}`));
  const storySkills = new Set(canonicalStack(story));
  const otherSkills = new Set(canonicalStack([...(input.declaredSkills ?? []), ...storySkills]));
  return { resumeSkills, otherSkills, storySkills, missingNames: new Set((input.advice?.missingSkills ?? []).map(lower)) };
}

function skillCoverage(sk: string, m: Material): Exclude<PrepCoverage, "unknown"> {
  if (m.missingNames.has(lower(skillText(sk))) || m.missingNames.has(lower(sk))) return "missing";
  if (m.resumeSkills.has(sk) || [...m.resumeSkills].some((o) => transfer(o, sk) >= 0.75)) return "strong";
  if (m.otherSkills.has(sk) || [...m.otherSkills].some((o) => transfer(o, sk) >= 0.85)) return "thin";
  return "missing";
}

// ── JD skills → topics ──

interface JdTopic {
  weight: number;
  skills: string[];
  coverage: Exclude<PrepCoverage, "unknown">;
  must: boolean;
}

const COVERAGE_ORDER: Record<PrepCoverage, number> = { missing: 3, thin: 2, unknown: 1, strong: 0 };

function jdTopics(input: PrepPlanInput, m: Material): { byTopic: Map<string, JdTopic>; must: string[]; jdSkills: string[] } {
  const must = canonicalStack(input.posting.requirements.filter((r) => r.strength === "must_have").map((r) => r.skill));
  const jdSkills = canonicalStack([...must, ...input.posting.jdSkills]);
  const byTopic = new Map<string, JdTopic>();
  for (const sk of jdSkills) {
    const isMust = must.includes(sk);
    const w = isMust ? 1 : 0.6;
    const cov = skillCoverage(sk, m);
    for (const t of topicsForSkills([sk])) {
      const prev = byTopic.get(t);
      if (!prev || w > prev.weight) {
        byTopic.set(t, { weight: w, skills: prev && prev.weight === w ? [...prev.skills, sk] : [sk], coverage: cov, must: isMust });
      } else if (w === prev.weight) {
        prev.skills.push(sk);
        // among equally weighted skills the weakest coverage decides (prep the gap)
        if (COVERAGE_ORDER[cov] > COVERAGE_ORDER[prev.coverage]) prev.coverage = cov;
      }
    }
  }
  return { byTopic, must, jdSkills };
}

// ── stories (behavioural themes) ──

const THEME_CUES: Record<string, RegExp> = {
  "behavioral.ownership": /\b(owned|owner|led|built|launched|shipped|end[- ]to[- ]end|from scratch|designed|drove|took over|delivered)\b/gi,
  "behavioral.conflict": /\b(disagree\w*|align\w*|negotiat\w*|stakeholders?|push(?:ed)? back|convinc\w*|persuad\w*|trade[- ]offs?|consensus)\b/gi,
  "behavioral.failure": /\b(incidents?|outages?|post[- ]?mortems?|rollbacks?|rolled back|regressions?|fail\w*|mistakes?|broke|root[- ]cause\w*|bugs?)\b/gi,
  "behavioral.leadership": /\b(mentor\w*|led|onboard\w*|hired|coach\w*|team of|managed|guided|reviews?|taught)\b/gi,
  "behavioral.ambiguity": /\b(priorit\w*|ambigu\w*|unclear|deadlines?|scop\w*|0[- ]to[- ]1|from scratch|pivot\w*|trade[- ]offs?|mvp|tight)\b/gi,
  "behavioral.motivation": /\b(about me|why i|motivation|positioning|career|what i want|looking for)\b/gi,
};

const THEME_PROMPT: Record<string, string> = {
  "behavioral.ownership": "a problem you took from start to finish",
  "behavioral.conflict": "a disagreement you helped resolve",
  "behavioral.failure": "something that went wrong and what you changed after",
  "behavioral.leadership": "a time you moved people or a decision forward",
  "behavioral.ambiguity": "a time the goal was unclear and you still shipped",
  "behavioral.motivation": "why this role, why now — in your own words",
};

function cueHits(theme: string, text: string): number {
  const re = THEME_CUES[theme];
  if (!re) return 0;
  return [...text.matchAll(new RegExp(re.source, re.flags))].length;
}

function storyFromEvidence(theme: string, e: PrepPlanInput["evidence"][number]): StoryCard {
  const themeLabel = TOPIC_BY_ID.get(theme)?.label ?? theme;
  return {
    id: `${theme}:ev:${e.id}`,
    theme,
    themeLabel,
    kind: "real",
    title: `${e.headline} (${e.project})`,
    evidenceId: e.id,
    knowledgeRef: null,
    star: {
      situation: e.project,
      task: e.headline,
      action: e.detail,
      result: e.metric ?? "No result recorded in your Evidence Bank: say what changed, or add it there first.",
    },
    verify: [
      "Say “I” only for your own part, and name who else was involved.",
      e.metric ? `Be ready to explain how “${e.metric}” was measured: the baseline, the method, the period.` : "If you know the outcome, add it to the entry; don't invent a number on the day.",
      "Check the dates and team size match your résumé.",
    ],
  };
}

function storyFromKnowledge(theme: string, c: KnowledgeChunk): StoryCard {
  const themeLabel = TOPIC_BY_ID.get(theme)?.label ?? theme;
  const ref = c.heading ? `${c.title} › ${c.heading}` : c.title;
  const metrics = extractMetrics(c.text);
  return {
    id: `${theme}:kb:${shortHash(`${c.docId}|${c.heading}|${c.text.slice(0, 200)}`)}`,
    theme,
    themeLabel,
    kind: "real",
    title: c.heading || c.title,
    evidenceId: null,
    knowledgeRef: ref,
    star: {
      situation: ref,
      task: "From your note: pick out what you were responsible for.",
      action: excerpt(c.text, 400),
      result: metrics.length ? metrics.slice(0, 3).join(", ") : "Your note doesn't state a result: say what changed, or add it to the note first.",
    },
    verify: [
      "This comes from your knowledge base: tell it from memory, not word for word.",
      "Say “I” only for your own part, and name who else was involved.",
      metrics.length ? `Be ready to explain how ${metrics.slice(0, 2).map((x) => `“${x}”`).join(" and ")} were measured.` : "Don't add a number your note doesn't have.",
    ],
  };
}

function suggestedStory(theme: string): StoryCard {
  const themeLabel = TOPIC_BY_ID.get(theme)?.label ?? theme;
  if (theme === "behavioral.motivation") {
    // not a STAR story: the "why this role" answer, built from prompts the candidate answers
    return {
      id: `${theme}:suggested`,
      theme,
      themeLabel,
      kind: "suggested",
      title: "Suggested (confirm): your “why this role” answer",
      evidenceId: null,
      knowledgeRef: null,
      star: {
        situation: "Your path in two sentences: where you've worked and what you're best at.",
        task: "Why this role: what about the work in the job description draws you?",
        action: "Why this company: one specific, true reason.",
        result: "What you want next, and how this role gets you there.",
      },
      verify: [
        "This is an empty slot: write it in your own words, from what's true for you.",
        "Keep it under 90 seconds out loud, and positive about your current employer.",
      ],
    };
  }
  return {
    id: `${theme}:suggested`,
    theme,
    themeLabel,
    kind: "suggested",
    title: `Suggested (confirm): a story about ${themeLabel.toLowerCase()}`,
    evidenceId: null,
    knowledgeRef: null,
    star: {
      situation: `Pick a real moment: ${THEME_PROMPT[theme] ?? themeLabel.toLowerCase()}.`,
      task: "What were you responsible for?",
      action: "What did you do: your steps, not the team's?",
      result: "What changed? Use a number only if you can explain it.",
    },
    verify: [
      "This is an empty slot, not a story: fill it from something that happened, or drop it.",
      "Once written, add it to your Evidence Bank so tailoring and future plans can use it.",
    ],
  };
}

function matchStories(themes: string[], input: PrepPlanInput): StoryCard[] {
  const used = new Set<string>();
  const usedChunks = new Set<string>();
  const out: StoryCard[] = [];
  for (const theme of themes) {
    let best: { e: PrepPlanInput["evidence"][number]; s: number } | null = null;
    for (const e of input.evidence) {
      if (used.has(e.id)) continue;
      const s = cueHits(theme, `${e.headline} ${e.detail}`) + (theme === "behavioral.ownership" && e.metric ? 0.5 : 0);
      if (s > 0 && (!best || s > best.s)) best = { e, s };
    }
    if (best) {
      used.add(best.e.id);
      out.push(storyFromEvidence(theme, best.e));
      continue;
    }
    let chunk: { c: KnowledgeChunk; key: string; s: number } | null = null;
    for (const c of input.knowledge) {
      const key = `${c.docId}|${c.heading}|${c.text.slice(0, 80)}`;
      if (usedChunks.has(key)) continue;
      const s = cueHits(theme, `${c.heading} ${c.text}`);
      if (s > 0 && (!chunk || s > chunk.s)) chunk = { c, key, s };
    }
    if (chunk) {
      usedChunks.add(chunk.key);
      out.push(storyFromKnowledge(theme, chunk.c));
      continue;
    }
    out.push(suggestedStory(theme));
  }
  return out;
}

// ── red flags (résumé claims likely to be probed) ──

const OWNERSHIP_RE = /\b(led|owned|architected|spearheaded|drove|headed|single[- ]handedly|built from scratch|designed and built)\b/i;

function claimLines(text: string): string[] {
  if (!text.trim()) return [];
  const sections = splitSections(text);
  const scoped = [...sectionLines(sections, "experience"), ...sectionLines(sections, "projects")];
  const lines = (scoped.length ? scoped : text.split(/\r?\n/)).map((l) => l.trim()).filter(Boolean);
  const bullets = lines.filter(isBulletLine).map(bulletText);
  return (bullets.length ? bullets : lines.filter((l) => l.length > 40)).map((l) => l.replace(/\s+/g, " ").trim());
}

/** "2023-04" / "2023" → months since year 0 (null for year-only: too coarse to judge a stint) */
const monthIndex = (d: string | null) => {
  const m = d ? /^(\d{4})-(\d{2})$/.exec(d) : null;
  return m ? Number(m[1]) * 12 + Number(m[2]) - 1 : null;
};

function redFlagsFor(input: PrepPlanInput, m: Material, jdSkills: string[], must: string[]): RedFlagCard[] {
  const text = input.resume?.text ?? "";
  if (!text.trim()) return [];
  const lines = claimLines(text);
  const jd = new Set(jdSkills);
  const relevance = (line: string) => [...skillsInText(line)].filter((s) => jd.has(s)).length;
  const backing = (line: string, metric: string | null) =>
    input.evidence.filter((e) => {
      if (metric && (e.metric?.includes(metric) || `${e.headline} ${e.detail}`.includes(metric))) return true;
      const words = new Set(lower(`${e.headline} ${e.detail}`).match(/[a-z]{4,}/g) ?? []);
      const shared = (lower(line).match(/[a-z]{4,}/g) ?? []).filter((w) => words.has(w));
      return new Set(shared).size >= 4;
    });

  const flags: RedFlagCard[] = [];
  const seen = new Set<string>();

  // numbers
  const metricLines = lines
    .map((line, i) => ({ line, i, metrics: extractMetrics(line), rel: relevance(line) }))
    .filter((x) => x.metrics.length)
    .sort((a, b) => b.rel - a.rel || a.i - b.i)
    .slice(0, 3);
  for (const { line, metrics } of metricLines) {
    const metric = metrics[0]!;
    const ev = backing(line, metric);
    seen.add(line);
    flags.push({
      id: `metric:${shortHash(line)}`,
      kind: "metric",
      claim: excerpt(line),
      probe: `How did you measure ${metric}? What was the baseline, and what was your part in it?`,
      risk: "A number you can't explain reads as inflated, and puts every other line in doubt.",
      defence: ev[0]
        ? `Your Evidence Bank entry “${ev[0].headline}” (${ev[0].project}) backs it: walk through the baseline, what you changed and how “${metric}” was measured.`
        : `Nothing in your Evidence Bank backs “${metric}”. Add an entry with how it was measured, or give the method and a range: don't round up.`,
      evidenceIds: ev.map((e) => e.id),
    });
  }

  // ownership words
  const ownLines = lines
    .map((line, i) => ({ line, i, verb: OWNERSHIP_RE.exec(line)?.[0] ?? null, rel: relevance(line) }))
    .filter((x) => x.verb && !seen.has(x.line))
    .sort((a, b) => b.rel - a.rel || a.i - b.i)
    .slice(0, 2);
  for (const { line, verb } of ownLines) {
    const ev = backing(line, null);
    flags.push({
      id: `ownership:${shortHash(line)}`,
      kind: "ownership",
      claim: excerpt(line),
      probe: `You wrote “${verb}”. What exactly was your part, who else worked on it, and what did you decide?`,
      risk: "Ownership words invite “what did YOU do?”; a vague answer reads as over-claiming.",
      defence: ev[0]
        ? `Use “${ev[0].headline}” from your Evidence Bank: name the decisions that were yours and the parts others did.`
        : `Be specific about your share. If “${verb}” overstates it, soften the line before you send the résumé.`,
      evidenceIds: ev.map((e) => e.id),
    });
  }

  // short tenures (month-precise, finished, not internships)
  const roles = parseRoles(sectionLines(splitSections(text), "experience"));
  let tenures = 0;
  for (const r of roles) {
    if (tenures >= 2) break;
    if (r.current || /\bintern(ship)?\b|\btrainee\b|\bapprentice\b/i.test(r.title)) continue;
    const [s, e] = [monthIndex(r.start), monthIndex(r.end)];
    if (s == null || e == null || e < s) continue;
    const months = e - s + 1;
    if (months >= 12) continue;
    const where = r.company || r.title || "one role";
    const ev = input.evidence.filter((x) => r.company && lower(x.project).includes(lower(r.company)));
    flags.push({
      id: `tenure:${shortHash(`${r.company}|${r.title}|${r.start}|${r.end}`)}`,
      kind: "tenure",
      claim: excerpt(`${r.title}${r.company ? `, ${r.company}` : ""} (${r.start} – ${r.end})`),
      probe: `You were at ${where} for about ${months} month${months === 1 ? "" : "s"}. Why did you move on?`,
      risk: "Short stints raise “will they stay?”; a long or defensive answer makes it worse.",
      defence: "One honest sentence on why you left, then what you shipped there; keep it forward-looking.",
      evidenceIds: ev.map((x) => x.id),
    });
    tenures++;
  }

  // skills listed but thin: on the résumé, wanted by the JD, in no bullet and no story
  const bulletSkills = new Set(lines.flatMap((l) => [...skillsInText(l)]));
  const thin = jdSkills
    .filter((sk) => m.resumeSkills.has(sk) && !bulletSkills.has(sk) && !m.storySkills.has(sk))
    .sort((a, b) => Number(must.includes(b)) - Number(must.includes(a)))
    .slice(0, 3);
  for (const sk of thin) {
    const name = skillText(sk);
    flags.push({
      id: `thin_skill:${sk}`,
      kind: "thin_skill",
      claim: `${name} (listed in your skills)`,
      probe: `Tell me about a time you used ${name} in production. What went wrong with it?`,
      risk: "A skill listed with no story behind it is easy to probe and costly to bluff.",
      defence: `Find one concrete use of ${name} in your own work and add it to your Evidence Bank, or describe it honestly as exposure rather than expertise.`,
      evidenceIds: [],
    });
  }
  return flags;
}

// ── practice ──

const FORMAT_OF_ROUND: Partial<Record<RoundType, string>> = {
  online_assessment: "coding",
  dsa: "coding",
  machine_coding: "coding",
  lld: "design",
  system_design: "design",
  ai_system_design: "design",
  take_home: "coding",
  pair_programming: "coding",
  ai_assisted_coding: "coding",
};

function patternOf(topics: readonly string[]): string | null {
  const t = topics.find((x) => isTopicId(x) && !x.startsWith("behavioral."));
  return t ? (TOPIC_BY_ID.get(t)?.label ?? null) : null;
}

function bankCard(q: InterviewQuestion): QuestionCard {
  return {
    id: `bank:${q.id}`,
    origin: "bank",
    text: q.text,
    roundType: q.roundType,
    topics: q.topics,
    level: q.level,
    format: q.format,
    basis: q.basis,
    seenCount: q.seenCount,
    sourceUrl: q.sources.find((s) => s.url)?.url ?? null,
    outline: outlineFor(q.format, q.roundType, patternOf(q.topics)),
    givenApproach: q.approach,
  };
}

function genericCard(type: RoundType, topicId: string): QuestionCard {
  const c = conceptFor(topicId);
  const format = FORMAT_OF_ROUND[type] ?? (topicId.startsWith("databases.sql") ? "sql" : "verbal");
  return {
    id: `gen:${topicId}`,
    origin: "generic",
    text: c.practice,
    roundType: type,
    topics: [topicId],
    level: null,
    format,
    basis: null,
    seenCount: 0,
    sourceUrl: null,
    outline: outlineFor(format, type, TOPIC_BY_ID.get(topicId)?.label ?? null),
    givenApproach: null,
  };
}

const MINUTES: Record<string, [number, number]> = {
  coding: [35, 8],
  design: [45, 10],
  sql: [20, 6],
  mcq: [15, 5],
  take_home: [45, 10],
  debugging: [30, 8],
};

// ── the plan ──

const TOPICS_PER_ROUND = 8;
const PRACTICE_PER_ROUND = 5;
const BANK_PER_ROUND = 4;
/** a technical round gets at least this many practice items (bank first, generic drills fill up) */
const GENERIC_FLOOR = 3;

function tierOf(score: number, libTier: PrepTier, mustMissing: boolean): PrepTier {
  if (mustMissing || score >= 0.4 || (libTier === 1 && score >= 0.2)) return 1;
  if (score >= 0.15) return 2;
  return 3;
}

export function buildPrepPlan(input: PrepPlanInput): PrepPlan {
  const archetype = input.posting.roleArchetype ?? input.outlook.scope.archetype ?? null;
  const material = materialOf(input);
  const { byTopic, must, jdSkills } = jdTopics(input, material);
  const best = input.outlook.best;
  const notes: string[] = [];

  let rounds: InterviewRound[] = best.rounds;
  if (!rounds.length) {
    rounds = priorProcess(input.outlook.scope).rounds;
    notes.push("The source doesn't say what each round is, so the plan uses the typical rounds for this kind of company.");
  }

  // 1. candidate topics per round (relevance), before coverage. Topics of past questions for
  // this round type count as known for it, like topics the source names.
  const bankByType = new Map(input.outlook.questions.map((g) => [g.roundType, g.items]));
  const candidates = rounds.map((r) => {
    const info = ROUND_PREP[r.type];
    const rel = new Map<string, number>();
    const bump = (t: string, v: number) => {
      if (isTopicId(t) && v > (rel.get(t) ?? 0)) rel.set(t, v);
    };
    for (const t of topicsForRound(r.type, archetype)) bump(t, 0.8);
    for (const t of r.topics) bump(t, 1);
    for (const q of (bankByType.get(r.type) ?? []).slice(0, BANK_PER_ROUND)) for (const t of q.topics) bump(t, 1);
    for (const t of byTopic.keys()) if (info.groups.includes(TOPIC_BY_ID.get(t)!.group)) bump(t, 0.6);
    return rel;
  });

  // 2. stories for the behavioural themes of story rounds, in first-seen order
  const themes: string[] = [];
  rounds.forEach((r, i) => {
    if (!ROUND_PREP[r.type].stories) return;
    for (const t of [...candidates[i]!.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t)) {
      if (t.startsWith("behavioral.") && !themes.includes(t)) themes.push(t);
    }
  });
  const stories = matchStories(themes, input);
  const storyByTheme = new Map(stories.map((s) => [s.theme, s]));

  // 3. rank topics per round
  const roundTopics: PrepTopic[][] = candidates.map((rel) => {
    const out: PrepTopic[] = [];
    for (const [id, relevance] of rel) {
      const topic = TOPIC_BY_ID.get(id)!;
      const jd = byTopic.get(id);
      const behavioural = topic.group === "behavioral";
      let coverage: PrepCoverage;
      if (jd) coverage = jd.coverage;
      else if (behavioural) coverage = storyByTheme.get(id)?.kind === "real" ? "strong" : "missing";
      else coverage = "unknown";
      const base = jd ? jd.weight : behavioural ? 0.6 : 0.45;
      const jdWeight = Math.min(1, base * (TRACK_BOOST[input.track][topic.group] ?? 1));
      const score = jdWeight * relevance * GAP_FACTOR[coverage];
      const lib = conceptFor(id);
      const why = jd
        ? `${jd.must ? "must-have" : "in the job description"} (${jd.skills.map(skillText).join(", ")})`
        : relevance >= 1
          ? "known for this round"
          : relevance >= 0.8
            ? "typical for this round"
            : "related to this round";
      const coverText = behavioural ? (coverage === "strong" ? "a story from your material" : "no story in your material yet") : COVERAGE_TEXT[coverage];
      out.push({
        id,
        label: topic.label,
        jdWeight: r3(jdWeight),
        relevance: r3(relevance),
        coverage,
        score: r3(score),
        tier: tierOf(score, lib.tier, !!jd?.must && coverage === "missing"),
        reason: `${why} · ${coverText}`,
        skills: jd?.skills ?? [],
      });
    }
    return out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, TOPICS_PER_ROUND);
  });

  // 4. round weights: importance × how much there is to prep (mean of the top topic scores)
  const raw = rounds.map((r, i) => {
    const top = roundTopics[i]!.slice(0, 3);
    const need = top.length ? top.reduce((s, t) => s + t.score, 0) / top.length : 0.2;
    return ROUND_PREP[r.type].weight * Math.max(0.1, need);
  });
  const sum = raw.reduce((s, x) => s + x, 0) || 1;
  const weights = raw.map((x) => r3(x / sum));

  // 5. red flags, asks
  const redFlags = redFlagsFor(input, material, jdSkills, must);
  const lenses: InterviewerLens[] = [];
  for (const r of rounds) if (!lenses.includes(ROUND_PREP[r.type].lens)) lenses.push(ROUND_PREP[r.type].lens);
  const asks: AskCard[] = lenses.map((lens) => ({ id: lens, lens, lensLabel: LENS_LABEL[lens], questions: askQuestions(lens, input.track) }));

  // 6. rounds with practice (one generic drill per topic, shared by every round that uses it)
  const generic = new Map<string, QuestionCard>();
  const genericFor = (type: RoundType, topicId: string) => {
    const hit = generic.get(topicId) ?? genericCard(type, topicId);
    generic.set(topicId, hit);
    return hit;
  };
  const planRounds: PrepRoundPlan[] = rounds.map((r, i) => {
    const info = ROUND_PREP[r.type];
    const topics = roundTopics[i]!;
    const practice: QuestionCard[] = [];
    if (r.type !== "hr_offer" && r.type !== "reference_check") {
      for (const q of (bankByType.get(r.type) ?? []).slice(0, BANK_PER_ROUND)) practice.push(bankCard(q));
      // story rounds practise through their stories; others get generic drills for the top topics
      if (!info.stories) {
        const target = Math.min(PRACTICE_PER_ROUND, Math.max(GENERIC_FLOOR, practice.length));
        const covered = new Set(practice.flatMap((p) => p.topics));
        for (const t of topics) {
          if (practice.length >= target) break;
          if (!t.id.startsWith("behavioral.") && !covered.has(t.id)) practice.push(genericFor(r.type, t.id));
        }
      }
    }
    const roundThemes = new Set(topics.filter((t) => t.id.startsWith("behavioral.")).map((t) => t.id));
    return {
      index: i,
      type: r.type,
      name: ROUND_LABEL[r.type],
      sourceLabel: r.label,
      durationMin: r.durationMin,
      weight: weights[i]!,
      tests: info.tests,
      lens: info.lens,
      lensNote: info.lensNote,
      topics,
      practice,
      storyIds: info.stories ? stories.filter((s) => roundThemes.has(s.theme)).map((s) => s.id) : [],
      redFlagIds: info.probesResume ? redFlags.map((f) => f.id) : [],
      askId: info.lens,
    };
  });

  // 7. concept cards: every ranked topic once, strongest need first
  const topicBest = new Map<string, PrepTopic>();
  for (const ts of roundTopics) for (const t of ts) {
    const prev = topicBest.get(t.id);
    if (!prev || t.score > prev.score) topicBest.set(t.id, { ...t, tier: prev && prev.tier < t.tier ? prev.tier : t.tier });
    else if (t.tier < prev.tier) prev.tier = t.tier;
  }
  const concepts: ConceptCard[] = [...topicBest.values()]
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .map((t) => {
      const c = conceptFor(t.id);
      return { id: t.id, topicId: t.id, label: t.label, tier: t.tier, oneLiner: c.oneLiner, keywords: [...c.keywords], pitfalls: [...c.pitfalls], practice: c.practice, coverage: t.coverage };
    });

  // 8. flashcards: concept one-liners + pitfalls, then red-flag drills
  const flashcards: Flashcard[] = [];
  for (const c of concepts.filter((x) => x.tier <= 2 && !x.topicId.startsWith("behavioral.")).slice(0, 15)) {
    flashcards.push({ id: `${c.topicId}:what`, front: `${c.label}: what is it, in one line?`, back: c.oneLiner, topicId: c.topicId });
    if (c.pitfalls[0]) flashcards.push({ id: `${c.topicId}:pitfall`, front: `${c.label}: a classic mistake?`, back: c.pitfalls[0], topicId: c.topicId });
  }
  for (const f of redFlags) flashcards.push({ id: `rf:${f.id}`, front: f.probe, back: f.defence, topicId: null });

  // 9. checklist items
  const items = buildItems(planRounds, concepts, stories, redFlags, asks, flashcards, topicBest);

  // 10. schedule
  const schedule = buildSchedule(items, planRounds, input.budget, input.today);

  // honesty notes
  if (best.basis === "guess") {
    notes.push(`The rounds are the typical loop for this kind of company, a guess rather than data about ${input.posting.companyName ?? "this company"}. Research the real process to sharpen the plan.`);
  }
  if (!input.resume?.text.trim()) notes.push("No résumé text to judge from: topic coverage and red flags are limited.");
  const missingMust = must.filter((sk) => skillCoverage(sk, material) === "missing");
  if (missingMust.length) notes.push(`Must-haves not in your material: ${missingMust.map(skillText).join(", ")}. Prep them, and be honest that they're new to you.`);
  const suggested = stories.filter((s) => s.kind === "suggested").length;
  if (suggested) notes.push(`${suggested} ${suggested === 1 ? "story is a suggested slot" : "stories are suggested slots"}: confirm or replace with something that happened. They're never presented as real.`);
  if (!input.outlook.questions.some((g) => g.items.length)) notes.push("No past questions for this company yet: practice items are generic drills per topic.");
  notes.push("Outlines only: practice cards say how to work a question, not what the answer is.");

  return {
    version: PREP_PLAN_VERSION,
    postingId: input.posting.id,
    title: input.posting.title,
    companyName: input.posting.companyName,
    builtFor: input.today,
    budget: input.budget,
    track: input.track,
    baseResume: input.resume ? { id: input.resume.id, slug: input.resume.slug, name: input.resume.name } : null,
    process: { basis: best.basis, basisLabel: BASIS_LABEL[best.basis], totalRounds: best.totalRounds || rounds.length, confidence: best.confidence },
    rounds: planRounds,
    concepts,
    stories,
    redFlags,
    asks,
    flashcards,
    items,
    schedule,
    notes,
  };
}

function buildItems(
  rounds: PrepRoundPlan[],
  concepts: ConceptCard[],
  stories: StoryCard[],
  redFlags: RedFlagCard[],
  asks: AskCard[],
  flashcards: Flashcard[],
  topicBest: Map<string, PrepTopic>,
): PrepItem[] {
  const items = new Map<string, PrepItem>();
  const add = (it: Omit<PrepItem, "id">) => {
    const id = prepItemId(it.kind, it.ref);
    const prev = items.get(id);
    if (!prev) {
      items.set(id, { id, ...it });
      return;
    }
    prev.rounds = [...new Set([...prev.rounds, ...it.rounds])].sort((a, b) => a - b);
    prev.priority = Math.max(prev.priority, it.priority);
    prev.tier = Math.min(prev.tier, it.tier) as PrepTier;
  };
  const roundWeight = (i: number) => rounds[i]!.weight;

  // concepts: once each, serving every round that ranks the topic
  const conceptMinutes: Record<PrepCoverage, [number, number]> = { missing: [30, 8], thin: [20, 5], unknown: [25, 5], strong: [10, 3] };
  for (const c of concepts) {
    if (c.topicId.startsWith("behavioral.")) continue; // behavioural themes are worked as stories
    const inRounds = rounds.filter((r) => r.topics.some((t) => t.id === c.topicId)).map((r) => r.index);
    const pr = Math.max(...inRounds.map((i) => (rounds[i]!.topics.find((t) => t.id === c.topicId)?.score ?? 0) * (0.5 + roundWeight(i))));
    const [minutes, skimMinutes] = conceptMinutes[c.coverage];
    add({ kind: "concept", ref: c.id, title: `${c.label}: ${c.coverage === "strong" ? "refresh" : "learn"}`, tier: c.tier, minutes, skimMinutes, rounds: inRounds, priority: r3(pr) });
  }

  // practice questions
  for (const r of rounds) {
    for (const q of r.practice) {
      const ts = q.topics.map((t) => topicBest.get(t)).filter((t): t is PrepTopic => !!t);
      const topScore = ts.length ? Math.max(...ts.map((t) => t.score)) : 0.3;
      const tier = (ts.length ? Math.min(...ts.map((t) => t.tier)) : 2) as PrepTier;
      const [minutes, skimMinutes] = MINUTES[q.format] ?? [10, 4];
      // a real past question for this company beats a generic drill on the same topic
      const bank = q.origin === "bank";
      const pr = (bank ? 1.4 + Math.min(0.4, 0.1 * q.seenCount) : 0.9) * topScore * (0.5 + r.weight);
      const qTier: PrepTier = bank ? (q.seenCount >= 2 ? 1 : (Math.min(tier, 2) as PrepTier)) : tier;
      add({ kind: "question", ref: q.id, title: `Practise: ${excerpt(q.text, 90)}`, tier: qTier, minutes, skimMinutes, rounds: [r.index], priority: r3(pr) });
    }
  }

  // stories: suggested slots take longer (and matter more: there's nothing yet)
  for (const s of stories) {
    const inRounds = rounds.filter((r) => r.storyIds.includes(s.id)).map((r) => r.index);
    const t = topicBest.get(s.theme);
    const pr = (t?.score ?? 0.3) * Math.max(0.5, ...inRounds.map((i) => 0.5 + roundWeight(i)));
    add({
      kind: "story",
      ref: s.id,
      title:
        s.kind === "real"
          ? `Rehearse your ${s.themeLabel.toLowerCase()} story: ${excerpt(s.title, 70)}`
          : s.theme === "behavioral.motivation"
            ? "Write your “why this role” answer (suggested slot)"
            : `Find a story about ${s.themeLabel.toLowerCase()} (suggested slot)`,
      tier: t?.tier ?? 2,
      minutes: s.kind === "real" ? 15 : 25,
      skimMinutes: s.kind === "real" ? 4 : 6,
      rounds: inRounds,
      priority: r3(pr),
    });
  }

  // red flags: cheap and high-stakes
  for (const f of redFlags) {
    const inRounds = rounds.filter((r) => r.redFlagIds.includes(f.id)).map((r) => r.index);
    const pr = 0.3 * Math.max(0.5, ...inRounds.map((i) => 0.5 + roundWeight(i)));
    add({ kind: "red_flag", ref: f.id, title: `Defend: ${excerpt(f.claim, 80)}`, tier: f.kind === "metric" || f.kind === "ownership" ? 1 : 2, minutes: 10, skimMinutes: 3, rounds: inRounds, priority: r3(pr) });
  }

  for (const a of asks) {
    const inRounds = rounds.filter((r) => r.askId === a.id).map((r) => r.index);
    add({ kind: "ask", ref: a.id, title: `Pick your questions for the ${a.lensLabel.toLowerCase()}`, tier: 2, minutes: 5, skimMinutes: 2, rounds: inRounds, priority: 0.12 });
  }

  if (flashcards.length) {
    add({ kind: "flashcards", ref: "all", title: `Review ${flashcards.length} flashcards`, tier: 2, minutes: 20, skimMinutes: 5, rounds: [], priority: 0.15 });
  }

  return [...items.values()].sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
}
