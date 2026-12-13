import { randomUUID } from "node:crypto";
import type { Repository } from "@jobflow/db";
import {
  PREP_PLAN_VERSION,
  buildPrepPlan,
  classifyCompanyType,
  dueDates,
  parsePrepItemId,
  prepInputHash,
  prepItemId,
  prepPlanMarkdown,
  prepTrackFor,
  selectKnowledge,
  type Posting,
  type PrepBudget,
  type PrepItemStatus,
  type PrepPlan,
  type PrepPlanInput,
  type PrepPlanRecord,
  type PrepTrack,
  type Resume,
} from "@jobflow/core";
import { getInterviewOutlook } from "./interview.js";
import { JobNotFoundError } from "./jobs.js";
import { ensureTenant } from "./tenant.js";

/**
 * Prep plans (plan §5, M4) — one API for the web prep page, `jobflow prep` and the MCP
 * `get_prep_plan` tool. The plan itself is core's deterministic `buildPrepPlan`; this layer
 * gathers its inputs for the CALLER's tenant (invariant #7), stores one plan per job, rebuilds
 * it when an input changes (keeping the status of every item that survives), and exports it.
 * Offline and model-free; prep information only — it never touches a score (invariant #4).
 */

/** a request that can't be answered as asked — HTTP 400 (404 for a missing item) */
export class PrepInputError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
  }
}

export const DEFAULT_PREP_BUDGET: PrepBudget = { kind: "preset", preset: "4h" };

export interface PrepProgress {
  done: number;
  skipped: number;
  total: number;
}

/** What every surface gets: the plan, the tenant's progress on it, and where it came from. */
export interface PrepPlanView {
  /** the stored plan's id; null for a plan built without saving (`persist: false`, nothing stored yet) */
  planId: string | null;
  postingId: string;
  /** false when this view was built in memory and not saved (`persist: false`) */
  stored: boolean;
  plan: PrepPlan;
  /** item id (`<kind>:<ref>`) → status; items without a row are `todo` */
  statuses: Record<string, PrepItemStatus>;
  progress: PrepProgress;
  /** true when this read built or rebuilt the plan (an input, the budget or the plan version changed) */
  rebuilt: boolean;
  updatedAt: string | null;
}

export interface GetPrepPlanOptions {
  /** a new budget; omitted = the stored plan's budget (4 h for a first build) */
  budget?: PrepBudget | null;
  /** a track override; omitted = the stored plan's track, else derived from the job */
  track?: PrepTrack | null;
  /** rebuild even when nothing changed */
  rebuild?: boolean;
  /**
   * false = never write: a stale or missing plan is built in memory and returned unsaved (with
   * the stored ticks applied) — for read-only callers like the MCP tool. Default true.
   */
  persist?: boolean;
  /** YYYY-MM-DD (tests); default: today on this machine */
  today?: string;
}

/** today on this machine, YYYY-MM-DD (local, not UTC: "the interview is tomorrow" is a local idea) */
export function localToday(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

async function postingOr404(repo: Repository, postingId: string): Promise<Posting> {
  const p = await repo.getPosting(postingId).catch(() => null);
  if (!p) throw new JobNotFoundError();
  return p;
}

/** Everything `buildPrepPlan` needs, loaded for this tenant. */
async function loadInput(repo: Repository, tenantId: string, posting: Posting, budget: PrepBudget, track: PrepTrack | null, today: string): Promise<PrepPlanInput> {
  const [outlook, profile, resumes, evidence, docs, matches, company] = await Promise.all([
    getInterviewOutlook(repo, tenantId, posting.id),
    repo.getProfile(tenantId),
    repo.listResumes(tenantId),
    repo.listEvidence(tenantId),
    repo.listKnowledge(tenantId),
    repo.listMatchesForPostings(tenantId, [posting.id]),
    repo.getCompany(posting.companyId).catch(() => null),
  ]);
  const match = matches[0] ?? null;
  // the WINNING résumé for this job (multi-résumé scoring), else the default, else the profile's text
  const byId = new Map(resumes.map((r) => [r.id, r]));
  const base: Resume | null = (match?.resumeId ? byId.get(match.resumeId) : undefined) ?? resumes.find((r) => r.isDefault) ?? resumes[0] ?? null;
  const resume: PrepPlanInput["resume"] = base
    ? { id: base.id, slug: base.slug, name: base.name, text: base.resumeText || profile?.masterResume || "", skills: base.skills.length ? base.skills : (profile?.prefs.stackProfile ?? []) }
    : profile?.masterResume?.trim()
      ? { id: null, slug: null, name: "Your profile résumé", text: profile.masterResume, skills: profile.prefs.stackProfile }
      : null;
  // the knowledge chunks bearing on this role and its stories (rules docs aren't material)
  const knowledge = selectKnowledge(docs, { skills: posting.jdSkills, text: `${posting.title} interview project story incident conflict led owned` }).chunks;
  const companyType = classifyCompanyType({
    companyName: posting.companyName,
    companyTags: company?.tags ?? null,
    source: posting.source,
    atsType: posting.atsType,
    title: posting.title,
    jdText: posting.jdText,
  }).type;
  return {
    posting: {
      id: posting.id,
      title: posting.title,
      companyName: posting.companyName,
      jdSkills: posting.jdSkills,
      requirements: posting.requirements,
      roleArchetype: posting.roleArchetype,
    },
    outlook,
    resume,
    evidence: evidence.map((e) => ({ id: e.id, project: e.project, headline: e.headline, detail: e.detail, metric: e.metric, tags: e.tags })),
    knowledge,
    declaredSkills: profile?.prefs.stackProfile ?? [],
    advice: match?.resumeAdvice ? { missingSkills: match.resumeAdvice.missingSkills, addableSkills: match.resumeAdvice.addableSkills } : null,
    budget,
    track: track ?? prepTrackFor({ companyType, archetype: posting.roleArchetype, title: posting.title }),
    today,
  };
}

function progressOf(plan: PrepPlan, statuses: Record<string, PrepItemStatus>): PrepProgress {
  let done = 0;
  let skipped = 0;
  for (const it of plan.items) {
    if (statuses[it.id] === "done") done++;
    else if (statuses[it.id] === "skipped") skipped++;
  }
  return { done, skipped, total: plan.items.length };
}

/** the stored ticks of a plan, as item id → status (todo rows left out); only ids `plan` lists */
async function statusesFor(repo: Repository, tenantId: string, planId: string, plan: PrepPlan): Promise<Record<string, PrepItemStatus>> {
  const ids = new Set(plan.items.map((it) => it.id));
  const statuses: Record<string, PrepItemStatus> = {};
  for (const r of await repo.listPrepItems(tenantId, planId)) {
    const id = prepItemId(r.kind, r.ref);
    if (r.status !== "todo" && ids.has(id)) statuses[id] = r.status;
  }
  return statuses;
}

async function viewOf(repo: Repository, tenantId: string, rec: PrepPlanRecord, rebuilt: boolean): Promise<PrepPlanView> {
  const statuses = await statusesFor(repo, tenantId, rec.id, rec.plan);
  return {
    planId: rec.id,
    postingId: rec.postingId,
    stored: true,
    plan: rec.plan,
    statuses,
    progress: progressOf(rec.plan, statuses),
    rebuilt,
    updatedAt: rec.updatedAt ?? null,
  };
}

/**
 * The prep plan for a job: the stored one when nothing it depends on changed, else a fresh
 * build (saved, with item statuses kept wherever the item id survives). A new budget or track
 * is a rebuild too.
 */
export async function getPrepPlan(repo: Repository, tenantId: string, postingId: string, opts: GetPrepPlanOptions = {}): Promise<PrepPlanView> {
  await ensureTenant(repo, tenantId);
  const posting = await postingOr404(repo, postingId);
  const stored = await repo.getPrepPlan(tenantId, posting.id);
  const budget = opts.budget ?? stored?.plan.budget ?? DEFAULT_PREP_BUDGET;
  const track = opts.track ?? stored?.plan.track ?? null;
  const input = await loadInput(repo, tenantId, posting, budget, track, opts.today ?? localToday());
  const hash = prepInputHash(input);
  if (stored && !opts.rebuild && stored.inputHash === hash && stored.plan.version === PREP_PLAN_VERSION) {
    return viewOf(repo, tenantId, stored, false);
  }
  const plan = buildPrepPlan(input);
  if (opts.persist === false) {
    // read-only: the fresh plan, unsaved, with whatever ticks the stored plan has for surviving items
    const statuses = stored ? await statusesFor(repo, tenantId, stored.id, plan) : {};
    return { planId: stored?.id ?? null, postingId: posting.id, stored: false, plan, statuses, progress: progressOf(plan, statuses), rebuilt: true, updatedAt: null };
  }
  const saved = await repo.savePrepPlan({
    id: stored?.id ?? randomUUID(),
    tenantId,
    postingId: posting.id,
    baseResumeId: input.resume?.id ?? null,
    budget: plan.budget.kind === "preset" ? plan.budget.preset : "date",
    interviewDate: plan.budget.kind === "date" ? plan.budget.date : null,
    plan,
    inputHash: hash,
  });
  const due = dueDates(plan.schedule);
  await repo.syncPrepItems(
    tenantId,
    saved.id,
    plan.items.map((it) => ({ kind: it.kind, ref: it.ref, due: due.get(it.id) ?? null })),
  );
  return viewOf(repo, tenantId, saved, true);
}

/** The stored plan as-is (no rebuild, no input loading), or null — for cheap reads like a badge. */
export async function peekPrepPlan(repo: Repository, tenantId: string, postingId: string): Promise<PrepPlanView | null> {
  const stored = await repo.getPrepPlan(tenantId, postingId);
  return stored ? viewOf(repo, tenantId, stored, false) : null;
}

/** Tick, start, skip or reset one item of the job's plan. The plan must exist and list the item. */
export async function setPrepItemStatus(
  repo: Repository,
  tenantId: string,
  postingId: string,
  itemId: string,
  status: PrepItemStatus,
): Promise<{ itemId: string; status: PrepItemStatus; progress: PrepProgress }> {
  const stored = await repo.getPrepPlan(tenantId, postingId);
  if (!stored) throw new PrepInputError("There's no prep plan for this job yet: open it first to build one.", 404);
  const parsed = parsePrepItemId(itemId);
  if (!parsed || !stored.plan.items.some((it) => it.id === itemId)) throw new PrepInputError("That item isn't in this job's prep plan (it may have changed when the plan was rebuilt).", 404);
  await repo.setPrepItemStatus(tenantId, stored.id, parsed.kind, parsed.ref, status);
  const view = await viewOf(repo, tenantId, stored, false);
  return { itemId, status, progress: view.progress };
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

/** The plan as one Markdown cram sheet (statuses as ticked boxes), with a file name to save it under. */
export async function exportPrepPlanMarkdown(
  repo: Repository,
  tenantId: string,
  postingId: string,
  opts: GetPrepPlanOptions = {},
): Promise<{ filename: string; markdown: string; view: PrepPlanView }> {
  const view = await getPrepPlan(repo, tenantId, postingId, opts);
  const name = [view.plan.companyName, view.plan.title].filter(Boolean).map((s) => slug(s!)).filter(Boolean).join("-") || "job";
  return { filename: `prep-${name}.md`, markdown: prepPlanMarkdown(view.plan, { statuses: view.statuses }), view };
}
