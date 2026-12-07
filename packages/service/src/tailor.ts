import { createHash, randomUUID } from "node:crypto";
import type { Repository } from "@jobflow/db";
import { blankProfile } from "@jobflow/pipeline";
import {
  ProviderError,
  answerGeneric,
  answerQuestion,
  providerForTenant,
  isOfflineProvider,
  tailorResume,
  tailorResumeLatex,
  tailorResumeMarkdown,
  writeCoverLetter,
  type LlmProvider,
  type ResumeVariants,
} from "@jobflow/llm";
import {
  lintResume,
  projectProfileForResume,
  selectKnowledge,
  type ConnectedContext,
  type Evidence,
  type Generation,
  type GenerationKind,
  type KnowledgeDoc,
  type KnowledgeSelection,
  type Posting,
  type Profile,
  type Resume,
  type ResumeLintResult,
  type TenantConfig,
} from "@jobflow/core";
import { ensureTenant } from "./tenant.js";

/**
 * Cache-aware, grounded generation (§4 "Customize"). Mirrors feed.ts — the web app
 * composes the repo + the @jobflow/llm generators (pipeline doesn't depend on llm, so
 * this lives here). Every draft is keyed by an `inputHash`: change your résumé, about,
 * skills, evidence, contact, the model, or the posting, and the draft reads as stale.
 */

/** Bump when the generators/prompts change, so drafts made by the old ones read as stale. */
export const PROMPT_VERSION = 3; // 3: knowledge base + wording rules in every draft; tailors may swap in KB/evidence work

/** kinds the tailoring UI drafts — "rerank" is the ranker's cached match write-up, not a draft */
export type DraftKind = Exclude<GenerationKind, "rerank">;

/** Drafts that are documents (not answers to a question). */
type DocKind = "resume" | "resume_latex" | "resume_md" | "cover_letter";
const DOC_KINDS: readonly DraftKind[] = ["resume", "resume_latex", "resume_md", "cover_letter"];

/** Canonical questions for the fixed kinds — kept stable so the cache slot is stable. */
export const KIND_QUESTION: Record<Exclude<DraftKind, "answer" | DocKind>, string> = {
  why_here: "Why do you want to work here?",
  interesting_problem: "Describe a unique or interesting problem you've solved, and how.",
  about_blurb: "Write a short 'about me' for a job application.",
};

export interface GenerateInput {
  postingId?: string | null;
  kind: DraftKind;
  /** optional base résumé id or slug (defaults to this job's winning résumé, else default résumé, else profile.masterResume). */
  baseResume?: string | null;
  /** free-form question (only for kind='answer'); otherwise the canonical one is used. */
  question?: string;
  /** cover letter only: the candidate's own "why this company" note. */
  note?: string;
  force?: boolean;
}

export interface GenerationDTO {
  postingId: string | null;
  baseResumeId: string | null;
  baseResumeSlug: string | null;
  kind: GenerationKind;
  prompt: string;
  /** for kind='resume', the parsed variants; otherwise null. */
  variants: ResumeVariants | null;
  /** the document / answer text; "" for kind='resume'. */
  text: string;
  /** cover letter: the note it was written from. */
  note: string;
  /** the provider that wrote it, or "builtin" (deterministic, untailored). */
  model: string;
  source: "llm" | "builtin";
  /** the user edited it after generation (regenerating replaces the edits). */
  edited: boolean;
  /** its inputs changed since it was made — regenerate to pick them up. */
  stale: boolean;
  /** non-fatal notes from this generation (only on a fresh draft). */
  warnings: string[];
  /** 1-page / bullet-length / keyword-coverage lint for résumé documents, else null */
  lint: ResumeLintResult | null;
  cached: boolean;
  createdAt: string;
}

/** Everything a draft depends on, loaded once per request. */
interface Inputs {
  /** the profile projected onto `baseResume` (its text, LaTeX, skills, targets) */
  profile: Profile;
  /** the stored profile, before any résumé projection */
  rawProfile: Profile;
  baseResume: Resume | null;
  resumesById: Map<string, Resume>;
  evidence: Evidence[];
  contexts: ConnectedContext[];
  knowledge: KnowledgeDoc[];
  config: TenantConfig | null;
  posting: Posting | null;
  llm: LlmProvider;
}

async function loadInputs(
  repo: Repository,
  tenantId: string,
  postingId: string | null,
  baseResumeRef?: string | null,
): Promise<Inputs> {
  const [rawProfile, resumes, evidence, config, contexts, knowledge, posting, matchList] = await Promise.all([
    repo.getProfile(tenantId).then((p) => p ?? blankProfile(tenantId)),
    repo.listResumes(tenantId),
    repo.listEvidence(tenantId),
    repo.getConfig(tenantId),
    repo.listContexts(tenantId),
    repo.listKnowledge(tenantId),
    postingId ? repo.getPosting(postingId) : Promise.resolve(null),
    postingId ? repo.listMatchesForPostings(tenantId, [postingId]) : Promise.resolve([]),
  ]);
  if (postingId && !posting) throw new ProviderError("That posting no longer exists.", postingId, 404);
  const resumesById = new Map(resumes.map((r) => [r.id, r]));
  let baseResume: Resume | null = null;
  if (baseResumeRef?.trim()) {
    const q = baseResumeRef.trim().toLowerCase();
    baseResume = resumes.find((r) => r.id === baseResumeRef.trim() || r.slug.toLowerCase() === q) ?? null;
    // an unknown base must not silently become the profile/default résumé
    if (!baseResume) throw new ProviderError(`There's no résumé "${baseResumeRef.trim()}".`, baseResumeRef, 404);
  } else if (resumes.length) {
    const winId = matchList[0]?.resumeId ?? null;
    baseResume = (winId ? resumesById.get(winId) : null) ?? resumes.find((r) => r.isDefault) ?? resumes[0] ?? null;
  }
  const llm = tenantProvider(config);
  return withBase({ profile: rawProfile, rawProfile, baseResume: null, resumesById, evidence, contexts, knowledge, config, posting, llm }, baseResume);
}

/** The same inputs, judged from another base résumé (null = the profile itself). */
function withBase(inp: Inputs, baseResume: Resume | null): Inputs {
  return { ...inp, baseResume, profile: baseResume ? projectProfileForResume(inp.rawProfile, baseResume) : inp.rawProfile };
}

/**
 * May a tenant without its own key use the operator's env-configured model? Yes on a
 * single-user install (it's the same person); on a multi-user instance only when the
 * operator opts in (JOBFLOW_OPERATOR_LLM=shared), since it spends the operator's money.
 */
export function operatorLlmAllowed(): boolean {
  const v = process.env.JOBFLOW_OPERATOR_LLM;
  if (v === "shared") return true;
  if (v === "off") return false;
  return process.env.JOBFLOW_AUTH !== "password";
}

/** The generation provider for a tenant's config (their key/model first). */
export function tenantProvider(config: TenantConfig | null): LlmProvider {
  const fallback = operatorLlmAllowed();
  // "echo" in a stored config historically meant "use the default" — keep that when the
  // operator's model may be used, so existing single-user installs keep their env provider
  const cfg = config && fallback && config.llmChoice === "echo" ? { ...config, llmChoice: "" } : config;
  return providerForTenant(cfg, { operatorFallback: fallback });
}

/** Resolve the slot prompt for a kind (free-form answers carry their own question). */
function slotPrompt(kind: DraftKind, question?: string): string {
  if (kind === "answer") return (question ?? "").trim();
  if (DOC_KINDS.includes(kind)) return "";
  return KIND_QUESTION[kind as keyof typeof KIND_QUESTION];
}

/** Stable fingerprint of everything the draft depends on (§ cache invalidation). */
function inputHash({ profile, baseResume, evidence, contexts, knowledge, config, posting, llm }: Inputs, kind: GenerationKind, prompt: string, note: string): string {
  const { resumePath: _file, ...contact } = profile.prefs.contact;
  const payload = JSON.stringify({
    v: PROMPT_VERSION,
    baseResumeId: baseResume?.id ?? null,
    resume: profile.masterResume,
    latex: profile.resumeLatex,
    about: profile.aboutText,
    stack: [...profile.prefs.stackProfile].sort(),
    yoe: profile.yoe,
    level: profile.levelBand,
    contact,
    evidence: evidence.map((e) => [e.project, e.headline, e.detail, e.metric ?? "", [...e.tags].sort().join(",")].join("|")).sort(),
    contexts: contexts
      .filter((c) => c.enabled)
      .map((c) => `${c.source}:${new Date(c.syncedAt as string | Date).getTime()}:${c.content.length}`)
      .sort(),
    // any edit to an enabled doc marks drafts stale (the selection is a pure function of these)
    knowledge: knowledge
      .filter((d) => d.enabled)
      .map((d) => `${d.id}:${d.kind}:${createHash("sha256").update(JSON.stringify([d.title, d.body])).digest("hex").slice(0, 16)}`)
      .sort(),
    posting: posting ? { t: posting.title, s: [...posting.jdSkills].sort(), jd: posting.jdText } : null,
    kind,
    prompt,
    note,
    model: `${llm.name}:${config?.llmModel || process.env.LLM_MODEL_STRONG || ""}`,
  });
  return createHash("sha256").update(payload).digest("hex");
}

const EDITED = "+edited";

function parseLetter(content: string): { text: string; note: string } {
  try {
    const v = JSON.parse(content) as { text?: string; note?: string };
    return { text: v.text ?? "", note: v.note ?? "" };
  } catch {
    return { text: content, note: "" };
  }
}

function safeVariants(content: string): ResumeVariants | null {
  try {
    return JSON.parse(content) as ResumeVariants;
  } catch {
    return null;
  }
}

function toDTO(
  g: Generation,
  extra: { cached: boolean; stale: boolean; warnings?: string[]; baseResumeSlug?: string | null; jdSkills?: readonly string[] },
): GenerationDTO {
  const edited = g.model.endsWith(EDITED);
  const model = edited ? g.model.slice(0, -EDITED.length) : g.model;
  const letter = g.kind === "cover_letter" ? parseLetter(g.content) : null;
  const text = g.kind === "resume" ? "" : letter ? letter.text : g.content;
  const lint =
    (g.kind === "resume_md" || g.kind === "resume_latex") && text.trim()
      ? lintResume(text, { jdSkills: extra.jdSkills })
      : null;
  return {
    postingId: g.postingId,
    baseResumeId: g.baseResumeId ?? null,
    baseResumeSlug: extra.baseResumeSlug ?? null,
    kind: g.kind,
    prompt: g.prompt,
    variants: g.kind === "resume" ? safeVariants(g.content) : null,
    text,
    note: letter?.note ?? "",
    model,
    // "echo" rows predate the builtin label — they were deterministic too
    source: model === "builtin" || model === "echo" ? "builtin" : "llm",
    edited,
    stale: extra.stale,
    warnings: extra.warnings ?? [],
    lint,
    cached: extra.cached,
    createdAt: new Date(g.createdAt as string | Date).toISOString(),
  };
}

/** Echo text saved by the old answer path is the prompt echoed back — never a draft. */
function isEchoJunk(g: Generation): boolean {
  return g.content.startsWith("[echo:");
}

/** Generate (or return cached) a draft for the given slot. */
export async function generateTailored(repo: Repository, tenantId: string, input: GenerateInput): Promise<GenerationDTO> {
  await ensureTenant(repo, tenantId);
  const postingId = input.postingId ?? null;
  const inp = await loadInputs(repo, tenantId, postingId, input.baseResume);
  const prompt = slotPrompt(input.kind, input.question);
  const note = input.kind === "cover_letter" ? (input.note ?? "").trim() : "";
  const hash = inputHash(inp, input.kind, prompt, note);
  const baseResumeSlug = inp.baseResume?.slug ?? null;
  const jdSkills = inp.posting?.jdSkills;

  // cache hit: this base résumé's slot exists and its inputs haven't changed (drafts are kept
  // per base, so trying another base and coming back finds the first draft still there)
  if (!input.force) {
    const existing = await repo.getGeneration(tenantId, postingId, input.kind, prompt, inp.baseResume?.id ?? null);
    if (existing && existing.inputHash === hash && !isEchoJunk(existing)) {
      const slug = existing.baseResumeId ? (inp.resumesById.get(existing.baseResumeId)?.slug ?? baseResumeSlug) : null;
      return toDTO(existing, { cached: true, stale: false, baseResumeSlug: slug, jdSkills });
    }
  }

  const out = await runGenerator(input.kind, prompt, note, inp);
  const saved = await repo.saveGeneration({
    id: randomUUID(),
    tenantId: tenantId,
    postingId,
    baseResumeId: inp.baseResume?.id ?? null,
    kind: input.kind,
    prompt,
    content: out.content,
    model: out.source === "builtin" ? "builtin" : inp.llm.name,
    inputHash: hash,
    createdAt: new Date(),
  });
  return toDTO(saved, { cached: false, stale: false, warnings: out.warnings, baseResumeSlug, jdSkills });
}

/** What a draft gets from the knowledge base: chunks matched to the role (or the question). */
export function draftKnowledge(docs: KnowledgeDoc[], posting: Posting | null, question: string): KnowledgeSelection {
  return selectKnowledge(docs, posting ? { skills: posting.jdSkills, text: `${posting.title} ${question}` } : { skills: [], text: question });
}

const NEEDS_MODEL =
  "This needs a generation model — the offline echo stub can't write prose. Set one in Settings › Generation model.";

async function runGenerator(
  kind: DraftKind,
  prompt: string,
  note: string,
  { llm, profile, evidence, posting, contexts, knowledge: docs }: Inputs,
): Promise<{ content: string; source: "llm" | "builtin"; warnings: string[] }> {
  const offline = isOfflineProvider(llm);
  const knowledge = draftKnowledge(docs, posting, prompt);
  if (DOC_KINDS.includes(kind) && !posting) throw new ProviderError("Tailoring needs a posting.", kind, 400);
  if (kind === "resume") {
    const variants = await tailorResume(llm, profile, evidence, posting!, contexts, knowledge);
    return { content: JSON.stringify(variants), source: offline ? "builtin" : "llm", warnings: [] };
  }
  if (kind === "resume_latex" || kind === "resume_md") {
    const gen = kind === "resume_latex" ? tailorResumeLatex : tailorResumeMarkdown;
    const doc = await gen(llm, profile, evidence, posting!, contexts, knowledge);
    return { content: doc.text, source: doc.source, warnings: doc.warnings };
  }
  // prose: the echo stub would only parrot the prompt back — refuse rather than save
  // something that could end up typed into a real application form
  if (offline) throw new ProviderError(NEEDS_MODEL, "", 400);
  if (kind === "cover_letter") {
    const text = await writeCoverLetter(llm, profile, evidence, posting!, contexts, note, knowledge);
    return { content: JSON.stringify({ text, note }), source: "llm", warnings: [] };
  }
  // posting-specific questions go through answerQuestion; generic ones through answerGeneric
  const text =
    posting && kind !== "about_blurb"
      ? await answerQuestion(llm, profile, evidence, posting, prompt, contexts, knowledge)
      : await answerGeneric(llm, profile, evidence, prompt, contexts, knowledge);
  return { content: text, source: "llm", warnings: [] };
}

/**
 * Save the user's edit of a draft in place. The input hash is kept, so the draft still
 * reads as current until its inputs change; it's marked edited so the UI can warn
 * before a regenerate replaces it.
 */
export async function saveEditedDraft(
  repo: Repository,
  tenantId: string,
  input: {
    postingId: string | null;
    kind: DraftKind;
    question?: string;
    text: string;
    /** which base résumé's draft (id or slug; null = the profile-based one); omitted = the newest draft in the slot */
    baseResume?: string | null;
  },
): Promise<GenerationDTO> {
  if (input.kind === "resume") throw new ProviderError("Bullet variants aren't edited as text.", "", 400);
  await ensureTenant(repo, tenantId);
  let baseId: string | null | undefined;
  let baseSlug: string | null = null;
  if (input.baseResume === null) baseId = null;
  else if (input.baseResume?.trim()) {
    const ref = input.baseResume.trim();
    const r = (await repo.getResumeBySlug(tenantId, ref)) ?? (await repo.getResume(tenantId, ref));
    if (!r) throw new ProviderError(`There's no résumé "${ref}".`, ref, 404);
    baseId = r.id;
    baseSlug = r.slug;
  }
  const existing = await repo.getGeneration(tenantId, input.postingId, input.kind, slotPrompt(input.kind, input.question), baseId);
  if (!existing) throw new ProviderError("There's no draft to save yet — generate one first.", "", 404);
  if (existing.baseResumeId && !baseSlug) baseSlug = (await repo.getResume(tenantId, existing.baseResumeId))?.slug ?? null;
  const content = input.kind === "cover_letter" ? JSON.stringify({ text: input.text, note: parseLetter(existing.content).note }) : input.text;
  const model = existing.model.endsWith(EDITED) ? existing.model : existing.model + EDITED;
  // the edit stays in the draft's own base slot (saveGeneration keys on existing.baseResumeId)
  const saved = await repo.saveGeneration({ ...existing, content, model });
  return toDTO(saved, { cached: true, stale: false, baseResumeSlug: baseSlug });
}

/** Cached drafts for a posting (or generic when postingId is null/omitted) — for the UI.
 *  There may be one per base résumé. For one posting, each draft also says whether its inputs
 *  have changed since — judged against ITS OWN base résumé, never the job's current winner. */
export async function listTailored(repo: Repository, tenantId: string, postingId?: string | null): Promise<GenerationDTO[]> {
  await ensureTenant(repo, tenantId);
  const rows = (await repo.listGenerations(tenantId, postingId)).filter((g) => g.kind !== "rerank" && !isEchoJunk(g));
  const inp = typeof postingId === "string" ? await loadInputs(repo, tenantId, postingId).catch(() => null) : null;
  const resumesById = inp?.resumesById ?? new Map((await repo.listResumes(tenantId)).map((r) => [r.id, r]));
  return rows.map((g) => {
    const base = g.baseResumeId ? (resumesById.get(g.baseResumeId) ?? null) : null;
    const note = g.kind === "cover_letter" ? parseLetter(g.content).note : "";
    // a base résumé that no longer exists can't vouch for the draft: stale
    const stale = inp ? (g.baseResumeId && !base ? true : inputHash(withBase(inp, base), g.kind, g.prompt, note) !== g.inputHash) : false;
    return toDTO(g, { cached: true, baseResumeSlug: base?.slug ?? null, jdSkills: inp?.posting?.jdSkills, stale });
  });
}

/** Force-refresh: drop cached drafts (all, or one posting's). */
export async function clearTailored(repo: Repository, tenantId: string, postingId?: string | null): Promise<number> {
  await ensureTenant(repo, tenantId);
  return repo.clearGenerations(tenantId, postingId === undefined ? undefined : { postingId });
}
