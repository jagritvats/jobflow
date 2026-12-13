import type { RoundType } from "../interview/schema.js";
import type { TopicGroup } from "../interview/topics.js";
import type { InterviewerLens, PrepTrack } from "./schema.js";

/**
 * What each round type tests and who runs it (plan §5 "What it tests (from `RoundType`,
 * interviewer lens)"). Generic knowledge about interview formats — never a claim about a
 * specific company, and never a claim about the candidate.
 */

export interface RoundPrepInfo {
  tests: string;
  lens: InterviewerLens;
  lensNote: string;
  /** topic groups this round draws on, beyond its own default topics */
  groups: readonly TopicGroup[];
  /** how much prep time the round deserves relative to others (before gaps) */
  weight: number;
  /** a round where stories are told (behavioural themes get story cards) */
  stories: boolean;
  /** a round that probes the résumé line by line (red flags apply) */
  probesResume: boolean;
}

export const ROUND_PREP: Record<RoundType, RoundPrepInfo> = {
  recruiter_screen: {
    tests: "Fit and logistics: your story in two minutes, why this role, notice period, location and pay expectations.",
    lens: "recruiter",
    lensNote: "Listens for a clear, consistent story and no surprises on logistics; rarely technical.",
    groups: ["behavioral"],
    weight: 0.4,
    stories: true,
    probesResume: true,
  },
  resume_walkthrough: {
    tests: "Whether your résumé holds up: each line explained, your part separated from the team's.",
    lens: "engineer",
    lensNote: "Picks a bullet and keeps asking why and how; numbers and 'led' / 'owned' get probed.",
    groups: ["language", "databases", "hld", "domain", "ai_ml", "behavioral"],
    weight: 0.8,
    stories: true,
    probesResume: true,
  },
  online_assessment: {
    tests: "Timed problem solving, auto-graded: correct, efficient code on 2–4 problems (or MCQs).",
    lens: "engineer",
    lensNote: "A grader, not a person: hidden test cases and time limits decide it — edge cases matter.",
    groups: ["dsa"],
    weight: 1,
    stories: false,
    probesResume: false,
  },
  dsa: {
    tests: "Problem solving under time: pick a pattern, code it cleanly, reason about complexity.",
    lens: "engineer",
    lensNote: "Wants you to think aloud, start simple, test your own code and recover from a wrong first idea.",
    groups: ["dsa"],
    weight: 1,
    stories: false,
    probesResume: false,
  },
  machine_coding: {
    tests: "A working, extensible program in 60–120 minutes: structure, naming, a runnable demo.",
    lens: "engineer",
    lensNote: "Reads your code like a reviewer: is it runnable, modular, and easy to extend when they add a rule?",
    groups: ["machine_coding", "lld", "language"],
    weight: 1,
    stories: false,
    probesResume: false,
  },
  lld: {
    tests: "Object modelling: entities, responsibilities, interfaces, and how the design absorbs change.",
    lens: "engineer",
    lensNote: "Looks for clean responsibilities and sensible patterns — not pattern-name dropping.",
    groups: ["lld", "concurrency", "language"],
    weight: 0.9,
    stories: false,
    probesResume: false,
  },
  system_design: {
    tests: "Designing a system at scale: requirements, APIs, data, bottlenecks, and the trade-offs you choose.",
    lens: "staff",
    lensNote: "Wants you to drive: clarify scope, make decisions out loud, and go deep where it matters.",
    groups: ["hld", "databases", "concurrency"],
    weight: 1,
    stories: false,
    probesResume: false,
  },
  ai_system_design: {
    tests: "Designing an AI feature or ML system: data, model choice, retrieval, evaluation, cost and failure modes.",
    lens: "staff",
    lensNote: "Checks you treat the model as an unreliable component: evals, guardrails, fallbacks, cost.",
    groups: ["ai_ml", "hld"],
    weight: 1,
    stories: false,
    probesResume: false,
  },
  ai_assisted_coding: {
    tests: "Building with an AI assistant: how you prompt, verify and own the code it writes.",
    lens: "engineer",
    lensNote: "Watches whether you read and test generated code instead of accepting it.",
    groups: ["machine_coding", "ai_ml", "language"],
    weight: 0.8,
    stories: false,
    probesResume: false,
  },
  take_home: {
    tests: "A small project on your own time: completeness, code quality, tests and a clear README.",
    lens: "engineer",
    lensNote: "Reviews it like a pull request, then asks you to walk through and extend it.",
    groups: ["machine_coding", "language"],
    weight: 0.9,
    stories: false,
    probesResume: false,
  },
  pair_programming: {
    tests: "Working together on real-ish code: communication, small steps, tests.",
    lens: "engineer",
    lensNote: "Judges what you're like to work with as much as the code.",
    groups: ["machine_coding", "language"],
    weight: 0.8,
    stories: false,
    probesResume: false,
  },
  domain_deep_dive: {
    tests: "Depth in the role's core area: internals, trade-offs and debugging in the stack the job uses.",
    lens: "engineer",
    lensNote: "Keeps going one level deeper until you hit the edge of what you know — say where that is.",
    groups: ["language", "databases", "concurrency", "domain", "hld"],
    weight: 0.9,
    stories: false,
    probesResume: true,
  },
  project_deep_dive: {
    tests: "One project of yours in depth: the problem, your design choices, what broke, what you'd change.",
    lens: "staff",
    lensNote: "Separates what you did from what the team did, and checks the trade-offs were yours.",
    groups: ["hld", "databases", "language", "domain", "ai_ml", "behavioral"],
    weight: 0.9,
    stories: true,
    probesResume: true,
  },
  behavioral: {
    tests: "How you work: ownership, conflict, failure, ambiguity — told as specific stories.",
    lens: "hiring_manager",
    lensNote: "Wants specific stories with your actions and a result, not general statements.",
    groups: ["behavioral"],
    weight: 0.7,
    stories: true,
    probesResume: true,
  },
  hiring_manager: {
    tests: "Whether you'd thrive on this team: motivation, ownership, how you handle ambiguity and priorities.",
    lens: "hiring_manager",
    lensNote: "Thinks about the next year with you: scope you can take, support you need, why you'd stay.",
    groups: ["behavioral"],
    weight: 0.7,
    stories: true,
    probesResume: true,
  },
  founder_cto: {
    tests: "Ownership and judgement at a small company: speed, scrappiness, why this company now.",
    lens: "founder",
    lensNote: "Looks for people who ship with little direction and care about the product and the business.",
    groups: ["behavioral"],
    weight: 0.7,
    stories: true,
    probesResume: true,
  },
  bar_raiser: {
    tests: "A high bar across the board, usually behavioural depth plus judgement.",
    lens: "staff",
    lensNote: "Probes each story for depth and data; follows up until the details run out.",
    groups: ["behavioral"],
    weight: 0.8,
    stories: true,
    probesResume: true,
  },
  hr_offer: {
    tests: "Offer logistics: compensation, notice, start date, documents.",
    lens: "recruiter",
    lensNote: "Closing the loop: know your numbers and constraints before the call.",
    groups: ["behavioral"],
    weight: 0.2,
    stories: false,
    probesResume: false,
  },
  presentation: {
    tests: "Presenting your work or a case: structure, clarity, handling questions.",
    lens: "staff",
    lensNote: "Judges the narrative and how you take hard questions.",
    groups: ["behavioral", "hld"],
    weight: 0.7,
    stories: true,
    probesResume: true,
  },
  reference_check: {
    tests: "What past colleagues say about working with you.",
    lens: "recruiter",
    lensNote: "Brief your references on the role so their examples match it.",
    groups: [],
    weight: 0.1,
    stories: false,
    probesResume: false,
  },
  other: {
    tests: "A round we can't classify — prepare the job's core skills and your stories.",
    lens: "engineer",
    lensNote: "Ask the recruiter what this round covers; that answer is worth more than any guess.",
    groups: ["behavioral"],
    weight: 0.5,
    stories: true,
    probesResume: true,
  },
};

export const LENS_LABEL: Record<InterviewerLens, string> = {
  recruiter: "Recruiter / HR",
  engineer: "Engineer (peer)",
  hiring_manager: "Hiring manager",
  staff: "Senior / staff engineer",
  founder: "Founder / CTO",
};

/** Questions worth asking each lens; the track adds a few. Generic — nothing about the candidate. */
const ASK_BASE: Record<InterviewerLens, readonly string[]> = {
  recruiter: [
    "What are the remaining steps, and when should I expect to hear back after each?",
    "Is there anything in my background you'd like me to clarify for the panel?",
    "How is the level for this role decided?",
  ],
  engineer: [
    "What does a typical week look like on the team?",
    "How does code get from a pull request to production here?",
    "What's something the team changed recently because it wasn't working?",
  ],
  hiring_manager: [
    "What would make someone successful in this role in the first six months?",
    "What's the biggest challenge the team is facing right now?",
    "How do you give feedback, and how often?",
  ],
  staff: [
    "Which technical decision from the last year would you revisit?",
    "Where does the system hurt most at current scale?",
    "How are big technical decisions made and written down?",
  ],
  founder: [
    "What has to be true in the next 12 months for the company to win?",
    "What would you want this hire to own outright?",
    "How do you decide what not to build?",
  ],
};

const ASK_TRACK: Record<PrepTrack, Partial<Record<InterviewerLens, readonly string[]>>> = {
  trad: {
    hiring_manager: ["How do promotions and level changes work on this team?"],
    staff: ["How do teams coordinate on shared platforms or services?"],
  },
  startup: {
    founder: ["How much runway does the company have, and what's the plan for the next milestone?"],
    hiring_manager: ["How is the roadmap decided, and how often does it change?"],
    engineer: ["What's the on-call or support load like for engineers?"],
  },
  ai: {
    staff: ["How do you evaluate model or prompt changes before they ship?"],
    engineer: ["Where does the training or evaluation data come from, and who maintains it?"],
    hiring_manager: ["How do you measure whether an AI feature is working for users?"],
  },
};

export function askQuestions(lens: InterviewerLens, track: PrepTrack): string[] {
  return [...ASK_BASE[lens], ...(ASK_TRACK[track][lens] ?? [])];
}

/**
 * How to WORK a question of each format — an outline, never an answer. The topic (when the
 * question has one) names the pattern to try.
 */
export function outlineFor(format: string, roundType: RoundType, patternLabel: string | null): string[] {
  const pattern = patternLabel ? ` (try: ${patternLabel.toLowerCase()})` : "";
  if (format === "design" || roundType === "system_design" || roundType === "ai_system_design") {
    return [
      "Clarify users, core features and what's out of scope",
      "Estimate scale (reads/writes per second, storage) only as far as it changes the design",
      "Sketch the API and the data model",
      "Draw the high-level components and the request path",
      `Go deep on the hardest part${pattern}`,
      "Name the trade-offs and what you'd do differently at 10× scale",
    ];
  }
  if (roundType === "lld" || roundType === "machine_coding" || roundType === "take_home" || roundType === "pair_programming" || roundType === "ai_assisted_coding") {
    return [
      "Restate the requirements and agree on scope and what can be in memory",
      "List entities and their responsibilities before writing code",
      "Put an interface where the rules will change",
      "Build a runnable slice first, then add features",
      "Cover edge cases with a quick test or driver",
      "Say how you'd extend it for the next requirement",
    ];
  }
  if (format === "coding" || format === "debugging" || roundType === "dsa" || roundType === "online_assessment") {
    return [
      "Restate the problem; ask about input size, edge cases and constraints",
      "Give a brute-force idea and its cost",
      `Find the better approach${pattern} and say why it works`,
      "Code it, narrating as you go",
      "Test it on an edge case, then state time and space complexity",
    ];
  }
  if (format === "sql") {
    return [
      "Restate the question as the output table you want",
      "Identify the tables, the join keys and the grain",
      "Write it in steps (CTEs), then filter and aggregate",
      "Check NULLs, duplicates and ties",
    ];
  }
  if (format === "mcq") return ["Eliminate clearly wrong options first", "Watch for 'always' / 'never' wording", "Don't overspend time on one question"];
  // verbal / behavioural / other
  return [
    "Situation: one or two sentences of context",
    "Task: what you were responsible for",
    "Action: what YOU did, step by step (I, not we)",
    "Result: what changed, with a number only if you can explain it",
    "Reflection: what you'd do differently",
  ];
}
