import { RoundType, type InterviewOutlook } from "./schema.js";
import { BASIS_LABEL, ROUND_LABEL } from "./describe.js";

/**
 * The instruction a user's own AI agent (MCP prompt `research_interviews`) or any chatbot
 * (copy-prompt → paste JSON back) follows to research a company's interviews (plan §4 "Agent
 * research contract"). It asks for structure + paraphrased questions with a URL on every claim;
 * `normalizeResearchSubmission` enforces the same rules on the way back in, so the prompt and
 * the validator must agree — change them together.
 */

/** The JSON shape a research reply must have (also shown in docs and the paste-JSON UI). */
export const INTERVIEW_RESEARCH_JSON_SHAPE = `{
  "company": "Company name",
  "role": "the role researched, e.g. Backend Engineer (or null)",
  "level": "e.g. SDE-2 / Senior (or null)",
  "country": "ISO-2 code of the office, e.g. IN (or null)",
  "summary": "2–4 plain sentences on how this company hires for this role (optional)",
  "process": {
    "rounds": [
      {
        "type": "one of the round types below",
        "label": "the round's name as sources call it, e.g. Machine Coding",
        "durationMin": 90,
        "format": "online | onsite | phone | video | async",
        "difficulty": 3,
        "platform": "HackerRank (online assessments only, else null)",
        "questionCount": 3,
        "notes": "what this round tests, in your own words (≤ 500 chars)"
      }
    ],
    "timelineWeeks": 4,
    "sources": [{ "url": "https://…", "note": "what this page is, e.g. careers page / 12 reports 2024–25" }]
  },
  "reports": [
    {
      "date": "YYYY-MM the loop happened (or the post date)",
      "role": "if different from the role above",
      "level": "if stated",
      "outcome": "offer | rejected | withdrew | pending | unknown",
      "rounds": [
        { "type": "dsa", "label": "Round 2 - Problem Solving", "durationMin": 60, "difficulty": 3,
          "questions": [{ "text": "paraphrased question, ≤ 300 chars", "format": "coding" }] }
      ],
      "sources": [{ "url": "https://… (the page this report is on)" }]
    }
  ],
  "questions": [
    {
      "text": "a past question in your own words, ≤ 300 chars",
      "roundType": "dsa",
      "format": "coding | design | verbal | mcq | take_home | sql | debugging | other",
      "level": "warmup | core | senior | curveball (or null)",
      "difficulty": 3,
      "seenCount": 2,
      "lastSeen": "YYYY-MM",
      "sources": [{ "url": "https://…" }]
    }
  ],
  "unknowns": ["what you looked for and could not find, e.g. OA duration"]
}`;

function knownBlock(known: InterviewOutlook | null | undefined): string {
  if (!known) return "";
  const b = known.best;
  const seq = b.rounds.map((r) => `${ROUND_LABEL[r.type]}${r.durationMin ? ` (${r.durationMin} min)` : ""}`).join(" → ");
  const lines = [
    `What we already know (${BASIS_LABEL[b.basis]}${b.reportCount ? `, ${b.reportCount} report${b.reportCount === 1 ? "" : "s"}` : ""}${b.observedTo ? `, newest ${b.observedTo.slice(0, 7)}` : ""}):`,
    `- ${seq || "no rounds known"}`,
  ];
  if (b.basis === "guess") lines.push("- (that is only the typical process for this kind of company — confirm or replace it with real data)");
  const oa = known.onlineAssessment;
  if (oa) lines.push(`- Online assessment: ${[oa.platform, oa.durationMin ? `${oa.durationMin} min` : null, oa.questionCount ? `${oa.questionCount} questions` : null].filter(Boolean).join(", ") || "details unknown"}`);
  const qn = known.questions.reduce((n, g) => n + g.items.length, 0);
  if (qn) lines.push(`- ${qn} past question${qn === 1 ? "" : "s"} already on file — add new ones, don't repeat these`);
  if (known.gaps.length) {
    lines.push("", "Fill these gaps first:");
    for (const g of known.gaps.slice(0, 8)) lines.push(`- ${g}`);
  }
  return lines.join("\n");
}

/**
 * The research instruction for one company (+ role / level / market). Includes what we already
 * know and the gaps, so an agent fills gaps instead of re-finding the obvious.
 */
export function interviewResearchPrompt(input: {
  company: string;
  role?: string | null;
  level?: string | null;
  country?: string | null;
  known?: InterviewOutlook | null;
}): string {
  const who = [input.level, input.role].filter((x) => x && x.trim()).join(" ") || "software engineering";
  const where = input.country ? ` (office / market: ${input.country})` : "";
  const known = knownBlock(input.known);
  return [
    `Research how ${input.company} interviews candidates for ${who} roles${where}. Use your own web browsing / search tools.`,
    "",
    "Find, in this order:",
    "1. The hiring structure: the sequence of rounds from first contact to offer, with each round's type, duration, format (online / onsite / phone / video / async) and what it tests.",
    "2. The online assessment, if there is one: platform (HackerRank, Codility…), format (coding / MCQ / SQL), duration, number of questions, typical difficulty.",
    "3. Question patterns and specific past questions per round — DSA patterns, machine-coding / low-level-design problems, system-design prompts, behavioural themes.",
    "4. Typical difficulty (1 = easy … 5 = very hard) and the timeline from first call to offer, in weeks.",
    "",
    "Rules (replies that break them are rejected item by item):",
    "- Cite a URL for EVERY claim: the process, each report and each question carries `sources` with an http(s) `url` you actually read. Anything you can't link, leave out and list under `unknowns`.",
    "- Paraphrase every question in your own words, at most 300 characters. Never copy an interview write-up, a solution or an answer from a source.",
    "- Date every report (YYYY-MM when the loop happened, or when it was posted). Prefer the last 24 months; include older ones only when nothing newer exists.",
    "- One entry in `reports` per candidate loop — don't merge different people's loops; put your overall picture in `process`.",
    "- If a source is about a different role or level at this company, keep it but set that report's own `role` / `level`.",
    "- Say what you couldn't find in `unknowns` instead of guessing. Don't fill gaps with what is typical elsewhere.",
    "- No personal data: no names or profile links of candidates or interviewers.",
    "",
    `Round \`type\` must be one of: ${RoundType.options.join(", ")}.`,
    "",
    ...(known ? [known, ""] : []),
    "Reply with ONLY a JSON object (no prose, no code fences) in exactly this shape:",
    INTERVIEW_RESEARCH_JSON_SHAPE,
  ].join("\n");
}
