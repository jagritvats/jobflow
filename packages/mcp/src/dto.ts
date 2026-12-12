import { z } from "zod";
import { ResumeAdviceAction } from "@jobflow/core";
import type { FeedCard } from "@jobflow/service";

/**
 * The shapes agents get back (MCP `outputSchema` + `structuredContent`), built from the
 * same FeedCard DTO the web app and the CLI render — so an agent, the terminal and the UI
 * never disagree about a role. Honesty rules carry over: a score is null when nothing was
 * scored (no profile yet), and modelled pay is always labelled an estimate.
 */

export const PayOut = z
  .object({
    label: z.string().describe('e.g. "₹30L–₹45L" or "$170k–$210k"'),
    kind: z.enum(["stated", "estimate"]).describe("stated = written in the posting; estimate = JobFlow's model, NOT stated by the employer"),
    confidence: z.string().describe("stated: parse confidence (low/medium/high); estimate: low/medium/high"),
    confidenceScore: z.number().nullable().describe("estimates only, 0..1"),
    basis: z.string().nullable().describe("estimates only: what the estimate rests on"),
  })
  .describe("Pay. Never present an estimate as what the employer offers.");

export const BestResumeOut = z
  .object({
    slug: z.string(),
    name: z.string(),
    score: z.number(),
    scores: z.record(z.number()).describe("every base résumé's score for this job, by slug"),
    action: ResumeAdviceAction.nullable().describe(
      "use_as_is = send the winning résumé as it is; tailor = it misses skills the user's OTHER material has (tailoring may pull them in); gap = the job asks for skills absent from all their material; close_call = the top two résumés are within a few points (runnerUp) — either is a fair pick",
    ),
    advice: z.string().nullable(),
    runnerUp: z.object({ slug: z.string(), score: z.number() }).nullable().optional().describe("the second-best résumé when it is within a few points"),
    addableSkills: z.array(z.string()).optional(),
    missingSkills: z.array(z.string()).optional(),
  })
  .describe("winning base résumé, per-résumé score map, and honest use_as_is/tailor/gap/close_call advice (present in multi-résumé mode)");

export const JobSummaryOut = z.object({
  id: z.string().describe("posting id — pass it (or a unique prefix of ≥ 4 characters) to get_job, track_application, prepare_application, draft_document"),
  title: z.string(),
  company: z.string(),
  location: z.string().describe('the card\'s plain-language location, e.g. "Remote · worldwide", "Remote · Canada only", "Hybrid · München, Germany", "Onsite · Bengaluru, India + Singapore"'),
  places: z.array(z.string()).describe("every place the posting names, primary first"),
  workMode: z.string().describe("remote | hybrid | onsite | unknown"),
  remoteGeo: z.string().describe("where a remote role may be done from (worldwide, us_only, eu_only, india_ok, country_only = residents of `country` only, …)"),
  score: z.number().nullable().describe("0–100 fit against the user's profile; null when unscored (no profile yet)"),
  fitNote: z.string().nullable().describe("the stack-fit note (what overlaps / what's missing)"),
  levelNote: z.string().nullable().describe("seniority / experience note"),
  redFlags: z.array(z.string()).describe("honest caveats from the scorer — cite these, don't hide them"),
  experience: z.object({ min: z.number().nullable(), max: z.number().nullable(), fit: z.enum(["ok", "stretch", "far"]).nullable() }),
  pay: PayOut.nullable(),
  ageDays: z.number().describe("days since the source posted it (else since JobFlow first saw it)"),
  source: z.string(),
  atsDirect: z.boolean().describe("true = straight from the employer's ATS board; false = an aggregator"),
  skills: z.array(z.string()),
  presets: z.array(z.string()).describe("discovery-preset tags: india, us, eu-uk, global-remote"),
  applyUrl: z.string().nullable(),
  applied: z.boolean().describe("the user already applied to this company+role"),
  agency: z.boolean().describe("posted by a staffing agency / third-party recruiter, not the employer — tell the user"),
  workable: z.boolean().nullable().describe("workable for the user (an office in their home country or a market, or remote open to where they live); null = can't tell"),
  alsoPostedFor: z
    .array(z.object({ id: z.string(), place: z.string() }))
    .describe("the same role posted by the same company for other countries (separate reqs, folded under this one); get_job reads each"),
  bestResume: BestResumeOut.optional(),
});
export type JobSummary = z.infer<typeof JobSummaryOut>;

/** the card's own plain-language location line — the same words the web and the CLI show */
export function locationLabel(c: Pick<FeedCard, "location">): string {
  return c.location.label || "Location not stated";
}

export function payOf(c: FeedCard): JobSummary["pay"] {
  if (!c.comp) return null;
  return {
    label: c.comp.label,
    kind: c.comp.estimate ? "estimate" : "stated",
    confidence: c.comp.confidence,
    confidenceScore: c.comp.confidenceScore,
    basis: c.comp.basis,
  };
}

export function payText(p: JobSummary["pay"]): string | null {
  if (!p) return null;
  if (p.kind === "estimate") return `${p.label} (JobFlow estimate${p.confidenceScore != null ? `, ${Math.round(p.confidenceScore * 100)}% confidence` : ""} — not stated)`;
  return `${p.label} (stated)`;
}

export function summarize(c: FeedCard, scored: boolean): JobSummary {
  return {
    id: c.id,
    title: c.title,
    company: c.company,
    location: locationLabel(c),
    places: c.location.places,
    workMode: c.location.mode,
    remoteGeo: c.location.remoteGeo,
    score: scored ? c.score : null,
    fitNote: c.stackNote,
    levelNote: c.levelNote,
    redFlags: c.redFlags,
    experience: c.experience,
    pay: payOf(c),
    ageDays: c.ageDays,
    source: c.source,
    atsDirect: c.atsDirect,
    skills: c.skills,
    presets: c.presets ?? [],
    applyUrl: c.applyUrl,
    applied: c.applied,
    agency: c.agency,
    workable: c.workable,
    alsoPostedFor: (c.siblings ?? []).map((x) => ({ id: x.id, place: x.place })),
    ...(scored && c.bestResume
      ? {
          bestResume: {
            slug: c.bestResume.slug,
            name: c.bestResume.name,
            score: c.bestResume.score,
            scores: c.bestResume.scores,
            action: c.bestResume.advice?.action ?? null,
            advice: c.bestResume.advice?.summary ?? null,
            ...(c.bestResume.advice
              ? {
                  runnerUp: c.bestResume.advice.runnerUp ? { slug: c.bestResume.advice.runnerUp.slug, score: c.bestResume.advice.runnerUp.score } : null,
                  addableSkills: c.bestResume.advice.addableSkills,
                  missingSkills: c.bestResume.advice.missingSkills,
                }
              : {}),
          },
        }
      : {}),
  };
}

/** One job as a few lines of text (the human-readable half of a tool result). */
export function jobLines(j: JobSummary, i?: number): string {
  const head = `${i != null ? `${i}. ` : ""}${j.score != null ? `[${j.score}] ` : ""}${j.title} · ${j.company} · ${j.location}`;
  const meta = [
    payText(j.pay),
    j.ageDays <= 0 ? "today" : `${j.ageDays}d old`,
    j.source + (j.atsDirect ? "" : " (aggregator)"),
    j.agency ? "staffing agency, not the employer" : null,
    experienceText(j.experience),
    j.presets.length ? j.presets.map((p) => `#${p}`).join(" ") : null,
    j.applied ? "already applied" : null,
  ].filter(Boolean);
  const lines = [head, `   ${meta.join(" · ")}`];
  if (j.bestResume) lines.push(`   resume: ${resumePick(j.bestResume)}${j.bestResume.advice ? ` — ${j.bestResume.advice}` : ""}`);
  if (j.fitNote) lines.push(`   fit: ${j.fitNote}`);
  if (j.alsoPostedFor.length) lines.push(`   also posted for: ${j.alsoPostedFor.map((x) => `${x.place} (${x.id})`).join(", ")}`);
  if (j.levelNote) lines.push(`   level: ${j.levelNote}`);
  if (j.redFlags.length) lines.push(`   watch: ${j.redFlags.join(" · ")}`);
  lines.push(`   id: ${j.id}`);
  return lines.join("\n");
}

/** "best ai", or "close call: ai or backend" when the top two résumés are within a few points */
export function resumePick(b: NonNullable<JobSummary["bestResume"]>): string {
  return b.action === "close_call" && b.runnerUp ? `close call: ${b.slug} or ${b.runnerUp.slug}` : `best ${b.slug}`;
}

/** "asks 3–5 yrs", "asks 4 yrs (stretch)" — null when the posting states none */
export function experienceText(e: JobSummary["experience"]): string | null {
  if (e.min == null && e.max == null) return null;
  const range = e.min != null && e.max != null ? (e.min === e.max ? `${e.min}` : `${e.min}–${e.max}`) : e.min != null ? `${e.min}+` : `up to ${e.max}`;
  return `asks ${range} yrs${e.fit && e.fit !== "ok" ? ` (${e.fit})` : ""}`;
}

export function hiddenText(hidden: Record<string, number> | undefined, total: number | undefined, what: string): string | null {
  if (!total) return null;
  const parts = Object.entries(hidden ?? {})
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${k} ${n}`);
  return `${what} hid ${total} (${parts.join(", ")}) — a view only hides, it never changes a score.`;
}

/** Dates → ISO strings, undefined dropped: structuredContent must be plain JSON. */
export function plain<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export const HiddenOut = z.record(z.number()).describe("per reason: how many results the query/view hid (never silent)");

// ── interview research ──
// Prep information, never a ranking signal (invariant #4). Every process and question names
// its basis in plain words, and a guess (the segment prior) always says it's a guess.

const ROUND_NAME: Record<string, string> = {
  recruiter_screen: "Recruiter screen",
  resume_walkthrough: "Résumé walkthrough",
  online_assessment: "Online assessment",
  dsa: "Data structures & algorithms",
  machine_coding: "Machine coding",
  lld: "Low-level design",
  system_design: "System design",
  ai_system_design: "AI system design",
  ai_assisted_coding: "AI-assisted coding",
  take_home: "Take-home",
  pair_programming: "Pair programming",
  domain_deep_dive: "Domain deep dive",
  project_deep_dive: "Project deep dive",
  behavioral: "Behavioural",
  hiring_manager: "Hiring manager",
  founder_cto: "Founder / CTO",
  bar_raiser: "Bar raiser",
  hr_offer: "HR / offer",
  presentation: "Presentation",
  reference_check: "Reference check",
  other: "Other",
};
export const roundName = (t: string): string => ROUND_NAME[t] ?? t.replace(/_/g, " ");

const BASIS_DESC =
  "where it comes from: stated (the job description lists the steps) | user (the user's own loop) | reported (other candidates' reports) | agent (researched by an AI agent, every claim sourced) | first_party (the company's own hiring page) | guess (the typical loop for this kind of company — NOT company data; say so)";

/** "stated in the JD", "GUESS — typical for product startups, not company data" */
export function basisLabel(basis: string, reportCount = 0, segment?: string | null): string {
  switch (basis) {
    case "stated":
      return "stated in the job description";
    case "user":
      return "the user's own loop";
    case "reported":
      return `reported by ${reportCount || "some"} candidate${reportCount === 1 ? "" : "s"}`;
    case "agent":
      return "researched by an AI agent (sourced)";
    case "first_party":
      return "the company's own hiring page";
    default:
      return `GUESS — typical for ${segment && segment !== "unknown" ? segment.replace(/_/g, " ") : "this kind of company"}, not company data`;
  }
}

export const InterviewSourceOut = z.object({
  kind: z.string().describe("jd | company_page | ambitionbox | glassdoor | leetcode | gfg | reddit | blind | web | user | agent | prior"),
  url: z.string().nullable(),
  fetchedAt: z.string().nullable(),
  note: z.string().nullable(),
});

export const InterviewRoundOut = z.object({
  type: z.string().describe("round type, e.g. online_assessment, dsa, machine_coding, lld, system_design, behavioral, hiring_manager"),
  name: z.string().describe("the round type in words"),
  label: z.string().nullable().describe("the source's own label for the round"),
  format: z.string().nullable(),
  durationMin: z.number().nullable(),
  difficulty: z.number().nullable().describe("1 (easy) … 5 (hard), when a source gives one"),
  topics: z.array(z.string()),
  platform: z.string().nullable().describe("online assessments: the platform, e.g. HackerRank"),
  questionCount: z.number().nullable(),
  quote: z.string().nullable().describe("a short quote from the JD / company page naming this round"),
  notes: z.string().nullable(),
});

export const InterviewProcessOut = z.object({
  basis: z.string().describe(BASIS_DESC),
  basisLabel: z.string().describe("the basis in plain words — relay it with the process"),
  totalRounds: z.number(),
  rounds: z.array(InterviewRoundOut),
  timelineWeeks: z.number().nullable(),
  confidence: z.number().describe("0–1: how likely the user's loop looks like this"),
  reportCount: z.number(),
  observedFrom: z.string().nullable(),
  observedTo: z.string().nullable(),
  sources: z.array(InterviewSourceOut),
});

export const InterviewQuestionOut = z.object({
  id: z.string(),
  text: z.string().describe("paraphrased, never a copied write-up"),
  roundType: z.string(),
  format: z.string(),
  level: z.string().nullable(),
  difficulty: z.number().nullable(),
  seenCount: z.number(),
  lastSeen: z.string().nullable(),
  basis: z.string(),
  own: z.boolean().describe("the user's own (private) item — they can delete it with `jobflow interview rm question <id>`"),
  approach: z.string().nullable().describe("an outline, labelled by basis — not a copied answer"),
  sources: z.array(InterviewSourceOut),
});

export const InterviewOutlookOut = {
  postingId: z.string().nullable(),
  scope: z.object({
    companyId: z.string().nullable(),
    companyName: z.string().nullable(),
    archetype: z.string().nullable(),
    level: z.string().nullable(),
    country: z.string().nullable(),
    segment: z.string().nullable(),
  }),
  best: InterviewProcessOut.describe("the best-supported process for this scope (falls back to the labelled guess)"),
  alternatives: z.array(InterviewProcessOut).describe("other accounts, weaker basis or other scopes"),
  onlineAssessment: InterviewRoundOut.nullable(),
  questions: z.array(z.object({ roundType: z.string(), roundName: z.string(), items: z.array(InterviewQuestionOut) })),
  gaps: z.array(z.string()).describe("what isn't known yet — research these, don't fill them in"),
  freshAt: z.string().nullable(),
};

export const InterviewImportOut = {
  kept: z.object({ reports: z.number(), questions: z.number(), process: z.boolean() }),
  rejected: z.array(z.object({ item: z.string(), reason: z.string() })).describe("what was dropped and why (no source URL, too long, unknown round type…)"),
  unknowns: z.array(z.string()),
};

const s = (v: unknown): string | null => (v == null || v === "" ? null : String(v));
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

interface RoundLike {
  type: string;
  label?: string | null;
  format?: string | null;
  durationMin?: number | null;
  difficulty?: number | null;
  topics?: string[];
  platform?: string | null;
  questionCount?: number | null;
  quote?: string | null;
  notes?: string | null;
}
interface SourceLike {
  kind: string;
  url?: string | null;
  fetchedAt?: string | Date | null;
  note?: string | null;
}
interface ProcessLike {
  basis: string;
  totalRounds: number;
  rounds: RoundLike[];
  timelineWeeks?: number | null;
  confidence?: number;
  reportCount?: number;
  observedFrom?: string | null;
  observedTo?: string | null;
  sources?: SourceLike[];
  scope?: { segment?: string | null } | null;
}
interface QuestionLike {
  id: string;
  tenantId?: string | null;
  text: string;
  roundType: string;
  format?: string;
  level?: string | null;
  difficulty?: number | null;
  seenCount?: number;
  lastSeen?: string | Date | null;
  basis: string;
  approach?: string | null;
  sources?: SourceLike[];
}
export interface OutlookLike {
  postingId: string | null;
  scope: { companyId?: string | null; companyName?: string | null; archetype?: string | null; level?: string | null; country?: string | null; segment?: string | null };
  best: ProcessLike;
  alternatives: ProcessLike[];
  onlineAssessment: RoundLike | null;
  questions: Array<{ roundType: string; items: QuestionLike[] }>;
  gaps: string[];
  freshAt: string | Date | null;
}

const isoOrNull = (d: unknown): string | null => {
  if (d == null || d === "") return null;
  const t = new Date(d as string | Date);
  return Number.isNaN(t.getTime()) ? String(d) : t.toISOString();
};

function sourceOut(x: SourceLike): z.infer<typeof InterviewSourceOut> {
  return { kind: String(x.kind), url: s(x.url), fetchedAt: isoOrNull(x.fetchedAt), note: s(x.note) };
}
function roundOut(r: RoundLike): z.infer<typeof InterviewRoundOut> {
  return {
    type: r.type,
    name: roundName(r.type),
    label: s(r.label),
    format: s(r.format),
    durationMin: num(r.durationMin),
    difficulty: num(r.difficulty),
    topics: r.topics ?? [],
    platform: s(r.platform),
    questionCount: num(r.questionCount),
    quote: s(r.quote),
    notes: s(r.notes),
  };
}
function processOut(p: ProcessLike): z.infer<typeof InterviewProcessOut> {
  return {
    basis: p.basis,
    basisLabel: basisLabel(p.basis, p.reportCount ?? 0, p.scope?.segment ?? null),
    totalRounds: p.totalRounds,
    rounds: p.rounds.map(roundOut),
    timelineWeeks: num(p.timelineWeeks),
    confidence: num(p.confidence) ?? 0,
    reportCount: p.reportCount ?? 0,
    observedFrom: s(p.observedFrom),
    observedTo: s(p.observedTo),
    sources: (p.sources ?? []).map(sourceOut),
  };
}

/** the service's InterviewOutlook → the MCP output shape (explicit, so the schema always holds) */
export function outlookOut(o: OutlookLike) {
  return {
    postingId: o.postingId ?? null,
    scope: {
      companyId: s(o.scope?.companyId),
      companyName: s(o.scope?.companyName),
      archetype: s(o.scope?.archetype),
      level: s(o.scope?.level),
      country: s(o.scope?.country),
      segment: s(o.scope?.segment),
    },
    best: processOut(o.best),
    alternatives: o.alternatives.map(processOut),
    onlineAssessment: o.onlineAssessment ? roundOut(o.onlineAssessment) : null,
    questions: o.questions.map((g) => ({
      roundType: g.roundType,
      roundName: roundName(g.roundType),
      items: g.items.map((q) => ({
        id: q.id,
        text: q.text,
        roundType: q.roundType,
        format: q.format ?? "other",
        level: s(q.level),
        difficulty: num(q.difficulty),
        seenCount: q.seenCount ?? 1,
        lastSeen: isoOrNull(q.lastSeen),
        basis: q.basis,
        own: q.tenantId != null,
        approach: s(q.approach),
        sources: (q.sources ?? []).map(sourceOut),
      })),
    })),
    gaps: o.gaps,
    freshAt: isoOrNull(o.freshAt),
  };
}

/** The outlook as text: the process with its basis, the OA, questions by round, the gaps. */
export function outlookText(o: ReturnType<typeof outlookOut>, title: string): string {
  const b = o.best;
  const exact = b.basis === "stated" || b.basis === "user";
  const lines = [
    `Interview · ${title}`,
    `${b.totalRounds ? `${exact ? "" : "~"}${b.totalRounds} rounds` : "rounds not known"} — ${b.basisLabel}${b.timelineWeeks ? ` · ~${b.timelineWeeks} weeks to offer` : ""}${b.basis !== "stated" && b.basis !== "guess" ? ` · confidence ${Math.round(b.confidence * 100)}%` : ""}${o.freshAt ? ` · checked ${o.freshAt.slice(0, 10)}` : ""}`,
    ...b.rounds.map(
      (r, i) =>
        `  ${i + 1}. ${r.name}${[r.label ? `"${r.label}"` : null, r.format, r.durationMin ? `${r.durationMin} min` : null, r.platform ? `on ${r.platform}` : null, r.topics.length ? `topics: ${r.topics.join(", ")}` : null]
          .filter(Boolean)
          .map((x) => ` · ${x}`)
          .join("")}`,
    ),
  ];
  if (b.sources.length) lines.push(`Sources: ${b.sources.slice(0, 6).map((x) => x.url ?? x.note ?? x.kind).join(" · ")}`);
  const oa = o.onlineAssessment;
  if (oa) lines.push(`Online assessment: ${[oa.platform ?? "platform unknown", oa.durationMin ? `${oa.durationMin} min` : "length unknown", oa.questionCount ? `${oa.questionCount} questions` : null].filter(Boolean).join(" · ")}`);
  const groups = o.questions.filter((g) => g.items.length);
  if (groups.length) {
    lines.push("Past questions (paraphrased):");
    for (const g of groups) {
      lines.push(`  ${g.roundName}:`);
      for (const q of g.items.slice(0, 8)) lines.push(`    - ${q.text} [${[q.level, q.seenCount > 1 ? `seen ×${q.seenCount}` : null, q.basis].filter(Boolean).join(" · ")}]${q.sources[0]?.url ? ` ${q.sources[0].url}` : ""}`);
    }
  }
  if (o.alternatives.length) lines.push(`Other accounts: ${o.alternatives.map((p) => `${p.basisLabel} (${p.totalRounds} rounds)`).join("; ")}`);
  if (o.gaps.length) lines.push(`Unknown: ${o.gaps.join("; ")}`);
  lines.push("Prep information only — it never changes a score. To research more: the research_interviews prompt, then save_interview_research.");
  return lines.join("\n");
}

interface ImportLike {
  kept: { reports: unknown; questions: unknown; process: boolean };
  rejected: Array<{ item: unknown; reason: string }>;
  unknowns: string[];
}
const countOf = (v: unknown) => (Array.isArray(v) ? v.length : Number(v) || 0);

function itemLabel(item: unknown): string {
  if (typeof item === "string") return item.slice(0, 160);
  if (item && typeof item === "object") {
    const o = item as Record<string, unknown>;
    for (const k of ["text", "label", "type", "roundType", "url"]) if (typeof o[k] === "string" && o[k]) return String(o[k]).slice(0, 160);
    try {
      return JSON.stringify(item).slice(0, 160);
    } catch {
      /* fall through */
    }
  }
  return "(item)";
}

/** the service's InterviewImportResult → the MCP output shape */
export function importOut(r: ImportLike) {
  return {
    kept: { reports: countOf(r.kept?.reports), questions: countOf(r.kept?.questions), process: !!r.kept?.process },
    rejected: (r.rejected ?? []).map((x) => ({ item: itemLabel(x.item), reason: String(x.reason) })),
    unknowns: r.unknowns ?? [],
  };
}

export function importText(r: ReturnType<typeof importOut>, label: string): string {
  const kept = [r.kept.process ? "the process" : null, r.kept.reports ? `${r.kept.reports} report(s)` : null, r.kept.questions ? `${r.kept.questions} question(s)` : null].filter(Boolean);
  const lines = [kept.length ? `Kept ${kept.join(", ")} — ${label}, private to the user.` : "Nothing was kept."];
  if (r.rejected.length) {
    lines.push(`Rejected ${r.rejected.length}:`);
    for (const x of r.rejected.slice(0, 20)) lines.push(`  - ${x.item} — ${x.reason}`);
    lines.push("Fix what you can (add the source URL, shorten or paraphrase) and send it again; don't fill gaps with guesses.");
  }
  if (r.unknowns.length) lines.push(`Unknown (shown to the user as gaps): ${r.unknowns.join("; ")}`);
  return lines.join("\n");
}
