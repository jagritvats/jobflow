import { describe, expect, it } from "vitest";
import {
  CONCEPT_LIBRARY,
  INTERVIEW_TOPICS,
  PrepPlan,
  budgetShape,
  buildPrepPlan,
  parsePrepBudget,
  parsePrepItemId,
  prepInputHash,
  prepPlanMarkdown,
  prepTrackFor,
  type InterviewOutlook,
  type InterviewProcess,
  type InterviewQuestion,
  type InterviewRound,
  type InterviewScope,
  type PrepPlanInput,
  type RoundType,
} from "../src/index.js";

// Fictional people, companies and example.com sources throughout (scripts/check-pii.mjs).
const TODAY = "2026-12-01";

const scope: InterviewScope = { companyId: null, companyName: "Quillbyte", archetype: "backend", level: "mid", country: "IN", segment: "product_company" };

const round = (type: RoundType, over: Partial<InterviewRound> = {}): InterviewRound => ({
  type, label: null, format: null, durationMin: 60, difficulty: null, topics: [], platform: null, questionCount: null, quote: null, notes: null, ...over,
});

const best: InterviewProcess = {
  rounds: [round("online_assessment"), round("dsa"), round("system_design", { topics: ["hld.queues", "hld.caching"] }), round("behavioral"), round("hiring_manager")],
  totalRounds: 5,
  timelineWeeks: null,
  basis: "reported",
  sources: [{ kind: "web", url: "https://example.com/loops/1", fetchedAt: "2026-05-01T00:00:00.000Z", note: null }],
  reportCount: 3,
  observedFrom: null,
  observedTo: null,
  confidence: 0.6,
  scope,
  parseVersion: 1,
};

const bankQuestion: InterviewQuestion = {
  id: "11111111-1111-4111-8111-111111111111",
  tenantId: null,
  scope,
  roundType: "dsa",
  text: "Find the longest substring without repeating characters.",
  topics: ["dsa.sliding_window"],
  format: "coding",
  level: "core",
  difficulty: 3,
  seenCount: 4,
  lastSeen: "2026-03",
  basis: "reported",
  sources: [{ kind: "web", url: "https://example.com/q/1", fetchedAt: "2026-04-01T00:00:00.000Z", note: null }],
  approach: null,
};

const outlook: Pick<InterviewOutlook, "best" | "questions" | "scope"> = { best, scope, questions: [{ roundType: "dsa", items: [bankQuestion] }] };

const RESUME = `Asha Example
asha@example.com

EXPERIENCE
Backend Engineer, Fictional Pay — Jan 2022 – Present
- Led the rewrite of the settlement service in Java, cutting p99 latency by 40%
- Owned the on-call rotation for the ledger team
- Built payment APIs on PostgreSQL
Software Engineer, Example Widgets — Mar 2021 – Oct 2021
- Maintained internal dashboards

SKILLS
Java, PostgreSQL, Redis, Docker
`;

function input(over: Partial<PrepPlanInput> = {}): PrepPlanInput {
  return {
    posting: {
      id: "22222222-2222-4222-8222-222222222222",
      title: "Backend Engineer",
      companyName: "Quillbyte",
      jdSkills: ["java", "kafka", "postgres", "redis"],
      requirements: [
        { skill: "kafka", strength: "must_have" },
        { skill: "java", strength: "must_have" },
      ],
      roleArchetype: "backend",
    },
    outlook,
    resume: { id: "33333333-3333-4333-8333-333333333333", slug: "backend", name: "Backend", text: RESUME, skills: ["java", "postgres", "redis", "docker"] },
    evidence: [
      {
        id: "44444444-4444-4444-8444-444444444444",
        project: "Fictional Pay",
        headline: "Led the settlement service rewrite",
        detail: "Rewrote the settlement service in Java and shipped it in two phases.",
        metric: "40%",
        tags: ["java"],
      },
    ],
    knowledge: [
      {
        docId: "doc-1",
        title: "Experience notes",
        heading: "The cache incident",
        text: "An incident at Fictional Pay: a cache stampede took checkout down for 20 minutes. I wrote the post-mortem and added request coalescing.",
      },
    ],
    declaredSkills: ["java"],
    advice: null,
    budget: { kind: "preset", preset: "4h" },
    track: "trad",
    today: TODAY,
    ...over,
  };
}

describe("buildPrepPlan", () => {
  it("returns a plan that parses with its own schema, one round per round of the loop", () => {
    const plan = buildPrepPlan(input());
    expect(PrepPlan.safeParse(plan).success).toBe(true);
    expect(plan.rounds.map((r) => r.type)).toEqual(["online_assessment", "dsa", "system_design", "behavioral", "hiring_manager"]);
    expect(plan.process.basis).toBe("reported");
    expect(plan.baseResume?.slug).toBe("backend");
    const sum = plan.rounds.reduce((s, r) => s + r.weight, 0);
    expect(sum).toBeGreaterThan(0.98);
    expect(sum).toBeLessThan(1.02);
  });

  it("ranks topics by JD weight × round relevance × gap: a missing must-have outranks a skill on the résumé", () => {
    const plan = buildPrepPlan(input());
    const sd = plan.rounds.find((r) => r.type === "system_design")!;
    const queues = sd.topics.find((t) => t.id === "hld.queues")!;
    expect(sd.topics[0]!.id).toBe("hld.queues");
    expect(queues.coverage).toBe("missing"); // Kafka is a must-have nothing shows
    expect(queues.tier).toBe(1);
    expect(queues.reason).toMatch(/must-have \(Kafka\)/);
    // Java is a must-have too, but it's on the résumé: a refresher, ranked well below the gap
    const java = sd.topics.find((t) => t.skills.includes("java"))!;
    expect(java.coverage).toBe("strong");
    expect(java.score).toBeLessThan(queues.score / 2);
    // Redis is listed and known for the round, but on the résumé: it falls behind the round's
    // unknown staples (estimation, sharding…) and out of the top topics
    const staple = sd.topics.find((t) => t.id === "hld.sharding")!;
    expect(staple.coverage).toBe("unknown");
    expect(sd.topics.find((t) => t.id === "hld.caching")?.score ?? 0).toBeLessThan(staple.score);
    expect(plan.notes.join(" ")).toMatch(/Must-haves not in your material: Kafka/);
  });

  it("a résumé-advice gap counts as missing even when a skill string matches", () => {
    const plan = buildPrepPlan(input({ advice: { missingSkills: ["Redis"], addableSkills: [] } }));
    const sd = plan.rounds.find((r) => r.type === "system_design")!;
    expect(sd.topics.find((t) => t.id === "hld.caching")?.coverage).toBe("missing");
  });

  it("puts bank questions first, with an outline approach and no model answer", () => {
    const plan = buildPrepPlan(input());
    const dsa = plan.rounds.find((r) => r.type === "dsa")!;
    expect(dsa.practice[0]).toMatchObject({ origin: "bank", id: `bank:${bankQuestion.id}`, seenCount: 4, sourceUrl: "https://example.com/q/1" });
    expect(dsa.practice[0]!.outline.join(" ")).toMatch(/sliding window/i);
    expect(dsa.practice.length).toBeGreaterThanOrEqual(3); // generic drills fill up to the floor
    expect(dsa.practice.slice(1).every((q) => q.origin === "generic")).toBe(true);
    // no generic drill repeats the bank question's topic
    expect(dsa.practice.slice(1).some((q) => q.topics.includes("dsa.sliding_window"))).toBe(false);
    // a past question seen 4 times is tier 1, and the topic it tests counts as known for the round
    expect(plan.items.find((it) => it.id === `question:bank:${bankQuestion.id}`)?.tier).toBe(1);
    expect(dsa.topics.find((t) => t.id === "dsa.sliding_window")?.relevance).toBe(1);
    const oa = plan.rounds.find((r) => r.type === "online_assessment")!;
    expect(oa.practice.every((q) => q.origin === "generic")).toBe(true);
    // one generic drill per topic, shared by the rounds that use it
    expect(plan.items.find((it) => it.id === "question:gen:dsa.arrays_hashing")?.rounds).toEqual([0, 1]);
    expect(plan.notes.join(" ")).toMatch(/Outlines only/);
  });

  it("matches stories from evidence and notes; an unmatched theme is a labelled suggested slot", () => {
    const plan = buildPrepPlan(input());
    const own = plan.stories.find((s) => s.theme === "behavioral.ownership")!;
    expect(own).toMatchObject({ kind: "real", evidenceId: "44444444-4444-4444-8444-444444444444" });
    expect(own.star.result).toBe("40%");
    expect(own.verify.join(" ")).toMatch(/how “40%” was measured/);

    const failure = plan.stories.find((s) => s.theme === "behavioral.failure")!;
    expect(failure).toMatchObject({ kind: "real", evidenceId: null, knowledgeRef: "Experience notes › The cache incident" });

    const conflict = plan.stories.find((s) => s.theme === "behavioral.conflict")!;
    expect(conflict.kind).toBe("suggested");
    expect(conflict.title).toMatch(/^Suggested \(confirm\):/);
    expect(conflict.evidenceId).toBeNull();
    // a suggested slot carries prompts, never the candidate's (or anyone's) story
    expect(JSON.stringify(conflict.star)).not.toMatch(/Fictional Pay|settlement|cache/i);
    expect(conflict.verify[0]).toMatch(/empty slot/);

    // behavioural topics read as covered only where a real story exists
    const beh = plan.rounds.find((r) => r.type === "behavioral")!;
    expect(beh.topics.find((t) => t.id === "behavioral.ownership")?.coverage).toBe("strong");
    expect(beh.topics.find((t) => t.id === "behavioral.conflict")?.coverage).toBe("missing");
    expect(beh.storyIds).toContain(own.id);
    expect(plan.notes.join(" ")).toMatch(/suggested slot/);
  });

  it("raises red flags for numbers, ownership words, short tenures and skills listed without a story", () => {
    const plan = buildPrepPlan(input());
    const kinds = plan.redFlags.map((f) => f.kind);
    expect(kinds).toContain("metric");
    expect(kinds).toContain("ownership");
    expect(kinds).toContain("tenure");
    expect(kinds).toContain("thin_skill");

    const metric = plan.redFlags.find((f) => f.kind === "metric")!;
    expect(metric.claim).toMatch(/40%/);
    expect(metric.evidenceIds).toEqual(["44444444-4444-4444-8444-444444444444"]);
    expect(metric.defence).toMatch(/Led the settlement service rewrite/);

    expect(plan.redFlags.find((f) => f.kind === "ownership")!.claim).toMatch(/Owned the on-call rotation/);
    expect(plan.redFlags.find((f) => f.kind === "tenure")!.probe).toMatch(/Example Widgets for about 8 months/);
    expect(plan.redFlags.find((f) => f.kind === "thin_skill")!.claim).toMatch(/Redis/);

    // only rounds that probe the résumé carry them
    expect(plan.rounds.find((r) => r.type === "dsa")!.redFlagIds).toEqual([]);
    expect(plan.rounds.find((r) => r.type === "hiring_manager")!.redFlagIds.length).toBe(plan.redFlags.length);
  });

  it("with no résumé text there are no red flags, and the plan says why", () => {
    const plan = buildPrepPlan(input({ resume: null }));
    expect(plan.redFlags).toEqual([]);
    expect(plan.notes.join(" ")).toMatch(/No résumé text/);
  });

  it("labels a plan built on a guessed loop", () => {
    const plan = buildPrepPlan(input({ outlook: { ...outlook, best: { ...best, basis: "guess" } } }));
    expect(plan.notes[0]).toMatch(/a guess rather than data about Quillbyte/);
  });

  it("asks: one card per interviewer lens in the loop, with track-specific extras", () => {
    const trad = buildPrepPlan(input());
    expect(trad.asks.map((a) => a.lens).sort()).toEqual(["engineer", "hiring_manager", "staff"]);
    const ai = buildPrepPlan(input({ track: "ai" }));
    expect(ai.asks.find((a) => a.lens === "staff")!.questions.join(" ")).toMatch(/evaluate model or prompt changes/);
  });
});

describe("schedule", () => {
  it("15 minutes: a skim of tier-1 items only, within budget", () => {
    const plan = buildPrepPlan(input({ budget: { kind: "preset", preset: "15m" } }));
    const s = plan.schedule;
    expect(s.depth).toBe("skim");
    expect(s.totalMinutes).toBe(15);
    expect(s.plannedMinutes).toBeGreaterThan(0);
    expect(s.plannedMinutes).toBeLessThanOrEqual(15);
    expect(s.days).toHaveLength(1);
    const tier = new Map(plan.items.map((it) => [it.id, it.tier]));
    for (const x of s.days[0]!.items) expect(tier.get(x.itemId)).toBe(1);
  });

  it("4 hours: one full-depth session; the rest is listed as if-time, never dropped", () => {
    const plan = buildPrepPlan(input());
    const s = plan.schedule;
    expect(s.depth).toBe("full");
    expect(s.days).toHaveLength(1);
    expect(s.plannedMinutes).toBeLessThanOrEqual(240);
    const scheduled = s.days.flatMap((d) => d.items.map((x) => x.itemId));
    expect(new Set([...scheduled, ...s.unscheduled])).toEqual(new Set(plan.items.map((it) => it.id)));
    // the biggest gap is in the session
    expect(scheduled).toContain("concept:hld.queues");
  });

  it("7 days: learning first, review (flashcards, red flags, questions to ask) on the last day", () => {
    const plan = buildPrepPlan(input({ budget: { kind: "preset", preset: "7d" } }));
    const days = plan.schedule.days;
    expect(days).toHaveLength(7);
    expect(days.every((d) => d.date === null)).toBe(true);
    const last = days[6]!.items.map((x) => x.itemId);
    expect(last).toContain("flashcards:all");
    expect(last.some((id) => id.startsWith("red_flag:"))).toBe(true);
    expect(days[0]!.items.some((x) => x.itemId.startsWith("red_flag:") || x.itemId === "flashcards:all")).toBe(false);
    for (const d of days) expect(d.minutes).toBeLessThanOrEqual(120);
  });

  it("an interview date gives dated days up to the day before", () => {
    const plan = buildPrepPlan(input({ budget: { kind: "date", date: "2026-12-05", hoursPerDay: 2 } }));
    expect(plan.schedule.days.map((d) => d.date)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
    expect(plan.schedule.totalMinutes).toBe(4 * 120);
  });

  it("an interview today is one short skim", () => {
    const shape = budgetShape({ kind: "date", date: TODAY, hoursPerDay: 3 }, TODAY);
    expect(shape.days).toEqual([{ date: TODAY, minutes: 90 }]);
    expect(shape.depth).toBe("skim");
    expect(shape.note).toMatch(/today/);
  });

  it("item ids are stable across budgets, so ticked boxes survive a rebuild", () => {
    const a = buildPrepPlan(input({ budget: { kind: "preset", preset: "15m" } }));
    const b = buildPrepPlan(input({ budget: { kind: "preset", preset: "7d" } }));
    expect(a.items.map((i) => i.id).sort()).toEqual(b.items.map((i) => i.id).sort());
    for (const it of a.items) expect(parsePrepItemId(it.id)).toEqual({ kind: it.kind, ref: it.ref });
  });
});

describe("budget parsing, track, hash", () => {
  it("parses presets, aliases and dates", () => {
    expect(parsePrepBudget({ budget: "4h" })).toEqual({ kind: "preset", preset: "4h" });
    expect(parsePrepBudget({ budget: "1 week" })).toEqual({ kind: "preset", preset: "7d" });
    expect(parsePrepBudget({ date: "2026-12-20" })).toEqual({ kind: "date", date: "2026-12-20", hoursPerDay: 2 });
    expect(parsePrepBudget({ budget: "2026-12-20", hoursPerDay: 3 })).toEqual({ kind: "date", date: "2026-12-20", hoursPerDay: 3 });
    expect(parsePrepBudget({ date: "2026-02-30" })).toBeNull();
    expect(parsePrepBudget({ budget: "5h" })).toBeNull();
  });

  it("derives the track from the role and company type", () => {
    expect(prepTrackFor({ archetype: "data_ml" })).toBe("ai");
    expect(prepTrackFor({ title: "LLM Platform Engineer", companyType: "corporate" })).toBe("ai");
    expect(prepTrackFor({ companyType: "startup", archetype: "backend" })).toBe("startup");
    expect(prepTrackFor({ companyType: null, archetype: "backend" })).toBe("trad");
  });

  it("is deterministic; the hash moves with inputs, and with the day only for a date budget", () => {
    expect(JSON.stringify(buildPrepPlan(input()))).toBe(JSON.stringify(buildPrepPlan(input())));
    const h = prepInputHash(input());
    expect(prepInputHash(input())).toBe(h);
    expect(prepInputHash(input({ budget: { kind: "preset", preset: "1h" } }))).not.toBe(h);
    expect(prepInputHash(input({ today: "2026-12-02" }))).toBe(h);
    const dated = input({ budget: { kind: "date", date: "2026-12-10", hoursPerDay: 2 } });
    expect(prepInputHash({ ...dated, today: "2026-12-02" })).not.toBe(prepInputHash(dated));
    expect(prepInputHash(input({ evidence: [] }))).not.toBe(h);
  });
});

describe("concept library", () => {
  it("has a skeleton for every interview topic, and no links", () => {
    const ids = new Set(CONCEPT_LIBRARY.map((c) => c.id));
    for (const t of INTERVIEW_TOPICS) expect(ids.has(t.id), t.id).toBe(true);
    expect(ids.size).toBe(CONCEPT_LIBRARY.length);
    for (const c of CONCEPT_LIBRARY) {
      expect(JSON.stringify(c), c.id).not.toMatch(/https?:|www\./i);
      expect(c.oneLiner.length, c.id).toBeLessThanOrEqual(140);
      expect(c.keywords.length, c.id).toBeGreaterThan(0);
      expect(c.pitfalls.length, c.id).toBeGreaterThan(0);
    }
  });
});

describe("prepPlanMarkdown", () => {
  it("renders the schedule as a checklist with statuses, the rounds and the cards", () => {
    const plan = buildPrepPlan(input());
    const first = plan.schedule.days[0]!.items[0]!.itemId;
    const md = prepPlanMarkdown(plan, { statuses: { [first]: "done" } });
    expect(md).toMatch(/^# Prep plan: Backend Engineer at Quillbyte/);
    expect(md).toContain("## Schedule");
    expect(md).toContain("- [x] ");
    expect(md).toContain("- [ ] ");
    expect(md).toContain("### 3. System design");
    expect(md).toContain("Approach: ");
    expect(md).toContain("Suggested (confirm): a story about conflict");
    expect(md).toContain("## Red flags");
    expect(md).toContain("## Questions to ask");
    expect(md).toContain("## Flashcards");
    expect(md).toContain("reported by candidates");
  });
});
