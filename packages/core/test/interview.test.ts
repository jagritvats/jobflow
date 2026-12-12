import { describe, expect, it } from "vitest";
import {
  BASIS_RANK,
  blendProcesses,
  classifyRound,
  companySegment,
  extractInterviewReportFromText,
  interviewChip,
  interviewResearchPrompt,
  normalizeResearchSubmission,
  parseDurationMin,
  parseInterviewProcess,
  priorProcess,
  questionKey,
  rankQuestions,
  reportToProcess,
  type InterviewProcess,
  type InterviewQuestion,
  type InterviewReport,
  type InterviewRound,
  type InterviewScope,
  type RoundType,
} from "../src/index.js";

// Fictional companies and example.com sources throughout (scripts/check-pii.mjs).
const TENANT = "00000000-0000-4000-8000-000000000001";
const NOW = Date.parse("2026-06-01T00:00:00Z");

const scope = (over: Partial<InterviewScope> = {}): InterviewScope => ({
  companyId: null,
  companyName: "Quillbyte",
  archetype: "backend",
  level: "mid",
  country: "IN",
  segment: "product_company",
  ...over,
});

const round = (type: RoundType, over: Partial<InterviewRound> = {}): InterviewRound => ({
  type, label: null, format: null, durationMin: null, difficulty: null, topics: [], platform: null, questionCount: null, quote: null, notes: null, ...over,
});

const types = (p: { rounds: InterviewRound[] } | null | undefined) => (p?.rounds ?? []).map((r) => r.type);

describe("classifyRound", () => {
  const table: Array<[string, RoundType]> = [
    ["Recruiter screen", "recruiter_screen"],
    ["Intro call with our talent partner", "recruiter_screen"],
    ["Technical phone screen", "dsa"],
    ["Online assessment on HackerRank", "online_assessment"],
    ["Coding test", "online_assessment"],
    ["Aptitude round", "online_assessment"],
    ["Round 2 - Machine Coding", "machine_coding"],
    ["Low level design", "lld"],
    ["High-level design / system design", "system_design"],
    ["Architecture discussion", "system_design"],
    ["ML system design", "ai_system_design"],
    ["AI-assisted coding round", "ai_assisted_coding"],
    ["Take-home assignment", "take_home"],
    ["Pair programming session", "pair_programming"],
    ["Hiring Manager Screen", "hiring_manager"],
    ["Managerial round", "hiring_manager"],
    ["Chat with a co-founder", "founder_cto"],
    ["Bar raiser", "bar_raiser"],
    ["Behavioural / values interview", "behavioral"],
    ["Culture fit", "behavioral"],
    ["Project deep dive", "project_deep_dive"],
    ["Resume walkthrough", "resume_walkthrough"],
    ["Case study", "domain_deep_dive"],
    ["HR discussion", "hr_offer"],
    ["Reference checks", "reference_check"],
    ["Problem solving / DSA", "dsa"],
    ["Lunch with the team", "other"],
    ["", "other"],
  ];
  it.each(table)("%s → %s", (label, expected) => {
    expect(classifyRound(label)).toBe(expected);
  });

  it("reads durations", () => {
    expect(parseDurationMin("45 min")).toBe(45);
    expect(parseDurationMin("45-60 minutes")).toBe(60);
    expect(parseDurationMin("1 hour")).toBe(60);
    expect(parseDurationMin("1 hour 30 minutes")).toBe(90);
    expect(parseDurationMin("an hour")).toBe(60);
    expect(parseDurationMin("no time given")).toBeNull();
  });
});

describe("parseInterviewProcess", () => {
  it("reads an arrow chain under an interview-process heading, expanding a compound onsite", () => {
    const jd = [
      "About the role",
      "You will build the query engine behind our lakehouse product.",
      "",
      "Interview process: Recruiter screen (30 min) → Technical phone screen → Onsite (coding, system design, behavioral) → Hiring manager",
      "",
      "Benefits",
      "Health insurance for you and your family.",
    ].join("\n");
    const p = parseInterviewProcess(jd, { companyName: "Brickdata", fetchedAt: "2026-05-01T00:00:00.000Z" });
    expect(p).not.toBeNull();
    const seq = types(p);
    expect(seq[0]).toBe("recruiter_screen");
    expect(seq[seq.length - 1]).toBe("hiring_manager");
    expect(seq).toContain("system_design");
    expect(seq).toContain("behavioral");
    expect(seq.length).toBeGreaterThanOrEqual(5);
    expect(p!.totalRounds).toBe(seq.length);
    expect(p!.rounds[0]?.durationMin).toBe(30);
    expect(p!.basis).toBe("stated");
    expect(p!.sources[0]?.kind).toBe("jd");
    expect(p!.confidence).toBeGreaterThanOrEqual(0.75);
    expect(p!.scope.companyName).toBe("Brickdata");
    // every stated round keeps a short verbatim quote from the JD
    for (const r of p!.rounds) expect((r.quote ?? "").length).toBeLessThanOrEqual(300);
    expect(p!.rounds.every((r) => r.quote)).toBe(true);
  });

  it("reads a numbered 'Our process' list with durations and platforms", () => {
    const jd = [
      "What you'll do",
      "- Own payment reconciliation services in Go.",
      "",
      "Our process:",
      "1. A 30 minute call with our recruiter",
      "2. Online coding assessment on HackerRank (90 minutes)",
      "3. Machine coding round (2 hours)",
      "4. System design interview",
      "5. Conversation with the hiring manager",
      "",
      "Perks",
      "- Flexible hours",
    ].join("\n");
    const p = parseInterviewProcess(jd, { companyName: "Paylane" });
    expect(types(p)).toEqual(["recruiter_screen", "online_assessment", "machine_coding", "system_design", "hiring_manager"]);
    expect(p!.rounds[1]?.platform).toBe("HackerRank");
    expect(p!.rounds[1]?.durationMin).toBe(90);
    expect(p!.rounds[2]?.durationMin).toBe(120);
    expect(p!.confidence).toBeGreaterThanOrEqual(0.9);
  });

  it("returns null for a JD that describes no process", () => {
    const jd = [
      "About us",
      "We build developer tools for data teams.",
      "Requirements",
      "- 3+ years of TypeScript",
      "- Experience designing systems that scale",
      "Benefits",
      "- Remote-first, flexible hours",
    ].join("\n");
    expect(parseInterviewProcess(jd)).toBeNull();
    expect(parseInterviewProcess("")).toBeNull();
  });

  it("does not mistake a responsibilities list for a process", () => {
    const jd = ["Responsibilities", "- Write code", "- Review designs", "- Mentor juniors", "Next steps", "- Ship features weekly", "- Improve onboarding"].join("\n");
    expect(parseInterviewProcess(jd)).toBeNull();
  });
});

describe("priorProcess", () => {
  it("varies by segment and is always labelled a guess", () => {
    const big = priorProcess(scope({ companyName: "Google", segment: "big_tech" }));
    const services = priorProcess(scope({ companyName: "Infosys", segment: "it_services" }));
    const startup = priorProcess(scope({ companyName: "Tinyloop", segment: "product_startup" }));
    for (const p of [big, services, startup]) {
      expect(p.basis).toBe("guess");
      expect(p.confidence).toBeLessThanOrEqual(0.35);
      expect(p.sources[0]?.kind).toBe("prior");
      expect(p.sources[0]?.note).toMatch(/not company data/);
      expect(p.reportCount).toBe(0);
      expect(p.totalRounds).toBe(p.rounds.length);
    }
    expect(types(services)[0]).toBe("online_assessment");
    expect(types(startup)).toContain("founder_cto");
    expect(types(big)).not.toEqual(types(startup));
  });

  it("adapts to the level: no design round for juniors, a second one for staff", () => {
    const junior = priorProcess(scope({ level: "junior" }));
    const senior = priorProcess(scope({ level: "senior" }));
    const staff = priorProcess(scope({ level: "staff" }));
    expect(types(junior)).not.toContain("system_design");
    expect(types(senior).filter((t) => t === "system_design")).toHaveLength(1);
    expect(types(staff).filter((t) => t === "system_design").length).toBeGreaterThanOrEqual(2);
  });

  it("classifies segments from names and tags", () => {
    expect(companySegment({ companyName: "Infosys" })).toBe("it_services");
    expect(companySegment({ companyName: "Google" })).toBe("big_tech");
    expect(companySegment({ companyName: "Quillbyte", companyTags: ["gcc"] })).toBe("global_capability_center");
  });
});

describe("blendProcesses", () => {
  const prior = priorProcess(scope());
  const report = (rounds: RoundType[], happenedAt: string, over: Partial<InterviewReport> = {}): InterviewReport => ({
    id: `00000000-0000-4000-8000-000000${happenedAt.replace("-", "")}`, // 6 + 6 hex digits
    tenantId: TENANT,
    scope: scope(),
    basis: "reported",
    happenedAt,
    outcome: "unknown",
    process: { rounds: rounds.map((t) => round(t, { durationMin: 60 })), timelineWeeks: 4 },
    sources: [{ kind: "web", url: `https://example.com/loop/${happenedAt}`, fetchedAt: "2026-05-01T00:00:00.000Z", note: null }],
    sourceKey: `https://example.com/loop/${happenedAt}`,
    ...over,
  });

  it("prefers a JD-stated process over the guess", () => {
    const stated: InterviewProcess = { ...prior, basis: "stated", confidence: 0.9, rounds: [round("recruiter_screen"), round("system_design")], totalRounds: 2, sources: [{ kind: "jd", url: null, fetchedAt: null, note: null }] };
    const { best, alternatives } = blendProcesses([stated], prior, { now: NOW });
    expect(best.basis).toBe("stated");
    expect(alternatives.map((p) => p.basis)).toContain("guess");
    expect(BASIS_RANK.stated).toBeGreaterThan(BASIS_RANK.guess);
  });

  it("falls back to the prior when nothing else is known", () => {
    const { best, alternatives } = blendProcesses([], prior, { now: NOW });
    expect(best).toBe(prior);
    expect(alternatives).toEqual([]);
  });

  it("aggregates three reports into one modal sequence", () => {
    const seq: RoundType[] = ["online_assessment", "dsa", "system_design", "hiring_manager"];
    const reports = [
      report(seq, "2026-01"),
      report(seq, "2026-03"),
      report(["online_assessment", "dsa", "hiring_manager"], "2025-11"),
    ].map(reportToProcess);
    const { best } = blendProcesses(reports, prior, { now: NOW });
    expect(best.basis).toBe("reported");
    expect(best.reportCount).toBe(3);
    expect(types(best)).toEqual(seq);
    expect(best.observedFrom?.slice(0, 7)).toBe("2025-11");
    expect(best.observedTo?.slice(0, 7)).toBe("2026-03");
    expect(best.confidence).toBeGreaterThan(reportToProcess(report(seq, "2026-01")).confidence - 0.01);
    expect(best.confidence).toBeLessThanOrEqual(0.85);
  });

  it("chips summarise a process without its detail", () => {
    const chip = interviewChip(prior);
    expect(chip).toEqual({ totalRounds: prior.totalRounds, sequence: types(prior), basis: "guess", reportCount: 0 });
  });
});

describe("normalizeResearchSubmission", () => {
  const base = { tenantId: TENANT, now: "2026-06-01T00:00:00.000Z" } as const;

  it("rejects agent items without a source URL and keeps the rest", () => {
    const n = normalizeResearchSubmission(
      {
        company: "Quillbyte",
        role: "Backend engineer",
        reports: [
          { date: "2026-02", rounds: [{ type: "online_assessment", platform: "HackerRank" }, { label: "Machine coding" }], sources: [{ url: "https://example.com/exp/1" }] },
          { date: "2026-01", rounds: [{ label: "DSA" }] }, // no source
        ],
        questions: [
          { text: "Design a URL shortener.", roundType: "system_design", sources: ["https://example.com/q/1"] },
          { text: "Reverse a linked list in groups of k." }, // no source
        ],
        unknowns: ["whether there is a bar raiser"],
      },
      { ...base, basis: "agent" },
    );
    expect(n.reports).toHaveLength(1);
    expect(n.reports[0]?.tenantId).toBe(TENANT);
    expect(n.reports[0]?.sourceKey).toBe("https://example.com/exp/1");
    expect(n.questions.map((q) => q.text)).toEqual(["Design a URL shortener."]);
    expect(n.rejected.map((r) => r.item)).toEqual(expect.arrayContaining(["report 2", "question 2"]));
    expect(n.rejected.every((r) => /source URL/.test(r.reason))).toBe(true);
    expect(n.unknowns).toEqual(["whether there is a bar raiser"]);
    expect(n.scope.companyName).toBe("Quillbyte");
  });

  it("lets the user's own notes stand without a URL, and caps long questions", () => {
    const long = `Explain ${"how the cache invalidation works ".repeat(12)}`;
    const n = normalizeResearchSubmission({ company: "Quillbyte", questions: [{ text: long }] }, { ...base, basis: "user" });
    expect(n.questions).toHaveLength(1);
    expect(n.questions[0]?.text.length).toBeLessThanOrEqual(300);
    expect(n.questions[0]?.sources[0]?.kind).toBe("user");
    expect(n.notes.length).toBeGreaterThan(0);
  });

  it("rejects a submission that names no company or isn't JSON", () => {
    expect(normalizeResearchSubmission({ questions: [] }, { ...base, basis: "agent" }).rejected[0]?.reason).toMatch(/company/);
    expect(normalizeResearchSubmission("not json at all", { ...base, basis: "agent" }).rejected[0]?.reason).toMatch(/JSON/);
  });
});

describe("question dedup + ranking", () => {
  let n = 0;
  const q = (text: string, over: Partial<InterviewQuestion> = {}): InterviewQuestion => ({
    id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    tenantId: TENANT,
    scope: scope(),
    roundType: "dsa",
    text,
    topics: [],
    format: "coding",
    level: null,
    difficulty: null,
    seenCount: 1,
    lastSeen: "2026-04",
    basis: "reported",
    sources: [{ kind: "web", url: `https://example.com/q/${n}`, fetchedAt: "2026-05-01T00:00:00.000Z", note: null }],
    approach: null,
    ...over,
  });

  it("keys near-identical wording the same, per company", () => {
    expect(questionKey(scope(), "Find the longest substring without repeating characters.")).toBe(
      questionKey(scope(), "find the longest substring, without repeating characters?"),
    );
    expect(questionKey(scope(), "Find the longest substring without repeating characters.")).not.toBe(
      questionKey(scope({ companyName: "Paylane" }), "Find the longest substring without repeating characters."),
    );
  });

  it("merges duplicates from different sources and ranks by sightings, scope and recency", () => {
    const ranked = rankQuestions(
      [
        q("Design a rate limiter."),
        q("Find the longest substring without repeating characters."),
        q("Find the longest substring without repeating characters!"),
        q("Find the longest substring, without repeating characters."),
        q("Implement an LRU cache.", { scope: scope({ companyName: "Paylane" }) }), // another company
        q("Merge k sorted lists.", { lastSeen: "2022-01" }), // old
      ],
      scope(),
      { now: NOW },
    );
    expect(ranked).toHaveLength(4);
    expect(ranked[0]?.text).toMatch(/longest substring/);
    expect(ranked[0]?.seenCount).toBe(3);
    expect(ranked[0]?.sources).toHaveLength(3);
    expect(ranked[ranked.length - 1]?.text).toBe("Implement an LRU cache.");
    expect(ranked.findIndex((x) => x.text === "Design a rate limiter.")).toBeLessThan(ranked.findIndex((x) => x.text === "Merge k sorted lists."));
  });

  it("does not count a re-import of the same source twice", () => {
    const a = q("Design a rate limiter.");
    const ranked = rankQuestions([a, { ...a, id: "00000000-0000-4000-8000-0000000000ff" }], scope(), { now: NOW });
    expect(ranked).toHaveLength(1);
    expect(ranked[0]?.seenCount).toBe(1);
  });
});

describe("extractInterviewReportFromText", () => {
  it("segments pasted notes into rounds and questions", () => {
    const text = [
      "Interviewed in March 2026 for SDE-2. Got the offer.",
      "Round 1: Online assessment on HackerRank (90 min)",
      "Q1: Count islands in a grid",
      "Q2: Minimum window substring",
      "Round 2: Machine coding",
      "- Build a parking lot system with working code",
      "Round 3 (Hiring manager)",
      "Why do you want to leave your current team?",
    ].join("\n");
    const r = extractInterviewReportFromText(text);
    expect(r).not.toBeNull();
    expect(types(r)).toEqual(["online_assessment", "machine_coding", "hiring_manager"]);
    expect(r!.rounds[0]?.platform).toBe("HackerRank");
    expect(r!.happenedAt).toBe("2026-03");
    expect(r!.outcome).toBe("offer");
    expect(r!.questions.map((x) => x.roundIndex)).toEqual(expect.arrayContaining([0, 2]));
    expect(r!.questions.every((x) => x.text.length <= 300)).toBe(true);
  });

  it("returns null when the text holds no rounds or questions", () => {
    expect(extractInterviewReportFromText("It went fine overall.")).toBeNull();
  });
});

describe("interviewResearchPrompt", () => {
  it("asks for sources, dates and unknowns, and names the gaps", () => {
    const prompt = interviewResearchPrompt({ company: "Quillbyte", role: "Backend engineer", level: "senior", country: "IN" });
    expect(prompt).toMatch(/Quillbyte/);
    expect(prompt).toMatch(/url/i);
    expect(prompt).toMatch(/unknowns/);
    expect(prompt).toMatch(/online_assessment/);
  });
});
