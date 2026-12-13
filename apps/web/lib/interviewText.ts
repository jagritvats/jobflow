import { INTERVIEW_TOPICS, ROUND_LABEL, ROUND_SHORT, type CompanySegment, type InterviewBasis, type InterviewProcess, type RoundType } from "@jobflow/core";
import type { Tone } from "@/components/ui";

/**
 * Words for interview research, shared by the feed card chip, the job page panel and the
 * company page. Client-safe (no server imports). Every process the UI shows names its basis
 * in plain words, and a guess always reads as a guess (it gets the dashed "estimate" badge).
 * Round names are core's `ROUND_LABEL` / `ROUND_SHORT`, so the web, the CLI and MCP agree.
 */

const SEGMENT_LABEL: Record<CompanySegment, string> = {
  big_tech: "big tech",
  product_company: "product companies",
  product_startup: "product startups",
  it_services: "IT services",
  bank_finance: "banks & finance",
  global_capability_center: "global capability centres",
  unknown: "this kind of company",
};

/** "Online assessment", "Machine coding", … — the round's full name (core's words) */
export function roundLabel(t: RoundType | string): string {
  return ROUND_LABEL[t as RoundType] ?? t.replace(/_/g, " ");
}
/** "OA", "DSA", "HM" — the card chip's compact sequence */
export function roundShort(t: RoundType | string): string {
  return ROUND_SHORT[t as RoundType] ?? t.replace(/_/g, " ");
}

const TOPIC_LABEL = new Map<string, string>(INTERVIEW_TOPICS.map((t) => [t.id, t.label]));
export function topicLabel(id: string): string {
  return TOPIC_LABEL.get(id) ?? id.replace(/[_-]/g, " ");
}

export interface BasisBadge {
  text: string;
  tone: Tone;
  /** the dashed "modeled, not stated" treatment — guesses only */
  estimate: boolean;
  /** the "why" on hover */
  title: string;
}

/** The full badge for a process: what it rests on, in plain words. */
export function basisBadge(
  basis: InterviewBasis,
  opts: { reportCount?: number; segment?: CompanySegment | null } = {},
): BasisBadge {
  const n = opts.reportCount ?? 0;
  switch (basis) {
    case "stated":
      return { text: "Stated in the JD", tone: "good", estimate: false, title: "The job description itself lists these steps." };
    case "user":
      return { text: "Your loop", tone: "good", estimate: false, title: "From your own interviews with this company — private to you." };
    case "reported":
      return {
        text: n > 0 ? `Reported by ${n} candidate${n === 1 ? "" : "s"}` : "Reported by candidates",
        tone: "info",
        estimate: false,
        title: "Other candidates' accounts of their loops. Processes change, so check the dates.",
      };
    case "agent":
      return {
        text: "Researched (sourced)",
        tone: "info",
        estimate: false,
        title: "Found by your AI agent. Every claim carries a source link, so open the sources to check it.",
      };
    case "first_party":
      return { text: "Company's own page", tone: "info", estimate: false, title: "The company's own \"how we hire\" page." };
    case "guess":
    default:
      return {
        text: `Guess — typical for ${SEGMENT_LABEL[opts.segment ?? "unknown"] ?? SEGMENT_LABEL.unknown}`,
        tone: "neutral",
        estimate: true,
        title: "Not company data. This is the usual loop for this kind of company and role, so treat it as a starting point.",
      };
  }
}

/** the one basis word on a feed card chip */
function basisWord(basis: InterviewBasis, reportCount: number): string {
  switch (basis) {
    case "stated":
      return "from the JD";
    case "user":
      return "your loop";
    case "reported":
      return reportCount > 0 ? `reported ×${reportCount}` : "reported";
    case "agent":
      return "researched";
    case "first_party":
      return "company page";
    default:
      return "guess";
  }
}

/** what a feed card carries (FeedCard.interview) */
export interface InterviewChipSource {
  totalRounds: number;
  sequence: RoundType[];
  basis: InterviewBasis;
  reportCount: number;
}

/**
 * "~4 rounds · OA → DSA → LLD → HM · guess". Exact counts only when the JD or the user's
 * own loop says so; everything else is approximate ("~"). Long sequences are cut at five.
 */
export function interviewChip(iv: InterviewChipSource | null | undefined): { text: string; title: string; estimate: boolean } | null {
  if (!iv || iv.totalRounds <= 0) return null;
  const exact = iv.basis === "stated" || iv.basis === "user";
  const seq = iv.sequence.slice(0, 5).map(roundShort);
  const more = iv.sequence.length > 5 ? " → …" : "";
  const parts = [`${exact ? "" : "~"}${iv.totalRounds} round${iv.totalRounds === 1 ? "" : "s"}`, seq.length ? seq.join(" → ") + more : null, basisWord(iv.basis, iv.reportCount)];
  const badge = basisBadge(iv.basis, { reportCount: iv.reportCount });
  return {
    text: parts.filter(Boolean).join(" · "),
    title: `Interview process: ${iv.sequence.map(roundLabel).join(" → ") || `${iv.totalRounds} rounds`}. ${badge.title} Never affects the score.`,
    estimate: iv.basis === "guess",
  };
}

/** "read 3 days ago", "read 4 months ago" */
export function freshText(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  const days = Math.floor((Date.now() - t) / 86_400_000);
  if (days <= 0) return "checked today";
  if (days < 60) return `checked ${days} day${days === 1 ? "" : "s"} ago`;
  const months = Math.round(days / 30);
  if (months < 24) return `checked ${months} months ago`;
  return `checked ${Math.round(days / 365)} years ago`;
}

/** "Glassdoor", "the JD", or the link's host — a source's short name */
export function sourceName(s: InterviewProcess["sources"][number]): string {
  const KIND: Record<string, string> = {
    jd: "Job description",
    company_page: "Company page",
    ambitionbox: "AmbitionBox",
    glassdoor: "Glassdoor",
    leetcode: "LeetCode",
    gfg: "GeeksforGeeks",
    reddit: "Reddit",
    blind: "Blind",
    user: "You",
    agent: "Your agent",
    prior: "Typical loop",
  };
  if (s.kind === "web" || s.kind === "agent") {
    if (s.url) {
      try {
        return new URL(s.url).hostname.replace(/^www\./, "");
      } catch {
        /* fall through */
      }
    }
  }
  return KIND[s.kind] ?? s.kind;
}

/** "difficulty 3/5" */
export function difficultyText(d: number | null | undefined): string | null {
  if (d == null) return null;
  return `difficulty ${Math.round(d * 10) / 10}/5`;
}
