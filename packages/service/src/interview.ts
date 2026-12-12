import type { Repository } from "@jobflow/db";
import {
  ROUND_LABEL,
  SEGMENT_LABEL,
  archetypeFromText,
  blendProcesses,
  companySegment,
  countryFromText,
  extractInterviewReportFromText,
  groupQuestionsByRound,
  interviewResearchPrompt,
  levelFromText,
  newUuid,
  normCompany,
  normalizeResearchSubmission,
  postingInterviewScope,
  priorProcess,
  rankQuestions,
  reportToProcess,
  sameCompany,
  sha256Hex,
  similarQuestions,
  type InterviewOutlook,
  type InterviewProcess,
  type InterviewQuestion,
  type InterviewReport,
  type InterviewRound,
  type InterviewScope,
  type NormalizedResearch,
  type Posting,
} from "@jobflow/core";
import { extractInterviewNotesAssisted, isOfflineProvider, type AssistedInterviewNotes, type LlmProvider } from "@jobflow/llm";
import { JobNotFoundError } from "./jobs.js";
import { ensureTenant } from "./tenant.js";

/**
 * Interview research (plan §4, M1 + M2) — one API for the web Interview panel, `jobflow
 * interview` / `jobflow research`, and the MCP tools. Every call takes the CALLER's tenant
 * (invariant #7): what a tenant imports (their loops, their agent's research, pasted notes) is
 * stored tenant-scoped and private; shared rows (tenant null) are only ever public-source data.
 * None of it touches the match score or the feed filters (invariant #4).
 */

export interface InterviewImportResult {
  kept: { reports: number; questions: number; process: boolean };
  rejected: Array<{ item: string; reason: string }>;
  unknowns: string[];
  scope: InterviewScope;
  /** kept, but changed on the way in ("question 4 was shortened to 300 characters") */
  notes?: string[];
}

/** a request that can't be answered as asked (no company named, empty notes) — HTTP 400 */
export class InterviewInputError extends Error {
  readonly status = 400;
}

const NOTES_MAX_CHARS = 30_000;
const HTTP_URL_RE = /^https?:\/\/[^\s/$.?#][^\s]*$/i;

// ── scope ──

async function postingOr404(repo: Repository, postingId: string): Promise<Posting> {
  const p = await repo.getPosting(postingId).catch(() => null);
  if (!p) throw new JobNotFoundError();
  return p;
}

async function scopeOfPosting(repo: Repository, posting: Posting): Promise<InterviewScope> {
  const company = await repo.getCompany(posting.companyId).catch(() => null);
  return postingInterviewScope(posting, { companyTags: company?.tags ?? null });
}

interface CompanyRef {
  companyId: string | null;
  companyName: string | null;
  tags: string[];
}

/** the registry company a request names (by id, else by normalized name); the bare name when unregistered */
async function resolveCompany(repo: Repository, q: { companyId?: string | null; company?: string | null }): Promise<CompanyRef> {
  if (q.companyId) {
    const c = await repo.getCompany(q.companyId).catch(() => null);
    if (c) return { companyId: c.id, companyName: c.name, tags: c.tags };
  }
  const name = q.company?.trim();
  if (!name) return { companyId: null, companyName: null, tags: [] };
  const c = await repo.findCompanyByNameNorm(normCompany(name)).catch(() => null);
  return c ? { companyId: c.id, companyName: c.name, tags: c.tags } : { companyId: null, companyName: name, tags: [] };
}

function companyScope(ref: CompanyRef, q: { archetype?: string | null; level?: string | null; country?: string | null }): InterviewScope {
  const country = countryFromText(q.country);
  return {
    companyId: ref.companyId,
    companyName: ref.companyName,
    archetype: archetypeFromText(q.archetype),
    level: levelFromText(q.level),
    country,
    segment: ref.companyName ? companySegment({ companyName: ref.companyName, companyTags: ref.tags, country }) : null,
  };
}

const companyFilter = (scope: InterviewScope) => ({
  companyId: scope.companyId,
  companyNameNorm: scope.companyName ? normCompany(scope.companyName) : null,
});

/** the tenant's own rows first, so a read-time merge keeps an id the tenant can delete */
function ownFirst<T extends { tenantId: string | null }>(rows: T[], tenantId: string): T[] {
  return [...rows.filter((r) => r.tenantId === tenantId), ...rows.filter((r) => r.tenantId !== tenantId)];
}

// ── outlook ──

const ms = (d: string | null | undefined): number => {
  if (!d) return NaN;
  const t = new Date(/^\d{4}-\d{2}$/.test(d) ? `${d}-01` : d).getTime();
  return Number.isFinite(t) ? t : NaN;
};

const isOa = (r: InterviewRound) => r.type === "online_assessment";

function gapsFor(
  scope: InterviewScope,
  best: InterviewProcess,
  alternatives: InterviewProcess[],
  posting: Posting | null,
  reports: InterviewReport[],
  questions: InterviewQuestion[],
  now: number,
): string[] {
  const name = scope.companyName ?? "this company";
  const observed = [best, ...alternatives].filter((p) => p.basis !== "guess");
  const gaps: string[] = [];
  if (posting && !posting.interviewProcess) gaps.push("The job description doesn't describe its interview process.");
  if (!reports.length) gaps.push(`No reported interview loops for ${name} yet — research it or paste an experience to replace the typical process.`);
  if (best.basis === "guess") gaps.push(`The rounds shown are typical for ${SEGMENT_LABEL[scope.segment ?? "unknown"]}, not ${name} data.`);
  const oa = observed.flatMap((p) => p.rounds).find(isOa);
  if (oa) {
    const missing = [!oa.platform && "platform", !oa.durationMin && "duration", !oa.questionCount && "number of questions"].filter(Boolean);
    if (missing.length) gaps.push(`Online assessment ${missing.join(", ")} unknown.`);
  } else gaps.push("Whether there's an online assessment (and its format) is unknown.");
  if (best.basis !== "guess" && best.rounds.some((r) => r.durationMin == null)) gaps.push("Some round durations are unknown.");
  if (best.timelineWeeks == null) gaps.push("How long the process takes (first call to offer) is unknown.");
  if (!questions.length) gaps.push(`No past questions for ${name} yet.`);
  const newest = Math.max(0, ...reports.map((r) => ms(r.happenedAt) || 0).filter(Number.isFinite));
  if (reports.length && newest && now - newest > 730 * 86_400_000) {
    gaps.push(`The newest report is from ${new Date(newest).toISOString().slice(0, 7)} — processes change; look for something recent.`);
  }
  if (scope.archetype && reports.length && !reports.some((r) => r.scope.archetype === scope.archetype)) {
    gaps.push(`No reports for ${scope.archetype.replace(/_/g, " ")} roles specifically.`);
  }
  return gaps;
}

function freshAtOf(processes: InterviewProcess[], questions: InterviewQuestion[]): string | null {
  const ts = [
    ...processes.filter((p) => p.basis !== "guess").flatMap((p) => [ms(p.observedTo), ...p.sources.map((s) => ms(s.fetchedAt))]),
    ...questions.map((q) => ms(q.updatedAt ?? q.lastSeen)),
  ].filter(Number.isFinite);
  return ts.length ? new Date(Math.max(...ts)).toISOString() : null;
}

async function outlookFor(repo: Repository, tenantId: string, scope: InterviewScope, posting: Posting | null): Promise<InterviewOutlook> {
  const filter = companyFilter(scope);
  const known = !!(filter.companyId || filter.companyNameNorm);
  // no company named → nothing to look up; the outlook is the prior alone
  const [reports, questions]: [InterviewReport[], InterviewQuestion[]] = known
    ? await Promise.all([
        repo.listInterviewReports(tenantId, { ...filter, limit: 200 }),
        repo.listInterviewQuestions(tenantId, { ...filter, limit: 300 }),
      ])
    : [[], []];
  // the JD's own steps apply to exactly this posting's scope
  const stated = posting?.interviewProcess ? { ...posting.interviewProcess, scope: { ...scope } } : null;
  const prior = priorProcess(scope);
  const { best, alternatives } = blendProcesses([...(stated ? [stated] : []), ...reports.map(reportToProcess)], prior);
  const ranked = rankQuestions(ownFirst(questions, tenantId), scope, { limit: 40 });
  const onlineAssessment =
    best.rounds.find(isOa) ?? alternatives.filter((p) => p.basis !== "guess").flatMap((p) => p.rounds).find(isOa) ?? null;
  return {
    postingId: posting?.id ?? null,
    scope,
    best,
    alternatives,
    onlineAssessment,
    questions: groupQuestionsByRound(ranked),
    gaps: gapsFor(scope, best, alternatives, posting, reports, questions, Date.now()),
    freshAt: freshAtOf([best, ...alternatives], questions),
  };
}

/** Everything known about a job's interview loop: the best process (always present — the prior when nothing else), alternatives, OA, past questions, gaps. */
export async function getInterviewOutlook(repo: Repository, tenantId: string, postingId: string): Promise<InterviewOutlook> {
  await ensureTenant(repo, tenantId);
  const posting = await postingOr404(repo, postingId);
  return outlookFor(repo, tenantId, await scopeOfPosting(repo, posting), posting);
}

/** The same for a company (+ role / level / market) without a specific job (postingId null). */
export async function getCompanyInterviewOutlook(
  repo: Repository,
  tenantId: string,
  q: { companyId?: string | null; company?: string | null; archetype?: string | null; level?: string | null; country?: string | null },
): Promise<InterviewOutlook> {
  await ensureTenant(repo, tenantId);
  const ref = await resolveCompany(repo, q);
  if (!ref.companyName && !ref.companyId) throw new InterviewInputError("Name a company (or pick a job) to see its interview process.");
  return outlookFor(repo, tenantId, companyScope(ref, q), null);
}

/** The research instruction for the user's AI agent / any chatbot, with what we already know so it fills gaps. */
export async function interviewResearchPromptFor(
  repo: Repository,
  tenantId: string,
  q: { postingId?: string | null; company?: string | null; role?: string | null; level?: string | null; country?: string | null },
): Promise<{ prompt: string; scope: InterviewScope }> {
  await ensureTenant(repo, tenantId);
  if (q.postingId) {
    const posting = await postingOr404(repo, q.postingId);
    const scope = await scopeOfPosting(repo, posting);
    const known = await outlookFor(repo, tenantId, scope, posting);
    const prompt = interviewResearchPrompt({
      company: posting.companyName,
      role: q.role ?? posting.title,
      level: q.level ?? posting.levelBand,
      country: q.country ?? scope.country,
      known,
    });
    return { prompt, scope };
  }
  const known = await getCompanyInterviewOutlook(repo, tenantId, { company: q.company, archetype: q.role, level: q.level, country: q.country });
  const prompt = interviewResearchPrompt({
    company: known.scope.companyName ?? q.company ?? "",
    role: q.role ?? null,
    level: q.level ?? null,
    country: q.country ?? known.scope.country,
    known,
  });
  return { prompt, scope: known.scope };
}

// ── import ──

/** a submitted summary process stored as one report row, so the store needs no third table */
function processAsReport(p: InterviewProcess, tenantId: string, now: string): InterviewReport {
  const url = p.sources.find((s) => s.url)?.url?.replace(/#.*$/, "") ?? null;
  return {
    id: newUuid(),
    tenantId,
    scope: p.scope,
    basis: p.basis,
    happenedAt: null,
    outcome: "unknown",
    process: { rounds: p.rounds, timelineWeeks: p.timelineWeeks },
    sources: p.sources,
    sourceKey: url ? `${url}#process` : `process:${sha256Hex(JSON.stringify(p.rounds.map((r) => [r.type, r.label])))}`,
    createdAt: now,
    updatedAt: now,
  };
}

/** point every row at the registry company (when the submission names one we hold) */
function attachCompany(n: NormalizedResearch, ref: CompanyRef, ctxSegment: InterviewScope["segment"] | undefined): NormalizedResearch {
  const fix = (s: InterviewScope): InterviewScope => ({
    ...s,
    companyId: ref.companyId,
    companyName: s.companyName ?? ref.companyName,
    segment: ctxSegment ?? (ref.companyName ? companySegment({ companyName: ref.companyName, companyTags: ref.tags, country: s.country }) : s.segment),
  });
  return {
    ...n,
    scope: fix(n.scope),
    reports: n.reports.map((r) => ({ ...r, scope: fix(r.scope) })),
    questions: n.questions.map((q) => ({ ...q, scope: fix(q.scope) })),
    process: n.process ? { ...n.process, scope: fix(n.process.scope) } : null,
  };
}

async function saveResearch(repo: Repository, tenantId: string, n: NormalizedResearch): Promise<InterviewImportResult> {
  const now = new Date().toISOString();
  let reports = 0;
  for (const r of n.reports) {
    await repo.saveInterviewReport({ ...r, tenantId }); // never a shared row
    reports++;
  }
  // a summary with no individual loops behind it is kept as one report; with loops, they carry it
  if (n.process && !n.reports.length) {
    await repo.saveInterviewReport(processAsReport(n.process, tenantId, now));
    reports++;
  }
  let questions = 0;
  for (const q of n.questions) {
    await repo.saveInterviewQuestion({ ...q, tenantId });
    questions++;
  }
  return {
    kept: { reports, questions, process: !!n.process },
    rejected: n.rejected,
    unknowns: n.unknowns,
    scope: n.scope,
    ...(n.notes.length ? { notes: n.notes } : {}),
  };
}

/**
 * The posting's scope as defaults for a submission — without its company id: the submission
 * names its own company, which is attached afterwards only if it IS the posting's company.
 */
function defaultsFrom(scope: InterviewScope | null): Partial<InterviewScope> | undefined {
  if (!scope) return undefined;
  return { companyName: scope.companyName, archetype: scope.archetype, level: scope.level, country: scope.country, segment: scope.segment };
}

/** context a posting gives an import: its role / level / market, and its company when the submission is about it */
async function importContext(repo: Repository, postingId: string | null | undefined): Promise<{ posting: Posting | null; scope: InterviewScope | null }> {
  if (!postingId) return { posting: null, scope: null };
  const posting = await postingOr404(repo, postingId);
  return { posting, scope: await scopeOfPosting(repo, posting) };
}

async function refFor(repo: Repository, companyName: string | null, ctx: { posting: Posting | null; scope: InterviewScope | null }): Promise<CompanyRef> {
  if (ctx.posting && ctx.scope && companyName && sameCompany({ companyId: null, companyName }, { companyId: null, companyName: ctx.posting.companyName })) {
    const company = await repo.getCompany(ctx.posting.companyId).catch(() => null);
    return { companyId: company?.id ?? null, companyName: company?.name ?? ctx.posting.companyName, tags: company?.tags ?? [] };
  }
  return resolveCompany(repo, { company: companyName });
}

/**
 * Validate + store research an AI agent (or a pasted chatbot reply) produced. Items without an
 * http(s) source URL are rejected with a reason (agent / reported); everything kept is stored
 * under the caller's tenant — never as shared data.
 */
export async function importInterviewResearch(
  repo: Repository,
  tenantId: string,
  submission: unknown,
  opts: { basis?: "agent" | "user" | "reported"; postingId?: string | null } = {},
): Promise<InterviewImportResult> {
  await ensureTenant(repo, tenantId);
  const ctx = await importContext(repo, opts.postingId);
  const normalized = normalizeResearchSubmission(submission, { tenantId, basis: opts.basis ?? "agent", scope: defaultsFrom(ctx.scope) });
  if (!normalized.scope.companyName) return saveResearch(repo, tenantId, normalized); // nothing kept; the reasons say why
  const ref = await refFor(repo, normalized.scope.companyName, ctx);
  const sameAsPosting = !!ctx.posting && ref.companyId != null && ref.companyId === ctx.posting.companyId;
  return saveResearch(repo, tenantId, attachCompany(normalized, ref, sameAsPosting ? ctx.scope?.segment : undefined));
}

// ── pasted notes ──

function roundsFromAssisted(a: AssistedInterviewNotes): Array<Record<string, unknown>> {
  return a.rounds.map((r) => ({
    type: r.type,
    label: r.label,
    durationMin: r.durationMin,
    difficulty: r.difficulty,
    platform: r.platform,
    questions: r.questions.map((text) => ({ text })),
  }));
}

/**
 * Store pasted interview notes — your own loop (basis "user", the default) or someone else's
 * experience you read (basis "reported": needs the URL you copied it from). The heuristic
 * extractor always runs; with a real LLM provider an extract-only pass may segment free-form
 * text better, grounded so it can't add rounds or questions the notes don't contain.
 */
export async function addInterviewNotes(
  repo: Repository,
  tenantId: string,
  input: { postingId?: string | null; company?: string | null; role?: string | null; text: string; url?: string | null; basis?: "user" | "reported" },
  llm?: LlmProvider | null,
): Promise<InterviewImportResult> {
  await ensureTenant(repo, tenantId);
  const text = (input.text ?? "").trim();
  if (!text) throw new InterviewInputError("Paste the interview notes or experience text.");
  if (text.length > NOTES_MAX_CHARS) throw new InterviewInputError(`That's over ${NOTES_MAX_CHARS.toLocaleString("en-US")} characters — paste one interview experience at a time.`);
  const url = input.url?.trim() || null;
  if (url && !HTTP_URL_RE.test(url)) throw new InterviewInputError("The source link must be an http(s) URL.");
  const basis = input.basis ?? "user";
  if (basis === "reported" && !url) throw new InterviewInputError("Add the link you copied this from — someone else's experience is kept only with its source.");

  const ctx = await importContext(repo, input.postingId);
  const company = input.company?.trim() || ctx.posting?.companyName || "";
  if (!company) throw new InterviewInputError("Name the company (or add the notes from a job's page).");

  const heuristic = extractInterviewReportFromText(text);
  const assisted = llm && !isOfflineProvider(llm) ? await extractInterviewNotesAssisted(llm, text).catch(() => null) : null;

  // the reading that found more rounds wins; questions from both, near-duplicates once
  const useAssisted = !!assisted && assisted.rounds.length > (heuristic?.rounds.length ?? 0);
  const rounds: Array<Record<string, unknown>> = useAssisted
    ? roundsFromAssisted(assisted!)
    : (heuristic?.rounds ?? []).map((r, i) => ({
        ...r,
        questions: (heuristic?.questions ?? []).filter((q) => q.roundIndex === i).map((q) => ({ text: q.text, format: q.format, topics: q.topics })),
      }));
  const nested = new Set(rounds.flatMap((r) => ((r.questions as Array<{ text: string }> | undefined) ?? []).map((q) => q.text)));
  const loose: Array<{ text: string; roundType?: string; format?: string }> = [];
  const pushLoose = (q: { text: string; roundType?: string; format?: string }) => {
    if ([...nested].some((t) => similarQuestions(t, q.text)) || loose.some((l) => similarQuestions(l.text, q.text))) return;
    loose.push(q);
  };
  for (const q of heuristic?.questions ?? []) if (useAssisted || q.roundIndex == null) pushLoose({ text: q.text, roundType: q.roundType, format: q.format });
  for (const t of assisted?.questions ?? []) pushLoose({ text: t });
  if (!useAssisted) for (const r of assisted?.rounds ?? []) for (const t of r.questions) pushLoose({ text: t, roundType: r.type });

  const sources = url ? [{ url }] : [{ kind: "user", note: "your notes" }];
  const happenedAt = heuristic?.happenedAt ?? assisted?.date ?? null;
  const submission = {
    company,
    role: input.role ?? ctx.posting?.title ?? null,
    level: ctx.posting?.levelBand ?? null,
    country: ctx.scope?.country ?? null,
    reports: rounds.length
      ? [{ date: happenedAt, outcome: heuristic?.outcome ?? assisted?.outcome ?? "unknown", timelineWeeks: heuristic?.timelineWeeks ?? null, rounds, sources }]
      : [],
    questions: loose.map((q) => ({ ...q, sources, lastSeen: happenedAt })),
  };
  if (!rounds.length && !loose.length) {
    return {
      kept: { reports: 0, questions: 0, process: false },
      rejected: [{ item: "notes", reason: "found no rounds or questions — write rounds as 'Round 1: …' lines and one question per line (ending in '?' or starting 'Q:')" }],
      unknowns: [],
      scope: ctx.scope ?? companyScope({ companyId: null, companyName: company, tags: [] }, {}),
    };
  }

  const normalized = normalizeResearchSubmission(submission, { tenantId, basis, scope: defaultsFrom(ctx.scope) });
  // the same notes pasted again update the same row: key on the link, else on the text itself
  const keyed: NormalizedResearch = {
    ...normalized,
    reports: normalized.reports.map((r) => ({ ...r, sourceKey: url ?? `text:${sha256Hex(text.replace(/\s+/g, " "))}` })),
  };
  if (useAssisted && assisted?.dropped.length) {
    keyed.notes = [...keyed.notes, `The AI pass suggested ${assisted.dropped.length} thing${assisted.dropped.length > 1 ? "s" : ""} not in your notes — dropped.`];
  }
  if (heuristic?.warnings.length) keyed.notes = [...keyed.notes, ...heuristic.warnings];
  const ref = await refFor(repo, company, ctx);
  const sameAsPosting = !!ctx.posting && ref.companyId != null && ref.companyId === ctx.posting.companyId;
  return saveResearch(repo, tenantId, attachCompany(keyed, ref, sameAsPosting ? ctx.scope?.segment : undefined));
}

// ── question bank + deletes ──

/** Past questions for a job or company (+ optional round type), ranked for that scope. */
export async function listInterviewQuestionsFor(
  repo: Repository,
  tenantId: string,
  q: { postingId?: string | null; companyId?: string | null; company?: string | null; roundType?: string | null; limit?: number },
): Promise<InterviewQuestion[]> {
  await ensureTenant(repo, tenantId);
  let scope: InterviewScope;
  if (q.postingId) scope = await scopeOfPosting(repo, await postingOr404(repo, q.postingId));
  else {
    const ref = await resolveCompany(repo, q);
    if (!ref.companyName && !ref.companyId) throw new InterviewInputError("Name a company (or pick a job) to list its interview questions.");
    scope = companyScope(ref, {});
  }
  const rows = await repo.listInterviewQuestions(tenantId, { ...companyFilter(scope), roundType: q.roundType ?? null, limit: 500 });
  return rankQuestions(ownFirst(rows, tenantId), scope, { limit: q.limit ?? 50 });
}

/** Delete one of the caller's own reports / questions (shared rows and other tenants' are untouched). */
export async function deleteInterviewItem(repo: Repository, tenantId: string, kind: "report" | "question", id: string): Promise<void> {
  await ensureTenant(repo, tenantId);
  if (kind === "report") await repo.deleteInterviewReport(tenantId, id);
  else await repo.deleteInterviewQuestion(tenantId, id);
}

/** "Online assessment → DSA / coding → …" — the long-form sequence for CLI / MCP text output. */
export function describeRounds(p: InterviewProcess): string {
  return p.rounds.map((r) => `${ROUND_LABEL[r.type]}${r.durationMin ? ` (${r.durationMin} min)` : ""}`).join(" → ");
}
