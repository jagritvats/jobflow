import { LevelBand, RoleArchetype } from "../schema/enums.js";
import { parseTitle } from "../normalize/titles.js";
import { countryCodeFromText } from "../normalize/location.js";
import { newUuid, sha256Hex } from "../util/hash.js";
import {
  InterviewBasis,
  InterviewQuestion,
  InterviewReport,
  InterviewResearchSubmission,
  InterviewRound,
  InterviewSource,
  InterviewSourceKind,
  QuestionFormat,
  QuestionLevel,
  RoundType,
  type InterviewProcess,
  type InterviewScope,
} from "./schema.js";
import { classifyRound, detectPlatform, difficultyOf, guessQuestionFormat, monthOf, parseDurationMin } from "./parse.js";
import { companySegment } from "./prior.js";
import { capQuestionText, QUESTION_MAX_CHARS } from "./questions.js";
import { isTopicId, topicsInText } from "./topics.js";
import { INTERVIEW_PARSE_VERSION } from "./version.js";

/**
 * Validating what an AI agent (MCP `save_interview_research`, a pasted chatbot reply) or the
 * user submits as interview research (plan §4 "Agent research contract"). Lenient on SHAPE —
 * a string of JSON, aliases ("question" for "text", "url" for "sources"), free-text round names
 * mapped by `classifyRound` — and strict on PROVENANCE: an agent / reported claim without an
 * http(s) source URL is rejected with a reason, never stored. Text that reads like a copied
 * write-up (a "question" over 1,200 chars) is rejected; one over 300 is shortened at a sentence
 * boundary and the caller is told. Nothing is invented: absent fields stay null.
 */

export type ResearchBasis = Extract<InterviewBasis, "agent" | "user" | "reported">;

export interface NormalizedResearch {
  reports: InterviewReport[];
  questions: InterviewQuestion[];
  /** the submission's overall process (agent summary), or null */
  process: InterviewProcess | null;
  rejected: Array<{ item: string; reason: string }>;
  /** what the researcher looked for and couldn't find — shown, never filled in */
  unknowns: string[];
  scope: InterviewScope;
  /** things kept but changed on the way in ("question 4 shortened to 300 characters") */
  notes: string[];
}

/** longest text we accept as a paraphrased question; above it, it's a copied write-up */
const QUESTION_REJECT_CHARS = 1200;

// ── defensive coercion ──
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : "");
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const first = (o: Record<string, unknown>, ...keys: string[]): unknown => {
  for (const k of keys) if (o[k] != null && o[k] !== "") return o[k];
  return undefined;
};
const clipText = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/** the first JSON object in a string (code fences / chatter around it tolerated). */
export function parseJsonLoose(raw: string): Record<string, unknown> | null {
  const s = raw.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "");
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const v = JSON.parse(s.slice(start, end + 1)) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const HTTP_URL_RE = /^https?:\/\/[^\s/$.?#][^\s]*$/i;

/** which kind of site a URL is (the source badge); the company's own site is `company_page`. */
export function sourceKindForUrl(url: string, companyName?: string | null): InterviewSourceKind {
  const host = (/^https?:\/\/([^/?#]+)/i.exec(url)?.[1] ?? "").toLowerCase().replace(/^www\./, "");
  if (/ambitionbox\./.test(host)) return "ambitionbox";
  if (/glassdoor\./.test(host)) return "glassdoor";
  if (/leetcode\./.test(host)) return "leetcode";
  if (/geeksforgeeks\.|gfg\./.test(host)) return "gfg";
  if (/reddit\.|redd\.it/.test(host)) return "reddit";
  if (/teamblind\.|blind\.com/.test(host)) return "blind";
  const token = (companyName ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (token.length >= 3 && host.replace(/[^a-z0-9]/g, "").includes(token)) return "company_page";
  return "web";
}

/** "2025-03-14", "2025-03", "March 2025", "2025" → a stored date string; null when unreadable or in the future. */
export function researchDate(v: unknown, now: string): string | null {
  const s = str(v);
  if (!s) return null;
  let out: string | null = null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) out = s.slice(0, 10);
  else if (/^\d{4}-\d{2}$/.test(s)) out = s;
  else if (/^\d{4}$/.test(s)) out = s;
  else out = monthOf(s);
  if (!out) return null;
  const t = new Date(out.length === 4 ? `${out}-01-01` : out.length === 7 ? `${out}-01` : out).getTime();
  if (!Number.isFinite(t) || t > new Date(now).getTime() + 86_400_000 || t < Date.UTC(2000, 0, 1)) return null;
  return out;
}

/** "SDE-2", "Senior", "L5", "new grad" → a LevelBand (null when unsure). */
export function levelFromText(text: string | null | undefined): LevelBand | null {
  const t = str(text).toLowerCase();
  if (!t) return null;
  const direct = LevelBand.safeParse(t);
  if (direct.success) return direct.data;
  if (/\bintern(ship)?\b/.test(t)) return "intern";
  if (/\b(junior|jr|entry|graduate|new grad|fresher|associate|sde[- ]?(1|i)\b|l3\b|e3\b)/.test(t)) return "junior";
  if (/\b(principal)\b/.test(t)) return "principal";
  if (/\b(staff|l6\b|e6\b)/.test(t)) return "staff";
  if (/\b(director|head of)\b/.test(t)) return "director";
  if (/\b(engineering manager|manager|\bem\b)/.test(t)) return "manager";
  if (/\b(lead|tech lead)\b/.test(t)) return "lead";
  if (/\b(senior|sr|sde[- ]?(3|iii)\b|l5\b|e5\b)/.test(t)) return "senior";
  if (/\b(mid|intermediate|sde[- ]?(2|ii)\b|l4\b|e4\b)/.test(t)) return "mid";
  return parseTitle(t).levelBand;
}

/** "backend", "Backend Engineer", "SRE" → a RoleArchetype (null when no role given). */
export function archetypeFromText(text: string | null | undefined): RoleArchetype | null {
  const t = str(text);
  if (!t) return null;
  const direct = RoleArchetype.safeParse(t.toLowerCase());
  if (direct.success) return direct.data;
  return parseTitle(t).roleArchetype;
}

/** "IN", "India", "Bengaluru" → ISO-2 (null when unsure). */
export function countryFromText(text: string | null | undefined): string | null {
  const t = str(text);
  if (!t) return null;
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase() === "UK" ? "GB" : t.toUpperCase();
  const code = countryCodeFromText(t);
  return code && /^[A-Z]{2}$/.test(code) ? code : null;
}

interface Ctx {
  basis: ResearchBasis;
  now: string;
  companyName: string;
  rejected: Array<{ item: string; reason: string }>;
  notes: string[];
  newId: () => string;
}

/** sources from any of the shapes agents send ("https://…", {url}, [{url, note}], {source: …}). */
function parseSources(v: unknown, ctx: Ctx): InterviewSource[] {
  const out: InterviewSource[] = [];
  for (const item of arr(v)) {
    const o = typeof item === "string" ? { url: item } : obj(item);
    const url = str(first(o, "url", "link", "href", "source"));
    const kindRaw = str(o.kind).toLowerCase();
    const fetchedAt = researchDate(first(o, "fetchedAt", "accessed", "accessedAt", "date", "published"), ctx.now) ?? ctx.now;
    const note = str(first(o, "note", "title", "description", "label")) || null;
    if (url && HTTP_URL_RE.test(url)) {
      const kind = InterviewSourceKind.safeParse(kindRaw);
      const parsed = InterviewSource.safeParse({
        kind: kind.success && kind.data !== "prior" && kind.data !== "user" ? kind.data : sourceKindForUrl(url, ctx.companyName),
        url,
        fetchedAt,
        note: note ? clipText(note, 300) : null,
      });
      if (parsed.success) out.push(parsed.data);
    } else if (ctx.basis === "user" && (kindRaw === "user" || !url)) {
      // the user's own account needs no URL; an agent's or a reported claim does
      if (note || kindRaw === "user") out.push({ kind: "user", url: null, fetchedAt, note: note ? clipText(note, 300) : "your own notes" });
    }
  }
  return out;
}

const hasUrl = (s: InterviewSource[]) => s.some((x) => !!x.url);

/** the provenance rule: agent / reported need an http(s) URL; the user's own word stands on its own */
function sourcesOrReason(own: InterviewSource[], inherited: InterviewSource[], ctx: Ctx): { sources: InterviewSource[] } | { reason: string } {
  const sources = own.length ? own : inherited;
  if (ctx.basis === "user") {
    return { sources: sources.length ? sources : [{ kind: "user", url: null, fetchedAt: ctx.now, note: "your own notes" }] };
  }
  if (!hasUrl(sources)) return { reason: "no source URL — every researched claim needs a link to where it was found" };
  return { sources: sources.filter((s) => !!s.url) };
}

const FORMAT_ALIASES: Record<string, InterviewRound["format"]> = {
  online: "online", onsite: "onsite", "on-site": "onsite", "in-person": "onsite", "in person": "onsite", office: "onsite",
  phone: "phone", call: "phone", video: "video", virtual: "video", zoom: "video", remote: "video", async: "async", "take-home": "async",
};

/** one round from whatever an agent sent; `questions` nested under it are returned too */
function parseRound(v: unknown, ctx: Ctx): { round: InterviewRound; questions: unknown[] } | null {
  const o = typeof v === "string" ? { label: v } : obj(v);
  const typeRaw = str(first(o, "type", "roundType", "kind"));
  const label = str(first(o, "label", "name", "title")) || (RoundType.safeParse(typeRaw).success ? "" : typeRaw);
  const asEnum = RoundType.safeParse(typeRaw.toLowerCase().replace(/[\s-]+/g, "_"));
  const notesText = str(first(o, "notes", "description", "summary", "details"));
  let type: RoundType = asEnum.success ? asEnum.data : classifyRound(typeRaw || label);
  if (type === "other" && !asEnum.success) type = classifyRound(`${label} ${notesText}`.slice(0, 300));
  if (!label && !typeRaw && !notesText) return null;
  const durRaw = first(o, "durationMin", "duration", "durationMinutes", "minutes", "time");
  const duration = num(durRaw) ?? parseDurationMin(str(durRaw));
  const diffRaw = first(o, "difficulty", "level");
  const difficulty = num(diffRaw) ?? difficultyOf(str(diffRaw));
  const topicsRaw = arr(o.topics).map(str).filter(Boolean);
  const topics = [...new Set([...topicsRaw.filter(isTopicId), ...topicsInText([...topicsRaw.filter((t) => !isTopicId(t)), label, notesText].join(" "))])];
  const fmtRaw = str(o.format).toLowerCase();
  const platformRaw = str(first(o, "platform", "tool"));
  const qc = num(first(o, "questionCount", "questions_count", "numQuestions", "problems"));
  const round = InterviewRound.safeParse({
    type,
    label: label ? clipText(label, 120) : null,
    format: FORMAT_ALIASES[fmtRaw] ?? null,
    durationMin: duration != null && duration >= 1 && duration <= 600 ? Math.round(duration) : null,
    difficulty: difficulty != null && difficulty >= 1 && difficulty <= 5 ? difficulty : null,
    topics: topics.slice(0, 12),
    platform: platformRaw ? clipText(platformRaw, 60) : type === "online_assessment" ? detectPlatform(`${label} ${notesText}`) : null,
    questionCount: qc != null && qc >= 1 && qc <= 100 ? Math.round(qc) : null,
    // verbatim quotes are for JD / company-page text only — research is paraphrased
    quote: null,
    notes: notesText ? clipText(notesText, 500) : null,
  });
  if (!round.success) {
    ctx.rejected.push({ item: `round "${clipText(label || typeRaw || "?", 60)}"`, reason: round.error.issues[0]?.message ?? "invalid round" });
    return null;
  }
  return { round: round.data, questions: arr(o.questions) };
}

interface QuestionDraft {
  raw: unknown;
  item: string;
  roundType: RoundType | null;
  scope: InterviewScope;
  inheritedSources: InterviewSource[];
  date: string | null;
}

function parseQuestion(d: QuestionDraft, ctx: Ctx): InterviewQuestion | null {
  const o = typeof d.raw === "string" ? { text: d.raw } : obj(d.raw);
  const rawText = str(first(o, "text", "question", "q", "title", "prompt"));
  if (rawText.length < 5) {
    ctx.rejected.push({ item: d.item, reason: "no question text" });
    return null;
  }
  if (rawText.length > QUESTION_REJECT_CHARS) {
    ctx.rejected.push({ item: d.item, reason: `too long to be a paraphrase (${rawText.length} chars) — looks like a copied write-up; summarise it in ≤ ${QUESTION_MAX_CHARS} chars` });
    return null;
  }
  const capped = capQuestionText(rawText);
  if (capped.truncated) ctx.notes.push(`${d.item} was shortened to ${QUESTION_MAX_CHARS} characters at a sentence boundary`);
  const prov = sourcesOrReason(parseSources(first(o, "sources", "source", "url", "urls", "links"), ctx), d.inheritedSources, ctx);
  if ("reason" in prov) {
    ctx.rejected.push({ item: d.item, reason: prov.reason });
    return null;
  }
  const rtRaw = str(first(o, "roundType", "round", "type"));
  const rtEnum = RoundType.safeParse(rtRaw.toLowerCase().replace(/[\s-]+/g, "_"));
  const fmtEnum = QuestionFormat.safeParse(str(o.format).toLowerCase());
  let roundType: RoundType = rtEnum.success ? rtEnum.data : rtRaw ? classifyRound(rtRaw) : (d.roundType ?? "other");
  if (roundType === "other" && fmtEnum.success) roundType = fmtEnum.data === "design" ? "system_design" : fmtEnum.data === "verbal" ? "behavioral" : roundType;
  const levelEnum = QuestionLevel.safeParse(str(o.level).toLowerCase());
  const diffRaw = first(o, "difficulty");
  const difficulty = num(diffRaw) ?? difficultyOf(str(diffRaw));
  const seen = num(first(o, "seenCount", "frequency", "count", "timesAsked"));
  const topicsRaw = arr(o.topics).map(str).filter(Boolean);
  const approachRaw = str(first(o, "approach", "outline", "hint"));
  // a reported source's answer is someone else's write-up: keep structure, not their answer
  const approach = ctx.basis === "reported" || !approachRaw ? null : clipText(approachRaw, 1500);
  const parsed = InterviewQuestion.safeParse({
    id: ctx.newId(),
    tenantId: null, // set by the caller (normalizeResearchSubmission) — never inferred here
    scope: d.scope,
    roundType,
    text: capped.text,
    topics: [...new Set([...topicsRaw.filter(isTopicId), ...topicsInText(capped.text)])].slice(0, 12),
    format: fmtEnum.success ? fmtEnum.data : guessQuestionFormat(capped.text, roundType),
    level: levelEnum.success ? levelEnum.data : null,
    difficulty: difficulty != null && difficulty >= 1 && difficulty <= 5 ? difficulty : null,
    seenCount: seen != null && seen >= 1 ? Math.min(1000, Math.round(seen)) : 1,
    lastSeen: researchDate(first(o, "lastSeen", "date", "askedAt", "when"), ctx.now) ?? d.date,
    basis: ctx.basis,
    sources: prov.sources,
    approach,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  });
  if (!parsed.success) {
    ctx.rejected.push({ item: d.item, reason: parsed.error.issues[0]?.message ?? "invalid question" });
    return null;
  }
  return parsed.data;
}

const OUTCOMES = new Set(["offer", "rejected", "withdrew", "pending", "unknown"]);
function outcomeFrom(v: unknown): InterviewReport["outcome"] {
  const t = str(v).toLowerCase();
  if (OUTCOMES.has(t)) return t as InterviewReport["outcome"];
  if (/offer|selected|hired|accepted/.test(t)) return "offer";
  if (/reject|not selected|declined by/.test(t)) return "rejected";
  if (/withdr/.test(t)) return "withdrew";
  if (/pending|waiting|in progress/.test(t)) return "pending";
  return "unknown";
}

const BASIS_CONFIDENCE: Record<ResearchBasis, number> = { user: 0.6, reported: 0.45, agent: 0.4 };

/**
 * Validate + normalize an interview-research submission. Returns what can be stored (tenant-
 * scoped: `tenantId` is the caller's), what was rejected and why, and the researcher's unknowns.
 */
export function normalizeResearchSubmission(
  input: unknown,
  opts: {
    tenantId: string;
    basis: ResearchBasis;
    now?: string;
    companyId?: string | null;
    scope?: Partial<InterviewScope>;
    /** id factory (tests); default a random UUID */
    newId?: () => string;
  },
): NormalizedResearch {
  const now = opts.now ?? new Date().toISOString();
  const rejected: NormalizedResearch["rejected"] = [];
  const notes: string[] = [];
  const raw = typeof input === "string" ? parseJsonLoose(input) : obj(input);
  const o = raw ?? {};
  const company = str(first(o, "company", "companyName")) || str(opts.scope?.companyName);
  const baseScope: InterviewScope = {
    companyId: opts.companyId ?? opts.scope?.companyId ?? null,
    companyName: company || null,
    archetype: archetypeFromText(str(first(o, "role", "title"))) ?? opts.scope?.archetype ?? null,
    level: levelFromText(str(o.level)) ?? opts.scope?.level ?? null,
    country: countryFromText(str(o.country)) ?? opts.scope?.country ?? null,
    segment: opts.scope?.segment ?? (company ? companySegment({ companyName: company }) : null),
  };
  const empty = (reason: string): NormalizedResearch => ({
    reports: [], questions: [], process: null, rejected: [{ item: "submission", reason }], unknowns: [], scope: baseScope, notes,
  });
  if (!raw) return empty(typeof input === "string" ? "not JSON — paste the JSON object the research prompt asks for" : "not an object");
  if (!company) return empty("no company named");

  // Zod over the lenient pre-coercion: catches type slips (a number where a list belongs)
  const sub = InterviewResearchSubmission.safeParse({
    company,
    role: str(first(o, "role", "title")) || null,
    level: str(o.level) || null,
    country: str(o.country) || null,
    summary: str(o.summary) ? clipText(str(o.summary), 2000) : null,
    process: o.process && typeof o.process === "object" ? { rounds: arr(obj(o.process).rounds).filter((x) => typeof x === "object" || typeof x === "string").map((x) => (typeof x === "string" ? { label: x } : x)), timelineWeeks: num(obj(o.process).timelineWeeks), sources: arr(first(obj(o.process), "sources", "source", "url")) } : null,
    reports: arr(o.reports).filter((x) => x && typeof x === "object" && !Array.isArray(x)),
    questions: arr(o.questions).map((x) => (typeof x === "string" ? { text: x } : x)).filter((x) => x && typeof x === "object" && !Array.isArray(x)),
    unknowns: arr(o.unknowns).map(str).filter(Boolean),
  });
  if (!sub.success) return empty(sub.error.issues[0]?.message ?? "does not match the research shape");
  const s = sub.data;
  const ctx: Ctx = { basis: opts.basis, now, companyName: company, rejected, notes, newId: opts.newId ?? newUuid };
  const drafts: QuestionDraft[] = [];

  // ── reports: one observed loop each ──
  const reports: InterviewReport[] = [];
  const urlUses = new Map<string, number>();
  s.reports.forEach((r, i) => {
    const item = `report ${i + 1}`;
    const ro = obj(r);
    const own = parseSources(first(ro, "sources", "source", "url", "urls", "links"), ctx);
    const prov = sourcesOrReason(own, [], ctx);
    const happenedAt = researchDate(first(ro, "happenedAt", "date", "when", "interviewDate", "period"), now);
    const scope: InterviewScope = {
      ...baseScope,
      archetype: archetypeFromText(str(first(ro, "role", "title"))) ?? baseScope.archetype,
      level: levelFromText(str(ro.level)) ?? baseScope.level,
      country: countryFromText(str(first(ro, "country", "location"))) ?? baseScope.country,
    };
    const parsedRounds = arr(first(ro, "rounds", "process")).map((x) => parseRound(x, ctx)).filter((x): x is NonNullable<typeof x> => !!x);
    if ("reason" in prov) {
      rejected.push({ item, reason: prov.reason });
      return;
    }
    // questions nested in a report inherit its sources and date even when the report has no rounds
    parsedRounds.forEach((pr) => pr.questions.forEach((q, qi) => drafts.push({ raw: q, item: `${item}, ${pr.round.label ?? pr.round.type} question ${qi + 1}`, roundType: pr.round.type, scope, inheritedSources: prov.sources, date: happenedAt })));
    arr(ro.questions).forEach((q, qi) => drafts.push({ raw: q, item: `${item}, question ${qi + 1}`, roundType: null, scope, inheritedSources: prov.sources, date: happenedAt }));
    if (!parsedRounds.length) {
      rejected.push({ item, reason: "no rounds — a report needs at least one round" });
      return;
    }
    const url = prov.sources.find((x) => x.url)?.url?.replace(/#.*$/, "") ?? null;
    let sourceKey: string;
    if (url) {
      const n = urlUses.get(url) ?? 0;
      urlUses.set(url, n + 1);
      // several loops from one page (a review site's list) stay separate rows, stable on re-import
      sourceKey = n === 0 ? url : `${url}#${n + 1}`;
    } else {
      sourceKey = `sha256:${sha256Hex(JSON.stringify({ happenedAt, rounds: parsedRounds.map((p) => [p.round.type, p.round.label]) }))}`;
    }
    const tw = num(first(ro, "timelineWeeks", "weeks"));
    const report = InterviewReport.safeParse({
      id: ctx.newId(),
      tenantId: opts.tenantId,
      scope,
      basis: opts.basis,
      happenedAt,
      outcome: outcomeFrom(first(ro, "outcome", "result", "verdict")),
      process: { rounds: parsedRounds.map((p) => p.round), timelineWeeks: tw != null && tw > 0 && tw <= 52 ? tw : null },
      sources: prov.sources,
      sourceKey,
      createdAt: now,
      updatedAt: now,
    });
    if (report.success) reports.push(report.data);
    else rejected.push({ item, reason: report.error.issues[0]?.message ?? "invalid report" });
  });

  // ── the overall process (an agent's summary across what it read) ──
  let process: InterviewProcess | null = null;
  if (s.process && (s.process.rounds.length || s.process.sources.length)) {
    const prov = sourcesOrReason(parseSources(s.process.sources, ctx), [], ctx);
    const parsedRounds = s.process.rounds.map((x) => parseRound(x, ctx)).filter((x): x is NonNullable<typeof x> => !!x);
    if ("reason" in prov) rejected.push({ item: "process", reason: prov.reason });
    else if (!parsedRounds.length) rejected.push({ item: "process", reason: "no rounds" });
    else {
      parsedRounds.forEach((pr) => pr.questions.forEach((q, qi) => drafts.push({ raw: q, item: `process ${pr.round.label ?? pr.round.type} question ${qi + 1}`, roundType: pr.round.type, scope: baseScope, inheritedSources: prov.sources, date: null })));
      const tw = s.process.timelineWeeks;
      const dates = prov.sources.map((x) => x.fetchedAt).filter((x): x is string => !!x).sort();
      process = {
        rounds: parsedRounds.map((p) => p.round),
        totalRounds: parsedRounds.length,
        timelineWeeks: tw != null && tw > 0 && tw <= 52 ? tw : null,
        basis: opts.basis,
        sources: prov.sources,
        reportCount: 0,
        observedFrom: dates[0] ?? null,
        observedTo: dates[dates.length - 1] ?? null,
        confidence: BASIS_CONFIDENCE[opts.basis],
        scope: baseScope,
        parseVersion: INTERVIEW_PARSE_VERSION,
      };
    }
  }

  // ── questions (top-level ones need their own source; nested ones inherit their report's) ──
  s.questions.forEach((q, i) => drafts.push({ raw: q, item: `question ${i + 1}`, roundType: null, scope: baseScope, inheritedSources: [], date: null }));
  const questions: InterviewQuestion[] = [];
  for (const d of drafts) {
    const q = parseQuestion(d, ctx);
    if (q) questions.push({ ...q, tenantId: opts.tenantId });
  }

  const unknowns = s.unknowns.map((u) => clipText(u.replace(/\s+/g, " "), 300)).filter(Boolean).slice(0, 20);
  return { reports, questions: questions.slice(0, 200), process, rejected, unknowns, scope: baseScope, notes };
}
