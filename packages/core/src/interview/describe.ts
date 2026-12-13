import { SEGMENT_LABEL } from "./prior.js";
import type { CompanySegment, InterviewBasis, InterviewProcess, RoundType } from "./schema.js";

/**
 * Words every surface uses for rounds and provenance, so the web panel, the CLI and the MCP
 * answer say the same thing — and every display says its basis (plan §4 "Honesty").
 */

export const ROUND_LABEL: Record<RoundType, string> = {
  recruiter_screen: "Recruiter screen",
  resume_walkthrough: "Résumé walkthrough",
  online_assessment: "Online assessment",
  dsa: "DSA / coding",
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

/** compact labels for the card chip ("OA → DSA → LLD → HM") */
export const ROUND_SHORT: Record<RoundType, string> = {
  recruiter_screen: "Screen",
  resume_walkthrough: "Résumé",
  online_assessment: "OA",
  dsa: "DSA",
  machine_coding: "MC",
  lld: "LLD",
  system_design: "HLD",
  ai_system_design: "AI design",
  ai_assisted_coding: "AI coding",
  take_home: "Take-home",
  pair_programming: "Pairing",
  domain_deep_dive: "Deep dive",
  project_deep_dive: "Projects",
  behavioral: "Behavioural",
  hiring_manager: "HM",
  founder_cto: "Founder",
  bar_raiser: "Bar raiser",
  hr_offer: "HR",
  presentation: "Presentation",
  reference_check: "References",
  other: "Other",
};

export const BASIS_LABEL: Record<InterviewBasis, string> = {
  stated: "stated in the job description",
  user: "from your own loop",
  reported: "reported by candidates",
  agent: "researched (sourced)",
  first_party: "from the company's hiring page",
  guess: "typical for this kind of company — a guess",
};

/**
 * `BASIS_LABEL` with its detail, for text surfaces (CLI, MCP): "reported by 3 candidates",
 * "typical for product startups — a guess, not company data". A guess always says so.
 */
export function basisDetail(basis: InterviewBasis, opts: { reportCount?: number; segment?: CompanySegment | null } = {}): string {
  const n = opts.reportCount ?? 0;
  if (basis === "reported" && n > 0) return `reported by ${n} candidate${n === 1 ? "" : "s"}`;
  if (basis === "guess") {
    const seg = opts.segment && opts.segment !== "unknown" ? `typical for ${SEGMENT_LABEL[opts.segment]} — a guess` : BASIS_LABEL.guess;
    return `${seg}, not company data`;
  }
  return BASIS_LABEL[basis];
}

/** the card chip's data: cheap, serializable, never a score input (invariant #4) */
export interface InterviewChip {
  totalRounds: number;
  sequence: RoundType[];
  basis: InterviewBasis;
  reportCount: number;
}

export function interviewChip(p: InterviewProcess): InterviewChip {
  return { totalRounds: p.totalRounds, sequence: p.rounds.map((r) => r.type), basis: p.basis, reportCount: p.reportCount };
}

/**
 * One line for a process: "~6 rounds · OA → DSA → MC → HLD → HM → HR · typical for this kind of
 * company — a guess", or "… · reported by candidates (14, 2024–2025)".
 */
export function describeProcess(p: InterviewProcess, opts: { maxSteps?: number } = {}): string {
  const max = opts.maxSteps ?? 7;
  const seq = p.rounds.map((r) => ROUND_SHORT[r.type]);
  const steps = seq.length > max ? `${seq.slice(0, max).join(" → ")} → …` : seq.join(" → ");
  const years = [p.observedFrom, p.observedTo].map((d) => (d ? d.slice(0, 4) : null)).filter((y): y is string => !!y);
  const span = years.length ? (years[0] === years[years.length - 1] ? years[0] : `${years[0]}–${years[years.length - 1]}`) : null;
  const detail = p.reportCount > 0 || span ? ` (${[p.reportCount > 0 ? String(p.reportCount) : null, span].filter(Boolean).join(", ")})` : "";
  const count = p.basis === "stated" ? `${p.totalRounds} rounds` : `~${p.totalRounds} rounds`;
  return `${count} · ${steps} · ${BASIS_LABEL[p.basis]}${detail}`;
}
