import { jdHtmlToText } from "../normalize/jd.js";
import type { InterviewProcess, InterviewReport, InterviewRound, QuestionFormat, RoundType } from "./schema.js";
import { capQuestionText } from "./questions.js";
import { topicsInText } from "./topics.js";
import { INTERVIEW_PARSE_VERSION } from "./version.js";

/**
 * Deterministic interview-process parsing (plan §2, M1). Two inputs:
 *
 * - a JOB DESCRIPTION that states its own process ("Our interview process: Recruiter screen →
 *   Hiring manager → Design & Architecture → …", or a numbered "What to expect" list) →
 *   `parseInterviewProcess`, basis `stated`. Run it on the RAW JD: `jdForPrompt` drops
 *   "application process" sections (normalize/jd.ts DROP_RE) because they don't help
 *   tailoring — they are exactly what this reads.
 * - a pasted INTERVIEW EXPERIENCE ("Round 1 - Coding Test … Round 2: LLD …") →
 *   `extractInterviewReportFromText`, the heuristic half of "paste your notes" (an LLM pass
 *   may refine it in the service; this is what works offline).
 *
 * Both are conservative: nothing credible (fewer than two recognisable steps) → null, never a
 * made-up process. A guess is the prior's job, and it says so.
 */

// INTERVIEW_PARSE_VERSION (version.ts) — bump it when this file changes what it returns.

// ── round classification ──

/**
 * Ordered: the first match wins, so specific phrasings sit above the generic ones ("AI system
 * design" before "system design", "machine coding" before "coding", "hiring manager screen"
 * before "screen", "take-home assessment" before "assessment").
 */
const ROUND_RULES: ReadonlyArray<readonly [RegExp, RoundType]> = [
  [/\bbar[- ]?raiser\b/i, "bar_raiser"],
  [/\b(reference|background) checks?\b|\breferences\b/i, "reference_check"],
  [/\b(ai|ml|llm|gen ?ai)[- ](system|systems|architecture|product)?[- ]?design\b|\bml system design\b|\bai architecture\b/i, "ai_system_design"],
  [/\bvibe[- ]?cod\w*|\bai[- ](assisted|enabled|augmented|native|pair(ed)?)\b[^.\n]{0,40}\b(cod\w*|programming|round|interview)\b|\b(coding|build\w*|programming) with (ai|llms?|copilot|cursor|ai tools)\b|\bai[- ]assisted\b/i, "ai_assisted_coding"],
  [/\bmachine[- ]coding\b/i, "machine_coding"],
  [/\btake[- ]?home\b|\bhome (assignment|task|exercise)\b|\bassignment\b/i, "take_home"],
  [/\b(online|coding|technical|aptitude|programming|hacker ?rank|codility|hacker ?earth|code ?signal|mettl|imocha|test ?gorilla) (assessment|test|challenge|quiz|exam)\b|\b(hacker ?rank|codility|hacker ?earth|code ?signal|mettl|imocha|test ?gorilla)\b|\boa\b|\baptitude\b|\bonline (coding )?(round|exam|test)\b/i, "online_assessment"],
  [/\bpair(ed)?[- ]?(programming|coding|session)\b|\bpairing\b/i, "pair_programming"],
  [/\blow[- ]level design\b|\blld\b|\bobject[- ]oriented design\b|\bood\b|\bclass design\b/i, "lld"],
  [/\bhigh[- ]level design\b|\bhld\b|\bsystems? design\b|\barchitecture\b|\bdesign (interview|round|discussion|session)\b|\btechnical design\b/i, "system_design"],
  [/\b(r[eé]sum[eé]|cv) (walk-?through|discussion|review|deep[- ]dive|round)\b|\bwalk(ing)? (us |me )?through your (r[eé]sum[eé]|cv|background)\b/i, "resume_walkthrough"],
  [/\b(project|past (work|projects?)|previous (work|projects?)|experience) (deep[- ]dive|discussion|walk-?through|review|round)\b|\bdeep[- ]dive (into|on) (your|a past|past|previous) (projects?|work)\b/i, "project_deep_dive"],
  [/\bhiring[- ]manager\b|\bhm (round|interview|screen|chat|call|discussion)\b|\b(engineering|eng|team) manager\b|\bmanagerial\b|\bmanager (round|interview|discussion|chat)\b|\bdirector (round|interview)\b/i, "hiring_manager"],
  [/\bco-?founders?\b|\bfounders?\b|\bcto\b|\bceo\b|\bvp,? (of )?engineering\b/i, "founder_cto"],
  [/\btechnical (phone )?(screen|screening|interview|round)\b/i, "dsa"],
  [/\brecruiter\b|\btalent (acquisition|partner)\b|\b(intro(ductory)?|initial|phone|screening|first) (call|chat|conversation)\b|\bscreening\b|\bscreen\b/i, "recruiter_screen"],
  [/\b(hr|human resources|people (team|ops|partner))\b|\boffer\b|\bcompensation (discussion|chat|conversation)\b|\bsalary (discussion|negotiation)\b|\bfitment\b/i, "hr_offer"],
  [/\bpresentation\b|\bpresent (to|your)\b|\bdemo\b|\bshowcase\b/i, "presentation"],
  [/\bbehaviou?ral\b|\bculture\b|\bvalues\b|\bleadership principles\b|\bteam fit\b|\bsoft skills\b|\bstar (format|method)\b/i, "behavioral"],
  [/\bdeep[- ]dive\b|\bdomain\b|\bcase (study|interview)\b|\btechnical discussion\b|\b(cs )?fundamentals\b|\btroubleshooting\b|\bdebugging (round|interview|exercise)\b/i, "domain_deep_dive"],
  [/\bdsa\b|\bdata structures?\b|\balgorithms?\b|\bproblem[- ]solving\b|\bcoding\b|\bprogramming\b|\blive[- ]cod\w*|\bleetcode\b|\btechnical (interview|round)\b/i, "dsa"],
  // bare words last: "culture assessment" is behavioural, a lone "assessment" / "test" is an OA
  [/\bassessment\b|\btest\b|\bquiz\b/i, "online_assessment"],
];

/** Map a round label ("Round 2 - Machine Coding", "Hiring Manager Screen") to a RoundType; `other` when unsure. */
export function classifyRound(label: string): RoundType {
  const t = (label ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "other";
  for (const [re, type] of ROUND_RULES) if (re.test(t)) return type;
  return "other";
}

// ── small extractors shared by both parsers ──

/** "45 min", "45-60 minutes", "1 hour", "1.5 hrs", "an hour", "1 hour 30 minutes" → minutes (upper bound of a range). */
export function parseDurationMin(text: string): number | null {
  const t = (text ?? "").toLowerCase();
  const ok = (n: number) => (Number.isFinite(n) && n >= 5 && n <= 600 ? Math.round(n) : null);
  const both = /(\d{1,2}(?:\.\d+)?)\s*(?:hours?|hrs?|h)\s*(?:and\s*)?(\d{1,2})\s*(?:minutes?|mins?|m)\b/.exec(t);
  if (both) return ok(Number(both[1]) * 60 + Number(both[2]));
  const hours = /(\d{1,2}(?:\.\d+)?)\s*(?:(?:-|–|to)\s*(\d{1,2}(?:\.\d+)?)\s*)?[- ]?(?:hours?|hrs?|h)\b/.exec(t);
  const mins = /(\d{1,3})\s*(?:(?:-|–|to)\s*(\d{1,3})\s*)?[- ]?(?:minutes?|mins?)\b/.exec(t);
  // whichever appears first in the text describes this step
  if (mins && (!hours || mins.index <= hours.index)) return ok(Number(mins[2] ?? mins[1]));
  if (hours) return ok(Number(hours[2] ?? hours[1]) * 60);
  if (/\bhalf an? hour\b/.test(t)) return 30;
  if (/\b(an|one) hour\b/.test(t)) return 60;
  if (/\b(two|2) hours\b/.test(t)) return 120;
  return null;
}

const PLATFORMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bhacker ?rank\b/i, "HackerRank"],
  [/\bcodility\b/i, "Codility"],
  [/\bhacker ?earth\b/i, "HackerEarth"],
  [/\bcode ?signal\b/i, "CodeSignal"],
  [/\bcoderpad\b/i, "CoderPad"],
  [/\bkarat\b/i, "Karat"],
  [/\bmettl\b/i, "Mercer Mettl"],
  [/\bimocha\b/i, "iMocha"],
  [/\btest ?gorilla\b/i, "TestGorilla"],
  [/\bleetcode\b/i, "LeetCode"],
  [/\bcodechef\b/i, "CodeChef"],
  [/\bamcat\b/i, "AMCAT"],
];

export function detectPlatform(text: string): string | null {
  for (const [re, name] of PLATFORMS) if (re.test(text)) return name;
  return null;
}

function detectFormat(text: string, type: RoundType): InterviewRound["format"] {
  if (/\b(on-?site|in[- ]person|in[- ]office|at our office|face[- ]to[- ]face|f2f)\b/i.test(text)) return "onsite";
  if (/\b(video|zoom|google meet|teams call|virtual(ly)?|remote(ly)?)\b/i.test(text)) return "video";
  if (/\bphone\b/i.test(text)) return "phone";
  if (type === "take_home") return "async";
  if (type === "online_assessment" || /\bonline\b/i.test(text)) return "online";
  return null;
}

function questionCountOf(text: string): number | null {
  const m = /\b(\d{1,2})\s+(?:\w+\s+){0,2}(?:questions|problems)\b/i.exec(text);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n >= 1 && n <= 100 ? n : null;
}

/** words that make an unclassified step still read as an interview step */
const INTERVIEWISH_RE = /\b(interviews?|rounds?|calls?|chat|conversation|test|exercise|assessment|on-?site|loop|stage|meeting|session|discussion|panel|screen(ing)?)\b/i;

/** cap a string at `max` chars on a word boundary (labels / quotes are display text). */
function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

function roundFrom(text: string, opts: { quote: boolean; labelPrefix?: string }): InterviewRound | null {
  const full = text.replace(/\s+/g, " ").trim();
  if (full.length < 2) return null;
  // the head is the step's name ("Recruiter call (30 min): a chat about …" → "Recruiter call (30 min)")
  const head = full.split(/\s*[:–—]\s+|\s+-\s+|\.\s+/)[0] ?? full;
  let type = classifyRound(head);
  if (type === "other") type = classifyRound(full.slice(0, 240));
  if (type === "other" && !INTERVIEWISH_RE.test(full)) return null;
  const label = clip(opts.labelPrefix ? `${opts.labelPrefix}: ${head}` : head, 120);
  return {
    type,
    label: label || null,
    format: detectFormat(full, type),
    durationMin: parseDurationMin(full),
    difficulty: difficultyOf(full),
    topics: topicsInText(full),
    platform: type === "online_assessment" || type === "take_home" ? detectPlatform(full) : null,
    questionCount: type === "online_assessment" ? questionCountOf(full) : null,
    quote: opts.quote ? clip(full, 300) : null,
    notes: null,
  };
}

/** "Onsite (Coding, System Design, Behavioral)" → one round per listed interview. */
function expandCompound(text: string, quote: boolean): InterviewRound[] | null {
  const m = /^(.{0,60}?\b(?:on-?site|virtual on-?site|final (?:round|loop|interviews?)|interview loop|loop|super ?day|panel)\b[^:(]{0,40})\s*[:(]\s*([^)]+)\)?/i.exec(text.trim());
  if (!m) return null;
  const items = (m[2] ?? "").split(/\s*(?:,|;|\/|\band\b|&|\+)\s*/i).map((s) => s.trim()).filter((s) => s.length > 1);
  const rounds = items.map((s) => roundFrom(s, { quote: false, labelPrefix: clip(m[1] ?? "", 40) })).filter((r): r is InterviewRound => !!r && r.type !== "other");
  if (rounds.length < 2) return null;
  const fmt = detectFormat(m[1] ?? "", "other");
  return rounds.map((r) => ({ ...r, format: r.format ?? fmt, quote: quote ? clip(text, 300) : null }));
}

function stepRounds(steps: string[], quote: boolean): InterviewRound[] {
  const out: InterviewRound[] = [];
  for (const s of steps) {
    const compound = expandCompound(s, quote);
    if (compound) {
      out.push(...compound);
      continue;
    }
    const r = roundFrom(s, { quote });
    if (r) out.push(r);
  }
  return out.slice(0, 12);
}

const ARROW_SPLIT = /\s*(?:→|->|⟶|➔|➜|➝|=>|»|›|\s>\s)\s*/;
const STEP_LINE_RE = /^\s*(?:[-•*●▪◦·–]\s+|\(?\d{1,2}[.):\]]\s*|(?:step|stage|round|phase)\s*\d{1,2}\s*[:.)\-–—]?\s*|[a-h][.)]\s+)(.+)$/i;
/** one sentence → its steps ("a recruiter call, a technical interview and a founder chat") */
const PROSE_SPLIT = /\s*(?:,\s*(?:and\s+)?(?:then\s+)?|;\s*|\s+(?:followed by|and then|then|and finally|after which)\s+|\s+and\s+(?=(?:a|an|the|one|two)\s))/i;

/**
 * The steps a block of lines lists, read three ways — an arrow chain, step lines (numbered /
 * bulleted / "Round N"), prose clauses ("a recruiter call, a technical interview and …") — and
 * the reading that recognises the most rounds wins (a prose lead-in followed by unrelated
 * bullets must not lose to the bullets).
 */
function roundsIn(lines: string[], quote: boolean): InterviewRound[] {
  const readings: string[][] = [];
  for (const l of lines) {
    const parts = l.split(ARROW_SPLIT).map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      // "Our process: Recruiter screen → …" — the lead-in before the first step isn't a step
      readings.push([parts[0]!.replace(/^.*?:\s+/, ""), ...parts.slice(1)]);
      break;
    }
  }
  const steps: string[] = [];
  for (const l of lines) {
    const m = STEP_LINE_RE.exec(l);
    if (m) steps.push(m[1]!.trim());
    else if (steps.length && l.length < 300 && !/:$/.test(l)) steps[steps.length - 1] += ` ${l}`; // a step's continuation line
  }
  if (steps.length >= 2) readings.push(steps);
  const prose = lines
    .join(" ")
    .split(/(?<=[.!])\s+/)
    .flatMap((s) => s.split(PROSE_SPLIT))
    .map((s) => s.trim())
    .filter((s) => s.length > 3 && classifyRound(s) !== "other");
  if (prose.length >= 2) readings.push(prose);

  let best: InterviewRound[] = [];
  let bestKnown = -1;
  for (const r of readings) {
    const rounds = stepRounds(r, quote);
    const known = rounds.filter((x) => x.type !== "other").length;
    if (known > bestKnown) {
      best = rounds;
      bestKnown = known;
    }
  }
  return best;
}

/** headings that introduce a process: strong ones need one recognisable round, weak ones two */
const STRONG_HEADING_RE = /\b(?:interview(?:ing)?|hiring|selection|recruit(?:ment|ing)|application|assessment) process\b|\binterview (?:stages|steps|rounds|loop|journey|structure|format)\b|\bhow we (?:hire|interview)\b|\bhiring (?:journey|steps|stages)\b|\bour process\b/i;
const WEAK_HEADING_RE = /\bwhat to expect\b|\bthe process\b|\bnext steps\b|\bwhat happens next\b/i;
/** plain-text section names that end a process section (boards that use no markup) */
const NEXT_SECTION_RE =
  /^(about( us| the (role|team|company))?|benefits|perks|what we offer|requirements|qualifications|responsibilities|who we are|who you are|why join( us)?|equal (employment )?opportunity|compensation|salary|location|our (mission|values|culture)|nice to haves?)\b/i;

/** a line that ends a section: a markdown heading, a short "Title:" line that isn't a step, or a bare section name */
function isStop(line: string): boolean {
  if (/^##\s/.test(line)) return true;
  if (STEP_LINE_RE.test(line)) return false;
  if (/:$/.test(line) && line.split(/\s+/).length <= 8) return true;
  return line.split(/\s+/).length <= 5 && !/[.!?]$/.test(line) && NEXT_SECTION_RE.test(line);
}

function plainLines(jdText: string): string[] {
  const text = /<[a-z][^>]*>/i.test(jdText) || /&lt;[a-z]/i.test(jdText) ? jdHtmlToText(jdText) : jdText;
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .filter(Boolean);
}

function timelineWeeksIn(text: string): number | null {
  const range = /(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*weeks?\b/i.exec(text);
  if (range) return Math.min(52, Number(range[2]));
  const one = /(?:within|in|about|around|takes?|over)\s+(\d{1,2})\s*weeks?\b/i.exec(text);
  if (one) return Math.min(52, Math.max(1, Number(one[1])));
  if (/\bwithin (a|one) week\b/i.test(text)) return 1;
  return null;
}

interface Candidate {
  rounds: InterviewRound[];
  confidence: number;
  timelineWeeks: number | null;
}

/**
 * The hiring process a job description states, or null. Looks for a process section
 * (headings like "Interview process", "Our hiring process", "What to expect") or an arrow chain
 * of interview steps anywhere, splits it into steps (→, numbered / bulleted lines, "Round N",
 * or "a recruiter call, a technical interview and …" prose), maps each to a RoundType, and keeps
 * a ≤300-char verbatim quote per round. Needs ≥ 2 rounds to count.
 */
export function parseInterviewProcess(
  jdText: string,
  opts: { companyName?: string | null; fetchedAt?: string | null; url?: string | null } = {},
): InterviewProcess | null {
  if (!jdText?.trim()) return null;
  const lines = plainLines(jdText); // "## " heading markers kept: isStop reads them
  const candidates: Candidate[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.replace(/^##\s+/, "");
    const strong = STRONG_HEADING_RE.exec(line);
    const weak = strong ? null : WEAK_HEADING_RE.exec(line);
    const hit = strong ?? weak;
    if (!hit) continue;
    const body: string[] = [];
    // content on the heading line itself: after its colon, or the whole line when it's prose
    const colon = line.indexOf(":", hit.index);
    if (colon >= 0 && line.slice(colon + 1).trim()) body.push(line.slice(colon + 1).trim());
    else if (line.length > 90) body.push(line);
    let chars = 0;
    for (let j = i + 1; j < lines.length && body.length < 25 && chars < 2500; j++) {
      const l = lines[j]!;
      if (isStop(l)) break;
      body.push(l.replace(/^##\s+/, ""));
      chars += l.length;
    }
    const rounds = roundsIn(body, true);
    const known = rounds.filter((r) => r.type !== "other").length;
    const need = strong ? 1 : 2;
    if (rounds.length < 2 || known < need) continue;
    if (weak && !INTERVIEWISH_RE.test(body.join(" "))) continue;
    candidates.push({ rounds, confidence: strong ? 0.9 : 0.8, timelineWeeks: timelineWeeksIn(body.join(" ")) });
  }

  // an arrow chain of interview steps without a heading ("Recruiter screen → Hiring manager → …")
  if (!candidates.length) {
    for (const l of lines) {
      const parts = l.split(ARROW_SPLIT);
      if (parts.length < 3 && !(parts.length === 2 && /interview|hiring|process|round/i.test(l))) continue;
      const rounds = roundsIn([l], true);
      if (rounds.length >= 2 && rounds.filter((r) => r.type !== "other").length >= 2) {
        candidates.push({ rounds, confidence: 0.75, timelineWeeks: timelineWeeksIn(l) });
        break;
      }
    }
  }
  if (!candidates.length) return null;

  // the most specific description wins (most recognised rounds, then the stronger heading)
  candidates.sort(
    (a, b) =>
      b.rounds.filter((r) => r.type !== "other").length - a.rounds.filter((r) => r.type !== "other").length ||
      b.confidence - a.confidence,
  );
  const best = candidates[0]!;
  return {
    rounds: best.rounds,
    totalRounds: best.rounds.length,
    timelineWeeks: best.timelineWeeks,
    basis: "stated",
    sources: [{ kind: "jd", url: opts.url ?? null, fetchedAt: opts.fetchedAt ?? null, note: "the job description lists these steps" }],
    reportCount: 0,
    observedFrom: opts.fetchedAt ?? null,
    observedTo: opts.fetchedAt ?? null,
    confidence: best.confidence,
    scope: { companyId: null, companyName: opts.companyName ?? null, archetype: null, level: null, country: null, segment: null },
    parseVersion: INTERVIEW_PARSE_VERSION,
  };
}

// ── pasted interview experiences ──

/** "medium", "hard", "3/5" → 1–5. */
export function difficultyOf(text: string): number | null {
  const t = (text ?? "").toLowerCase();
  const scored = /\bdifficulty\s*[:\-]?\s*(\d(?:\.\d)?)\s*\/\s*5\b|\b(\d(?:\.\d)?)\s*\/\s*5\s*difficulty\b/.exec(t);
  if (scored) {
    const n = Number(scored[1] ?? scored[2]);
    if (n >= 1 && n <= 5) return n;
  }
  if (/\b(very|extremely|super|really) (hard|difficult|tough)\b/.test(t)) return 5;
  if (/\bmedium[- ](to[- ])?hard\b/.test(t)) return 3.5;
  if (/\b(easy[- ](to[- ])?medium)\b/.test(t)) return 2.5;
  if (/\b(hard|difficult|tough|challenging)\b/.test(t)) return 4;
  if (/\b(medium|moderate|average)\b/.test(t)) return 3;
  if (/\b(easy|simple|basic|straightforward)\b/.test(t)) return 2;
  return null;
}

const ORDINAL = "(?:\\d{1,2}|[ivx]{1,4}|one|two|three|four|five|six|seven|eight|first|second|third|fourth|fifth|sixth|final|last)";
const ROUND_HEADER_RE = new RegExp(
  `^\\s*(?:#{1,6}\\s*)?(?:\\*\\*|__)?\\s*(?:(?:round|stage|step|interview)\\s*[-#]?\\s*${ORDINAL}\\b|\\d(?:st|nd|rd|th)\\s+(?:round|interview)\\b|(?:final|last)\\s+(?:round|interview)\\b)\\s*(?:\\*\\*|__)?\\s*[:.)\\-–—]*\\s*(.*)$`,
  "i",
);

/** a line that asks something: "Q1: …", "… ?", or an imperative problem statement */
const QUESTION_PREFIX_RE = /^\s*(?:[-•*]\s*)?(?:q(?:uestion)?\s*\d*\s*[:.)\-–]|\d{1,2}[.)]\s+)\s*/i;
const QUESTION_CUE_RE =
  /\b(design|implement|write|find|given|reverse|merge|build|explain|what|how|why|difference between|tell me about|describe|count|return|check|detect|sort|search|optimi[sz]e|calculate|convert|validate|serialize|model)\b/i;
const META_LINE_RE = /^\s*(?:[-•*]\s*)?(?:duration|time|difficulty|verdict|result|outcome|status|mode|platform|format|interviewer|panel|feedback)\s*[:\-–]/i;

export interface ExtractedInterviewQuestion {
  /** index into `rounds`, null when the question sat outside any round */
  roundIndex: number | null;
  roundType: RoundType;
  text: string;
  topics: string[];
  format: QuestionFormat;
  /** the text was longer than 300 chars and was shortened at a sentence boundary */
  truncated: boolean;
}

export interface ExtractedInterviewReport {
  rounds: InterviewRound[];
  questions: ExtractedInterviewQuestion[];
  timelineWeeks: number | null;
  outcome: InterviewReport["outcome"];
  /** "YYYY-MM" when the text dates the loop */
  happenedAt: string | null;
  warnings: string[];
}

/** What kind of answer a question wants, from its wording and round. */
export function guessQuestionFormat(text: string, roundType: RoundType): QuestionFormat {
  const t = text.toLowerCase();
  if (/\bsql\b|\bquery\b.*\btable\b|\bjoin\b/.test(t)) return "sql";
  if (/\bdebug\b|\bfix (the|this) bug\b|\bfailing test\b/.test(t)) return "debugging";
  if (roundType === "take_home") return "take_home";
  if (roundType === "system_design" || roundType === "ai_system_design" || roundType === "lld" || /^\s*design\b/.test(t)) return "design";
  if (/\b(tell me about|describe a time|how do you handle|why do you|why (this|our) company|walk me through)\b/.test(t)) return "verbal";
  if (roundType === "behavioral" || roundType === "hiring_manager" || roundType === "founder_cto" || roundType === "hr_offer" || roundType === "recruiter_screen" || roundType === "bar_raiser") return "verbal";
  if (roundType === "online_assessment" && /\b(which of the following|choose|options?)\b/.test(t)) return "mcq";
  if (roundType === "dsa" || roundType === "online_assessment" || roundType === "machine_coding" || roundType === "pair_programming" || roundType === "ai_assisted_coding") return "coding";
  if (/\b(implement|write a function|given an array|given a string|return the)\b/.test(t)) return "coding";
  return "other";
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "March 2025", "Mar '25", "2025-03" → "2025-03" (the first date in the text). */
export function monthOf(text: string): string | null {
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])\b/.exec(text);
  const named = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+'?(\d{2}|20\d{2})\b/i.exec(text);
  const pick = iso && (!named || iso.index <= named.index) ? `${iso[1]}-${iso[2]}` : named ? `${named[2]!.length === 2 ? `20${named[2]}` : named[2]}-${String(MONTHS.indexOf(named[1]!.toLowerCase().slice(0, 3)) + 1).padStart(2, "0")}` : null;
  return pick;
}

function outcomeOf(text: string): InterviewReport["outcome"] {
  const t = text.toLowerCase();
  if (/\b(got|received|accepted|bagged|cleared and got) (the |an )?offer\b|\bselected\b|\boffer (letter )?(received|accepted)\b/.test(t)) return "offer";
  if (/\b(rejected|rejection|not selected|didn'?t (make|get|clear)|no offer|did not (make|get|clear))\b/.test(t)) return "rejected";
  if (/\b(withdrew|withdrawn|i declined)\b/.test(t)) return "withdrew";
  if (/\b(waiting|pending|awaiting|yet to hear|haven'?t heard)\b/.test(t)) return "pending";
  return "unknown";
}

function questionLine(line: string, inRound: boolean): string | null {
  if (META_LINE_RE.test(line)) return null;
  const prefixed = QUESTION_PREFIX_RE.test(line);
  const body = line.replace(QUESTION_PREFIX_RE, "").replace(/^\s*[-•*]\s*/, "").trim();
  if (body.length < 12) return null;
  const bulleted = /^\s*[-•*]\s+/.test(line) || prefixed;
  if (/\?\s*$/.test(body) || (prefixed && /^\s*q/i.test(line))) return body;
  if (inRound && bulleted && QUESTION_CUE_RE.test(body)) return body;
  return null;
}

/**
 * Heuristic structure from a pasted interview experience (the user's own notes, or a write-up
 * they read): rounds from "Round 1 - Coding Test" / "2nd round:" / "### Round 3 — LLD" headers
 * (else a step list or arrow chain), durations, difficulty words, and question lines ("Q1: …",
 * lines ending in "?", bullet problem statements inside a round) capped at 300 chars. Lines
 * over 600 chars are narrative, not questions, and are skipped. null when nothing usable.
 */
export function extractInterviewReportFromText(text: string, _opts: { fetchedAt?: string | null } = {}): ExtractedInterviewReport | null {
  if (!text?.trim()) return null;
  const lines = plainLines(text);
  const warnings: string[] = [];
  const rounds: InterviewRound[] = [];
  const bodies: string[][] = [];
  const questions: ExtractedInterviewQuestion[] = [];
  let current = -1;
  const loose: string[] = [];

  for (const line of lines) {
    const h = ROUND_HEADER_RE.exec(line);
    if (h) {
      // "Round 1 (Coding Test)" → "Coding Test"; "Coding Test (HackerRank)" keeps its parenthetical
      const rest = (h[1] ?? "").trim().replace(/^[(\[]([^()\[\]]*)[)\]]$/, "$1").trim();
      const r = roundFrom(rest || line, { quote: false }) ?? {
        type: "other" as const, label: clip(rest || line, 120), format: null, durationMin: null, difficulty: null, topics: [], platform: null, questionCount: null, quote: null, notes: null,
      };
      rounds.push({ ...r, label: clip(line.replace(/^#+\s*|\*\*|__/g, ""), 120) });
      bodies.push([]);
      current = rounds.length - 1;
      continue;
    }
    if (current >= 0) bodies[current]!.push(line);
    else loose.push(line);
  }

  // refine each headed round from its body: an "other" header ("Round 3") classifies by content
  rounds.forEach((r, i) => {
    const body = (bodies[i] ?? []).join(" ");
    const all = `${r.label ?? ""} ${body}`;
    if (r.type === "other") r.type = classifyRound(body.slice(0, 300));
    r.durationMin ??= parseDurationMin(all);
    r.difficulty ??= difficultyOf(all);
    r.topics = [...new Set([...r.topics, ...topicsInText(body)])];
    if (r.type === "online_assessment" || r.type === "take_home") r.platform ??= detectPlatform(all);
    if (r.type === "online_assessment") r.questionCount ??= questionCountOf(all);
    r.format ??= detectFormat(all, r.type);
  });

  // no "Round N" headers: a step list or arrow chain in the text
  if (!rounds.length) rounds.push(...roundsIn(lines, false));

  const addQuestion = (raw: string, roundIndex: number | null) => {
    if (raw.length > 600) return; // a narrative paragraph, not a question
    const capped = capQuestionText(raw);
    if (capped.text.length < 5) return;
    const roundType = roundIndex != null ? (rounds[roundIndex]?.type ?? "other") : "other";
    questions.push({
      roundIndex,
      roundType,
      text: capped.text,
      topics: topicsInText(capped.text),
      format: guessQuestionFormat(capped.text, roundType),
      truncated: capped.truncated,
    });
  };
  bodies.forEach((b, i) => {
    for (const l of b) {
      const q = questionLine(l, true);
      if (q) addQuestion(q, i);
    }
  });
  for (const l of loose) {
    const q = questionLine(l, false);
    if (q) addQuestion(q, null);
  }
  if (questions.some((q) => q.truncated)) warnings.push("Some questions were longer than 300 characters and were shortened at a sentence boundary.");
  if (!rounds.length && !questions.length) return null;
  return {
    rounds: rounds.slice(0, 12),
    questions: questions.slice(0, 60),
    timelineWeeks: timelineWeeksIn(text),
    outcome: outcomeOf(text),
    happenedAt: monthOf(text),
    warnings,
  };
}
