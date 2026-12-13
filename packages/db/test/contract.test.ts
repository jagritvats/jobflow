import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ProfilePrefs,
  buildPrepPlan,
  normCompany,
  priorProcess,
  type DiscoverySource,
  type Evidence,
  type InterviewProcess,
  type InterviewQuestion,
  type InterviewReport,
  type InterviewRound,
  type InterviewScope,
  type Match,
  type Profile,
  type SavedSearch,
  type SyncRunRecord,
  type TenantConfig,
} from "@jobflow/core";
import { InMemoryRepository } from "../src/memory.js";
import { openPglite } from "../src/pglite.js";
import { PgRepository } from "../src/postgres.js";
import { SYNC_RUNS_KEPT, type NewPosting, type Repository } from "../src/repository.js";

/**
 * One behavioural contract, run against every Repository implementation: the in-memory
 * repo (dev/tests) and PgRepository on PGlite (the same SQL the Postgres server runs).
 * Each test makes its own tenants, so the suites share one database per store.
 */
interface Store {
  repo: Repository;
  close(): Promise<void>;
}

const stores: Array<[string, () => Promise<Store>]> = [
  ["memory", async () => ({ repo: new InMemoryRepository(), close: async () => {} })],
  [
    "pglite",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "jobflow-contract-"));
      const repo = new PgRepository(await openPglite(dir));
      return {
        repo,
        close: async () => {
          await repo.close();
          rmSync(dir, { recursive: true, force: true });
        },
      };
    },
  ],
];

const iso = (d: unknown) => (d == null ? null : new Date(d as string | Date).toISOString());
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function profileFor(tenantId: string, over: Partial<Profile> = {}): Profile {
  return {
    id: randomUUID(),
    tenantId,
    masterResume: "",
    resumeLatex: "",
    aboutText: "",
    profileEmbedding: null,
    yoe: 0,
    levelBand: "mid",
    prefs: ProfilePrefs.parse({}),
    onboardedAt: null,
    resumeFile: null,
    ...over,
  };
}

function evidenceFor(tenantId: string, over: Partial<Evidence> = {}): Evidence {
  return {
    id: randomUUID(),
    tenantId,
    project: "Ledger",
    headline: "Cut p99 latency",
    detail: "Rewrote the hot path",
    metric: "-40%",
    tags: ["go"],
    embedding: null,
    origin: "manual",
    ...over,
  };
}

function configFor(tenantId: string, over: Partial<TenantConfig> = {}): TenantConfig {
  return {
    tenantId,
    sourcesEnabled: ["greenhouse", "lever"],
    automationFlags: { browser: "off", mode: "capture", autosubmit: false, rate: "human", tier3Sources: [] },
    llmChoice: "anthropic",
    llmModel: "",
    llmApiKey: "sk-test-123",
    llmBaseUrl: "",
    digestCadence: "daily",
    discoveryPreset: "india",
    presetFeedsDisabled: [],
    ...over,
  };
}

function searchFor(tenantId: string, name: string, over: Partial<SavedSearch> = {}): SavedSearch {
  return {
    id: randomUUID(),
    tenantId,
    name,
    query: {
      keywords: ["rust"],
      titles: [],
      mustSkills: [],
      niceSkills: [],
      locations: [],
      remote: "any",
      remoteGeo: [],
      seniority: [],
      minSalary: null,
      postedWithinDays: null,
      sources: [],
      excludeCompanies: [],
      excludeKeywords: [],
    },
    asSource: true,
    asView: true,
    cadence: "daily",
    enabled: true,
    lastRunAt: null,
    lastResult: null,
    createdAt: new Date(),
    ...over,
  };
}

function sourceFor(tenantId: string, configKey: string, over: Partial<DiscoverySource> = {}): DiscoverySource {
  return {
    id: randomUUID(),
    tenantId,
    label: "Feed",
    config: { kind: "rss", url: `https://example.com/${configKey}.xml`, company: null },
    configKey,
    enabled: true,
    lastRunAt: null,
    lastStatus: null,
    lastCount: null,
    lastError: null,
    createdAt: new Date(),
    ...over,
  };
}

function postingFor(companyId: string, over: Partial<NewPosting> = {}): NewPosting {
  return {
    companyId,
    companyName: "Acme",
    atsType: "greenhouse",
    atsJobId: randomUUID(),
    source: "greenhouse",
    tier: "tier1",
    title: "Backend Engineer",
    titleNorm: "backend-engineer",
    roleArchetype: "backend",
    levelBand: "mid",
    jdText: "build things",
    jdSkills: ["go"],
    requirements: [],
    location: { mode: "remote", city: null, country: null, timezone: null, remoteGeo: "worldwide", sponsorship: null, confidence: 0.9 },
    salary: { min: null, max: null, currency: "USD", source: "none", confidence: "low" },
    experience: { min: null, max: null },
    applyUrl: null,
    jdEmbedding: null,
    dedupKey: `acme|backend|${randomUUID()}`,
    ...over,
  };
}

// ── interview research fixtures (fictional company, example.com sources) ──
function roundOf(type: InterviewRound["type"], over: Partial<InterviewRound> = {}): InterviewRound {
  return { type, label: null, format: null, durationMin: 60, difficulty: null, topics: [], platform: null, questionCount: null, quote: null, notes: null, ...over };
}

function reportFor(tenantId: string | null, scope: InterviewScope, over: Partial<InterviewReport> = {}): InterviewReport {
  return {
    id: randomUUID(),
    tenantId,
    scope,
    basis: tenantId ? "agent" : "first_party",
    happenedAt: "2026-03",
    outcome: "unknown",
    process: { rounds: [roundOf("online_assessment", { platform: "HackerRank" }), roundOf("dsa")], timelineWeeks: 3 },
    sources: [{ kind: "web", url: "https://example.com/loops/1", fetchedAt: "2026-04-01T00:00:00.000Z", note: null }],
    sourceKey: `https://example.com/loops/${randomUUID()}`,
    ...over,
  };
}

function questionFor(tenantId: string | null, scope: InterviewScope, over: Partial<InterviewQuestion> = {}): InterviewQuestion {
  return {
    id: randomUUID(),
    tenantId,
    scope,
    roundType: "dsa",
    text: "Find the longest substring without repeating characters.",
    topics: ["dsa.sliding_window"],
    format: "coding",
    level: null,
    difficulty: 3,
    seenCount: 1,
    lastSeen: "2026-02",
    basis: tenantId ? "agent" : "first_party",
    sources: [{ kind: "web", url: "https://example.com/q/a", fetchedAt: "2026-04-01T00:00:00.000Z", note: null }],
    approach: null,
    ...over,
  };
}

describe.each(stores)("Repository contract — %s", (name, open) => {
  let store: Store;
  let repo: Repository;
  beforeAll(async () => {
    store = await open();
    repo = store.repo;
  }, 120_000);
  afterAll(async () => {
    await store?.close();
  });

  const newTenant = async (label = "t") => (await repo.createTenant({ name: label })).id;

  // ── tenants + accounts ──
  it("createTenant with an explicit id is idempotent; listTenants counts never-active tenants", async () => {
    const id = randomUUID();
    const a = await repo.createTenant({ name: "first", id });
    const b = await repo.createTenant({ name: "second", id });
    expect(b.id).toBe(id);
    expect(b.name).toBe("first");
    expect(a.lastActiveAt).toBeNull();
    expect((await repo.getTenant(id))?.name).toBe("first");

    const active = await repo.listTenants({ activeSinceDays: 7 });
    expect(active.map((t) => t.id)).toContain(id); // never marked active → counted
    await repo.touchTenantActive(id);
    const touched = await repo.getTenant(id);
    expect(touched?.lastActiveAt).not.toBeNull();
    expect((await repo.listTenants({ activeSinceDays: 7 })).map((t) => t.id)).toContain(id);
    expect((await repo.listTenants()).map((t) => t.id)).toContain(id);
  });

  it("users: emails are unique case-insensitively; only findUserByEmail exposes the hash", async () => {
    const t = await newTenant();
    const before = await repo.countUsers();
    const email = `Someone.${randomUUID().slice(0, 8)}@Example.com`;
    const u = await repo.createUser({ tenantId: t, email, passwordHash: "scrypt$hash", role: "admin" });
    expect(u.email).toBe(email.toLowerCase());
    expect(u.role).toBe("admin");
    expect("passwordHash" in u).toBe(false);
    expect(await repo.countUsers()).toBe(before + 1);

    await expect(repo.createUser({ tenantId: t, email: email.toUpperCase(), passwordHash: null, role: "member" })).rejects.toThrow(
      /already registered/,
    );

    const found = await repo.findUserByEmail(`  ${email.toUpperCase()} `);
    expect(found?.id).toBe(u.id);
    expect(found?.passwordHash).toBe("scrypt$hash");
    const got = await repo.getUser(u.id);
    expect(got?.tenantId).toBe(t);
    expect(got && "passwordHash" in got).toBe(false);

    await repo.setUserPassword(u.id, "scrypt$new");
    expect((await repo.findUserByEmail(email))?.passwordHash).toBe("scrypt$new");
    expect(await repo.findUserByEmail("nobody@example.com")).toBeNull();
  });

  it("sessions: touch extends, deleteUserSessions keeps the exception and other users", async () => {
    const t = await newTenant();
    const u1 = await repo.createUser({ tenantId: t, email: `a-${randomUUID()}@x.io`, passwordHash: null, role: "member" });
    const u2 = await repo.createUser({ tenantId: t, email: `b-${randomUUID()}@x.io`, passwordHash: null, role: "member" });
    const now = new Date();
    const mk = (id: string, userId: string) => ({
      id,
      userId,
      tenantId: t,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + 3_600_000),
      userAgent: "vitest",
      secretHash: "ab".repeat(32),
    });
    const [s1, s2, s3] = [`s1-${randomUUID()}`, `s2-${randomUUID()}`, `s3-${randomUUID()}`];
    await repo.createSession(mk(s1, u1.id));
    await repo.createSession(mk(s2, u1.id));
    await repo.createSession(mk(s3, u2.id));

    const got = await repo.getSession(s1);
    expect(got?.secretHash).toBe("ab".repeat(32));
    expect(got?.userAgent).toBe("vitest");
    expect(got?.tenantId).toBe(t);

    const later = new Date(now.getTime() + 7_200_000);
    await repo.touchSession(s1, later);
    expect(iso((await repo.getSession(s1))?.expiresAt)).toBe(later.toISOString());

    expect(await repo.deleteUserSessions(u1.id, s1)).toBe(1);
    expect(await repo.getSession(s1)).not.toBeNull();
    expect(await repo.getSession(s2)).toBeNull();
    expect(await repo.getSession(s3)).not.toBeNull();
    await repo.deleteSession(s1);
    expect(await repo.getSession(s1)).toBeNull();
  });

  it("API tokens are tenant-isolated; revoke only by the owning tenant, once", async () => {
    const [t1, t2] = [await newTenant(), await newTenant()];
    const id = `tok${randomUUID().slice(0, 8)}`;
    await repo.createApiToken({
      id,
      tenantId: t1,
      userId: null,
      name: "laptop",
      scopes: ["cli", "agent"],
      createdAt: new Date(),
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
      secretHash: "cd".repeat(32),
    });
    expect((await repo.listApiTokens(t1)).map((x) => x.id)).toEqual([id]);
    expect(await repo.listApiTokens(t2)).toEqual([]);
    expect((await repo.listApiTokens(t1))[0]).not.toHaveProperty("secretHash");
    const got = await repo.getApiToken(id);
    expect(got?.scopes).toEqual(["cli", "agent"]);
    expect(got?.secretHash).toBe("cd".repeat(32));

    await repo.touchApiToken(id);
    expect((await repo.getApiToken(id))?.lastUsedAt).not.toBeNull();

    expect(await repo.revokeApiToken(t2, id)).toBe(false);
    expect((await repo.getApiToken(id))?.revokedAt).toBeNull();
    expect(await repo.revokeApiToken(t1, id)).toBe(true);
    expect(await repo.revokeApiToken(t1, id)).toBe(false);
    expect((await repo.getApiToken(id))?.revokedAt).not.toBeNull();
  });

  // ── profile / evidence / config ──
  it("profiles are per tenant and round-trip onboardedAt, resumeFile and prefs", async () => {
    const [t1, t2] = [await newTenant(), await newTenant()];
    const onboardedAt = new Date("2026-01-02T03:04:05.000Z");
    const resumeFile = {
      key: `tenants/${t1}/resume/abcd1234-cv.pdf`,
      filename: "cv.pdf",
      mime: "application/pdf",
      sha256: "ef".repeat(32),
      bytes: 1234,
      uploadedAt: "2026-01-02T03:04:05.000Z",
    };
    const prefs = ProfilePrefs.parse({ homeCountry: "DE", markets: ["DE", "NL"], salaryFloor: 70000, currency: "EUR" });
    await repo.saveProfile(profileFor(t1, { masterResume: "resume text", onboardedAt, resumeFile, prefs, yoe: 4 }));
    await repo.saveProfile(profileFor(t2, { masterResume: "other" }));

    const p1 = await repo.getProfile(t1);
    expect(p1?.masterResume).toBe("resume text");
    expect(iso(p1?.onboardedAt)).toBe(onboardedAt.toISOString());
    expect(plain(p1?.resumeFile)).toEqual(resumeFile);
    expect(p1?.prefs.homeCountry).toBe("DE");
    expect(p1?.prefs.markets).toEqual(["DE", "NL"]);
    expect(p1?.prefs.salaryFloor).toBe(70000);
    expect(p1?.yoe).toBe(4);

    const p2 = await repo.getProfile(t2);
    expect(p2?.masterResume).toBe("other");
    expect(p2?.onboardedAt).toBeNull();
    expect(p2?.resumeFile).toBeNull();
    expect(await repo.getProfile(await newTenant())).toBeNull();

    // clearing onboardedAt / resumeFile persists
    await repo.saveProfile({ ...p1!, onboardedAt: null, resumeFile: null });
    const cleared = await repo.getProfile(t1);
    expect(cleared?.onboardedAt).toBeNull();
    expect(cleared?.resumeFile).toBeNull();
  });

  it("evidence is per tenant, upserts by id and round-trips origin", async () => {
    const [t1, t2] = [await newTenant(), await newTenant()];
    const e1 = evidenceFor(t1, { origin: "resume" });
    const e2 = evidenceFor(t2, { origin: "sample" });
    await repo.saveEvidence(e1);
    await repo.saveEvidence(e2);
    await repo.saveEvidence({ ...e1, headline: "edited" });

    const l1 = await repo.listEvidence(t1);
    expect(l1).toHaveLength(1);
    expect(l1[0]?.headline).toBe("edited");
    expect(l1[0]?.origin).toBe("resume");
    expect((await repo.listEvidence(t2))[0]?.origin).toBe("sample");

    await repo.deleteEvidence(t2, e1.id); // wrong tenant → no-op
    expect(await repo.listEvidence(t1)).toHaveLength(1);
    await repo.deleteEvidence(t1, e1.id);
    expect(await repo.listEvidence(t1)).toHaveLength(0);
  });

  it("knowledge docs are per tenant, upsert by id and round-trip kind, enabled and sourceKey", async () => {
    const [t1, t2] = [await newTenant(), await newTenant()];
    const d1 = { id: randomUUID(), tenantId: t1, title: "Experience", body: "## Payments\nOwned the ledger.", tags: ["story"], kind: "notes" as const, enabled: true, sourceKey: "file:2-experience", updatedAt: new Date() };
    const d2 = { ...d1, id: randomUUID(), title: "Wording rules", body: "- owned, never main", kind: "rules" as const, enabled: false, sourceKey: null };
    await repo.saveKnowledge(d1);
    await repo.saveKnowledge(d2);
    await repo.saveKnowledge({ ...d1, body: "edited" });
    await repo.saveKnowledge({ ...d1, tenantId: t2, title: "hijack" }); // a foreign tenant can't take an id over

    const l1 = (await repo.listKnowledge(t1)).sort((a, b) => a.title.localeCompare(b.title));
    expect(l1.map((d) => d.title)).toEqual(["Experience", "Wording rules"]);
    expect(l1[0]).toMatchObject({ body: "edited", tags: ["story"], kind: "notes", enabled: true, sourceKey: "file:2-experience" });
    expect(l1[1]).toMatchObject({ kind: "rules", enabled: false, sourceKey: null });
    expect(await repo.listKnowledge(t2)).toHaveLength(0);

    await repo.deleteKnowledge(t2, d1.id); // wrong tenant → no-op
    expect(await repo.listKnowledge(t1)).toHaveLength(2);
    await repo.deleteKnowledge(t1, d1.id);
    expect((await repo.listKnowledge(t1)).map((d) => d.title)).toEqual(["Wording rules"]);
  });

  it("interview reports: shared rows visible to all, own rows private, upsert by source key, delete only own", async () => {
    const [t1, t2] = [await newTenant(), await newTenant()];
    const co = await repo.upsertCompany({ name: "Fictional Widgets", nameNorm: `fictional-widgets-${randomUUID()}` });
    const companyName = `Fictional Widgets ${randomUUID().slice(0, 8)}`; // a name no other test uses
    const scope: InterviewScope = { companyId: co.id, companyName, archetype: "backend", level: "senior", country: "IN", segment: "product_company" };
    const shared = await repo.saveInterviewReport(reportFor(null, scope, { sourceKey: `https://example.com/hiring/${randomUUID()}` }));
    const own1 = await repo.saveInterviewReport(reportFor(t1, scope));
    const own2 = await repo.saveInterviewReport(reportFor(t2, scope));

    const forT1 = await repo.listInterviewReports(t1, { companyId: co.id });
    expect(forT1.map((r) => r.id).sort()).toEqual([shared.id, own1.id].sort());
    expect((await repo.listInterviewReports(t2, { companyId: co.id })).map((r) => r.id).sort()).toEqual([shared.id, own2.id].sort());
    // by normalized name alone (research pasted before the company was registered matches too)
    const byName = await repo.listInterviewReports(t1, { companyNameNorm: normCompany(companyName) });
    expect(byName.map((r) => r.id).sort()).toEqual([shared.id, own1.id].sort());
    const got = forT1.find((r) => r.id === own1.id)!;
    expect(got).toMatchObject({ tenantId: t1, basis: "agent", happenedAt: "2026-03", outcome: "unknown", scope });
    expect(got.process.rounds.map((r) => r.type)).toEqual(["online_assessment", "dsa"]);
    expect(got.process.rounds[0]?.platform).toBe("HackerRank");
    expect(got.sources[0]?.url).toBe("https://example.com/loops/1");

    // same (tenant, sourceKey) → updated in place: original id kept, content replaced
    const again = await repo.saveInterviewReport({ ...reportFor(t1, scope), sourceKey: own1.sourceKey, outcome: "offer" });
    expect(again.id).toBe(own1.id);
    const mine = (await repo.listInterviewReports(t1, { companyId: co.id })).filter((r) => r.tenantId === t1);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.outcome).toBe("offer");
    // the same source key under another owner is a separate row
    expect((await repo.saveInterviewReport({ ...reportFor(t2, scope), sourceKey: own1.sourceKey })).id).not.toBe(own1.id);

    // a company id that isn't in the registry is stored as null (FK)
    const ghost = await repo.saveInterviewReport(reportFor(t1, { ...scope, companyId: randomUUID() }));
    expect(ghost.scope.companyId).toBeNull();

    await repo.deleteInterviewReport(t2, own1.id); // another tenant's row → no-op
    await repo.deleteInterviewReport(t1, shared.id); // a shared row → no-op
    expect((await repo.listInterviewReports(t1, { companyId: co.id })).map((r) => r.id).sort()).toEqual([shared.id, own1.id].sort());
    await repo.deleteInterviewReport(t1, own1.id);
    expect((await repo.listInterviewReports(t1, { companyId: co.id })).map((r) => r.id)).toEqual([shared.id]);
  });

  it("interview questions: visibility, merge on the dedup key (new sources only bump seenCount), round filter, delete scoping", async () => {
    const [t1, t2] = [await newTenant(), await newTenant()];
    const co = await repo.upsertCompany({ name: "Fictional Widgets", nameNorm: `fictional-widgets-${randomUUID()}` });
    const scope: InterviewScope = { companyId: co.id, companyName: `Fictional Widgets ${randomUUID().slice(0, 8)}`, archetype: "backend", level: null, country: null, segment: null };
    const shared = await repo.saveInterviewQuestion(questionFor(null, scope, { text: "Design a rate limiter for a public API.", roundType: "system_design", format: "design", topics: ["hld.rate_limiting"] }));
    const q1 = await repo.saveInterviewQuestion(questionFor(t1, scope));

    // the same question again, from a source we already hold → not a new sighting
    const same = await repo.saveInterviewQuestion(questionFor(t1, scope, { text: "Find the longest substring, without repeating characters!" }));
    expect(same.id).toBe(q1.id);
    expect(same.seenCount).toBe(1);
    // from a new source → seenCount grows, sources merge, lastSeen is the later one
    const bumped = await repo.saveInterviewQuestion(
      questionFor(t1, scope, { lastSeen: "2026-05", sources: [{ kind: "reddit", url: "https://example.com/q/b", fetchedAt: "2026-05-02T00:00:00.000Z", note: null }] }),
    );
    expect(bumped).toMatchObject({ id: q1.id, seenCount: 2, lastSeen: "2026-05", text: q1.text });
    expect(bumped.sources.map((s) => s.url).sort()).toEqual(["https://example.com/q/a", "https://example.com/q/b"]);

    const listed = await repo.listInterviewQuestions(t1, { companyId: co.id });
    expect(listed.map((q) => q.id).sort()).toEqual([shared.id, q1.id].sort());
    expect(listed.find((q) => q.id === q1.id)).toMatchObject({ roundType: "dsa", format: "coding", topics: ["dsa.sliding_window"], difficulty: 3, basis: "agent" });
    expect((await repo.listInterviewQuestions(t1, { companyId: co.id, roundType: "system_design" })).map((q) => q.id)).toEqual([shared.id]);
    expect((await repo.listInterviewQuestions(t2, { companyId: co.id })).map((q) => q.id)).toEqual([shared.id]);

    await repo.deleteInterviewQuestion(t2, q1.id); // not t2's → no-op
    await repo.deleteInterviewQuestion(t1, shared.id); // shared → no-op
    expect(await repo.listInterviewQuestions(t1, { companyId: co.id })).toHaveLength(2);
    await repo.deleteInterviewQuestion(t1, q1.id);
    expect((await repo.listInterviewQuestions(t1, { companyId: co.id })).map((q) => q.id)).toEqual([shared.id]);
  });

  it("prep plans: one per tenant + posting, private; item statuses survive a rebuild's sync; delete takes the items", async () => {
    const [t1, t2] = [await newTenant(), await newTenant()];
    const co = await repo.upsertCompany({ name: "Acme", nameNorm: `acme-${randomUUID()}`, atsType: "greenhouse", atsSlug: "acme" });
    const posting = await repo.upsertPosting(postingFor(co.id));
    const now = new Date();
    const resume = await repo.saveResume({
      id: randomUUID(), tenantId: t1, slug: "backend", name: "Backend", category: "backend", tags: [], targetArchetypes: ["backend"],
      skills: ["go"], resumeText: "Backend engineer", resumeLatex: "", resumeFile: null, embedding: null, isDefault: true, createdAt: now, updatedAt: now,
    });
    const scope: InterviewScope = { companyId: co.id, companyName: "Acme", archetype: "backend", level: "mid", country: null, segment: "product_company" };
    const plan = buildPrepPlan({
      posting: { id: posting.id, title: posting.title, companyName: "Acme", jdSkills: ["go"], requirements: [], roleArchetype: "backend" },
      outlook: { best: priorProcess(scope), questions: [], scope },
      resume: null,
      evidence: [],
      knowledge: [],
      budget: { kind: "preset", preset: "4h" },
      track: "trad",
      today: "2026-12-01",
    });
    const rec = { id: randomUUID(), tenantId: t1, postingId: posting.id, baseResumeId: resume.id, budget: "4h", interviewDate: null, plan, inputHash: "h1" };

    const saved = await repo.savePrepPlan(rec);
    expect(saved).toMatchObject({ id: rec.id, tenantId: t1, postingId: posting.id, baseResumeId: resume.id, budget: "4h", interviewDate: null, inputHash: "h1" });
    expect(plain(saved.plan)).toEqual(plain(plan));
    expect(saved.createdAt).toBeTruthy();

    // upsert by tenant + posting: same row, new budget and hash
    const again = await repo.savePrepPlan({ ...rec, id: randomUUID(), budget: "date", interviewDate: "2026-12-20", inputHash: "h2" });
    expect(again).toMatchObject({ id: saved.id, budget: "date", interviewDate: "2026-12-20", inputHash: "h2" });
    expect(iso(again.createdAt)).toBe(iso(saved.createdAt));

    // another tenant's plan for the same posting is its own; a résumé that isn't theirs is stored as null
    const other = await repo.savePrepPlan({ ...rec, id: saved.id, tenantId: t2 });
    expect(other.id).not.toBe(saved.id);
    expect(other.baseResumeId).toBeNull();
    expect((await repo.getPrepPlan(t2, posting.id))?.id).toBe(other.id);
    expect((await repo.getPrepPlan(t1, posting.id))?.inputHash).toBe("h2");
    expect(await repo.getPrepPlan(t1, randomUUID())).toBeNull();

    // items: created as todo, statuses set per tenant
    const first = await repo.syncPrepItems(t1, saved.id, [
      { kind: "concept", ref: "hld.queues", due: null },
      { kind: "question", ref: "gen:dsa.dp", due: "2026-12-02" },
    ]);
    expect(first.map((i) => [i.kind, i.ref, i.status, i.due])).toEqual([
      ["concept", "hld.queues", "todo", null],
      ["question", "gen:dsa.dp", "todo", "2026-12-02"],
    ]);
    expect(await repo.setPrepItemStatus(t1, saved.id, "concept", "hld.queues", "done")).toMatchObject({ status: "done", due: null });
    expect(await repo.setPrepItemStatus(t1, saved.id, "question", "gen:dsa.dp", "doing")).toMatchObject({ status: "doing", due: "2026-12-02" });
    expect(await repo.setPrepItemStatus(t2, saved.id, "concept", "hld.queues", "skipped")).toBeNull(); // not t2's plan
    expect(await repo.syncPrepItems(t2, saved.id, [])).toEqual([]);
    expect(await repo.listPrepItems(t2, saved.id)).toEqual([]);

    // a rebuild: the surviving item keeps its status (due updated), the dropped one goes, a new one is todo
    const second = await repo.syncPrepItems(t1, saved.id, [
      { kind: "concept", ref: "hld.queues", due: "2026-12-03" },
      { kind: "story", ref: "behavioral.conflict:suggested", due: null },
    ]);
    expect(second.map((i) => [i.kind, i.ref, i.status, i.due])).toEqual([
      ["concept", "hld.queues", "done", "2026-12-03"],
      ["story", "behavioral.conflict:suggested", "todo", null],
    ]);
    // setting a status on an item the plan doesn't list yet creates it
    expect(await repo.setPrepItemStatus(t1, saved.id, "ask", "engineer", "done")).toMatchObject({ kind: "ask", ref: "engineer", status: "done" });
    expect(await repo.listPrepItems(t1, saved.id)).toHaveLength(3);

    // delete is per tenant and takes the items with it
    await repo.deletePrepPlan(t2, posting.id);
    expect(await repo.getPrepPlan(t2, posting.id)).toBeNull();
    expect((await repo.getPrepPlan(t1, posting.id))?.id).toBe(saved.id);
    await repo.deletePrepPlan(t1, posting.id);
    expect(await repo.getPrepPlan(t1, posting.id)).toBeNull();
    expect(await repo.listPrepItems(t1, saved.id)).toEqual([]);
  });

  it("a posting round-trips its JD-stated interview process; updatePostingNormalized rewrites it only when given", async () => {
    const co = await repo.upsertCompany({ name: "Acme", nameNorm: `acme-${randomUUID()}`, atsType: "greenhouse", atsSlug: "acme" });
    const process: InterviewProcess = {
      rounds: [roundOf("recruiter_screen", { label: "Recruiter screen", quote: "Recruiter screen (30 min)" }), roundOf("system_design")],
      totalRounds: 2,
      timelineWeeks: null,
      basis: "stated",
      sources: [{ kind: "jd", url: null, fetchedAt: "2026-04-01T00:00:00.000Z", note: "the job description lists these steps" }],
      reportCount: 0,
      observedFrom: "2026-04-01T00:00:00.000Z",
      observedTo: "2026-04-01T00:00:00.000Z",
      confidence: 0.9,
      scope: { companyId: null, companyName: "Acme", archetype: "backend", level: "mid", country: null, segment: null },
      parseVersion: 1,
    };
    const p = await repo.upsertPosting(postingFor(co.id, { interviewProcess: process }));
    expect((await repo.getPosting(p.id))?.interviewProcess).toEqual(process);
    // omitted → kept
    await repo.updatePostingNormalized(p.id, { location: p.location, postedByAgency: false });
    expect((await repo.getPosting(p.id))?.interviewProcess?.rounds).toHaveLength(2);
    // null → cleared
    await repo.updatePostingNormalized(p.id, { location: p.location, postedByAgency: false, interviewProcess: null });
    expect((await repo.getPosting(p.id))?.interviewProcess ?? null).toBeNull();
  });

  it("resumes are per tenant, upsert by slug/id, switch default, and persist on match rows", async () => {
    const [t1, t2] = [await newTenant(), await newTenant()];
    const created = new Date(Date.now() - 60_000);
    const now = new Date();
    const r1 = {
      id: randomUUID(), tenantId: t1, slug: "backend", name: "Backend SDE-2",
      category: "backend" as const, tags: ["java"], targetArchetypes: ["backend" as const],
      skills: ["java", "kafka"], resumeText: "Java backend", resumeLatex: "\\documentclass{article}",
      resumeFile: null, embedding: [0.1, 0.2], isDefault: true, createdAt: created, updatedAt: created,
    };
    const r2 = { ...r1, id: randomUUID(), slug: "ai", name: "AI Systems", category: "ai" as const, isDefault: false, skills: ["python", "llm"], createdAt: now, updatedAt: now };
    const s1 = await repo.saveResume(r1);
    const s2 = await repo.saveResume(r2);
    // re-saving by slug updates in place: same id, original createdAt kept
    const again = await repo.saveResume({ ...r1, id: randomUUID(), name: "Backend Updated", createdAt: now, updatedAt: now });
    expect(again.id).toBe(s1.id);
    // id of one row + slug of another: the slug's row is updated, the id's row is left alone
    const clash = await repo.saveResume({ ...r2, id: s1.id, slug: "ai", name: "AI Renamed", createdAt: now, updatedAt: now });
    expect(clash.id).toBe(s2.id);
    // foreign tenant cannot hijack id
    await repo.saveResume({ ...s1, tenantId: t2, slug: "hijack", name: "Hijack" });

    const list1 = await repo.listResumes(t1);
    expect(list1).toHaveLength(2);
    expect(list1[0]?.slug).toBe("backend");
    expect(list1[0]?.name).toBe("Backend Updated");
    expect(list1[0]?.embedding).toEqual([0.1, 0.2]);
    expect(iso(list1[0]?.createdAt)).toBe(iso(created));
    expect(list1[1]?.name).toBe("AI Renamed");
    expect((await repo.getResumeBySlug(t1, "AI"))?.id).toBe(s2.id);
    expect(await repo.listResumes(t2)).toEqual([]);

    await repo.setDefaultResume(t1, s2.id);
    const afterDefault = await repo.listResumes(t1);
    expect(afterDefault[0]?.slug).toBe("ai");
    expect(afterDefault[0]?.isDefault).toBe(true);
    expect(afterDefault[1]?.isDefault).toBe(false);

    // match rows carry the winning résumé + per-résumé scores + advice
    const co = await repo.upsertCompany({ name: "Resume Co", nameNorm: `resume-co-${randomUUID()}` });
    const posting = await repo.upsertPosting(postingFor(co.id, { jdEmbedding: [0.5, 0.5] }));
    const match: Match = {
      id: randomUUID(), tenantId: t1, postingId: posting.id, score: 81,
      scoreBreakdown: { semantic: 0, stackAdjacency: 0, archetype: 0, seniority: 0, location: 0, freshness: 0, salary: 0, sourceTrust: 0.7 },
      rulePass: true, whyFit: null, gap: null, stackNote: null, levelNote: null, redFlags: [],
      resumeId: s1.id, resumeSlug: "backend", resumeScores: { backend: 81, ai: 70 },
      resumeAdvice: {
        action: "use_as_is", resumeSlug: "backend", resumeName: "Backend Updated", score: 81, runnerUp: null,
        coveredSkills: ["Go"], addableSkills: [], missingSkills: [], coveragePct: 100, summary: "Apply with backend as-is",
      },
      generatedAt: new Date(),
    };
    await repo.saveMatches([match]);
    const [listed] = await repo.listMatches(t1);
    expect(listed?.resumeId).toBe(s1.id);
    expect(listed?.resumeSlug).toBe("backend");
    expect(listed?.resumeScores).toEqual({ backend: 81, ai: 70 });
    expect(listed?.resumeAdvice?.action).toBe("use_as_is");
    // feed rows never carry the JD embedding, in either store
    expect(listed?.posting.jdEmbedding ?? null).toBeNull();
    expect((await repo.listMatchesForPostings(t1, [posting.id]))[0]?.resumeId).toBe(s1.id);

    // an application and drafts remember the base résumé
    await repo.upsertApplication({
      id: randomUUID(), tenantId: t1, postingId: posting.id, status: "saved", appliedVia: null, tailoredResumeUrl: null,
      resumeVariant: null, baseResumeId: s1.id, answers: {}, submittedAt: null, nextAction: null, nextActionAt: null, outcome: null,
    });
    const draft = (base: string | null, content: string) => ({
      id: randomUUID(), tenantId: t1, postingId: posting.id, baseResumeId: base, kind: "resume_md" as const,
      prompt: "", content, model: "builtin", inputHash: content, createdAt: new Date(),
    });
    await repo.saveGeneration(draft(s1.id, "from backend"));
    await sleep(5);
    await repo.saveGeneration(draft(s2.id, "from ai"));
    await sleep(5);
    await repo.saveGeneration(draft(null, "from profile"));
    // per-base slots: switching base never overwrites the other base's draft
    expect((await repo.getGeneration(t1, posting.id, "resume_md", "", s1.id))?.content).toBe("from backend");
    expect((await repo.getGeneration(t1, posting.id, "resume_md", "", s2.id))?.content).toBe("from ai");
    expect((await repo.getGeneration(t1, posting.id, "resume_md", "", null))?.content).toBe("from profile");
    // omitted base: the newest draft in the slot, whatever its base (legacy callers)
    expect((await repo.getGeneration(t1, posting.id, "resume_md"))?.content).toBe("from profile");
    await repo.saveGeneration(draft(s1.id, "from backend v2"));
    expect((await repo.listGenerations(t1, posting.id)).map((g) => g.content).sort()).toEqual(["from ai", "from backend v2", "from profile"]);

    // wrong tenant delete is a no-op
    await repo.deleteResume(t2, s1.id);
    expect(await repo.listResumes(t1)).toHaveLength(2);
    expect((await repo.listMatchesForPostings(t1, [posting.id]))[0]?.resumeId).toBe(s1.id);
    // deleting clears the pointers (rows kept) and drops the drafts made from it
    await repo.deleteResume(t1, s1.id);
    expect((await repo.listResumes(t1)).map((r) => r.slug)).toEqual(["ai"]);
    const m2 = (await repo.listMatchesForPostings(t1, [posting.id]))[0];
    expect(m2?.resumeId ?? null).toBeNull();
    expect(m2?.resumeScores).toEqual({ backend: 81, ai: 70 });
    expect((await repo.getApplicationByPosting(t1, posting.id))?.baseResumeId ?? null).toBeNull();
    expect((await repo.listGenerations(t1, posting.id)).map((g) => g.content).sort()).toEqual(["from ai", "from profile"]);
  });

  it("findPostingIdsByPrefix finds active postings by id prefix, capped, without wildcards", async () => {
    const co = await repo.upsertCompany({ name: "Prefix Co", nameNorm: `prefix-${randomUUID()}` });
    const p = await repo.upsertPosting(postingFor(co.id));
    expect(await repo.findPostingIdsByPrefix(p.id.slice(0, 13))).toContain(p.id);
    expect(await repo.findPostingIdsByPrefix(p.id.slice(0, 13).toUpperCase())).toContain(p.id);
    expect(await repo.findPostingIdsByPrefix("%")).toEqual([]);
    expect((await repo.findPostingIdsByPrefix("", 5)).length).toBe(0);
    expect((await repo.findPostingIdsByPrefix(p.id.slice(0, 1), 1)).length).toBeLessThanOrEqual(1);
    await repo.retirePostings([p.id]);
    expect(await repo.findPostingIdsByPrefix(p.id)).toEqual([]);
  });

  it("iterateActivePostings pages the active corpus by id — full rows or summaries — and survives writes mid-pass", async () => {
    const co = await repo.upsertCompany({ name: "Pager Co", nameNorm: `pager-${randomUUID()}` });
    const made: Array<Awaited<ReturnType<Repository["upsertPosting"]>>> = [];
    for (let i = 0; i < 7; i++) {
      made.push(await repo.upsertPosting(postingFor(co.id, { jdText: `jd ${i}`, jdEmbedding: i % 2 ? [0.25, 0.5, i] : null })));
    }
    await repo.retirePostings([made[3]!.id]);
    const expected = (await repo.listActivePostings()).map((p) => p.id).sort();

    const full = [];
    let batches = 0;
    for await (const batch of repo.iterateActivePostings({ batchSize: 3 })) {
      expect(batch.length).toBeGreaterThan(0);
      expect(batch.length).toBeLessThanOrEqual(3);
      batches++;
      // rewriting a row already yielded must not skip or repeat any
      await repo.updatePostingSalary(batch[0]!.id, { min: 1000, max: 2000, currency: "USD", source: "jd_direct", confidence: "high" });
      full.push(...batch);
    }
    expect(batches).toBe(Math.ceil(expected.length / 3));
    expect(full.map((p) => p.id)).toEqual(expected); // ascending id, every active row once
    expect(full.map((p) => p.id)).not.toContain(made[3]!.id);
    const one = full.find((p) => p.id === made[1]!.id)!;
    expect(one.jdText).toBe("jd 1");
    expect(one.jdEmbedding).toEqual([0.25, 0.5, 1]);

    const sums = [];
    for await (const batch of repo.iterateActivePostings({ batchSize: 4, fields: "summary" })) sums.push(...batch);
    expect(sums.map((s) => s.id)).toEqual(expected);
    const s1 = sums.find((s) => s.id === made[1]!.id)!;
    expect("jdText" in s1).toBe(false);
    expect("jdEmbedding" in s1).toBe(false);
    expect(s1.jdEmbeddingDims).toBe(3);
    expect(sums.find((s) => s.id === made[0]!.id)!.jdEmbeddingDims ?? null).toBeNull();
    // everything else is the full row's
    const { jdText: _t, jdEmbedding: _e, ...rest } = (await repo.getPosting(made[1]!.id))!;
    const { jdEmbeddingDims: _d, ...sumRest } = s1;
    expect(plain(sumRest)).toEqual(plain(rest));
  });

  it("getPostingEmbeddings returns stored vectors for the ids asked, skipping unembedded and unknown ones", async () => {
    const co = await repo.upsertCompany({ name: "Vector Co", nameNorm: `vector-${randomUUID()}` });
    const a = await repo.upsertPosting(postingFor(co.id, { jdEmbedding: [0.5, -0.25] }));
    const b = await repo.upsertPosting(postingFor(co.id, { jdEmbedding: null }));
    const got = await repo.getPostingEmbeddings([a.id, b.id, randomUUID()]);
    expect([...got.keys()]).toEqual([a.id]);
    expect(got.get(a.id)).toEqual([0.5, -0.25]);
    expect((await repo.getPostingEmbeddings([])).size).toBe(0);
  });

  it("config round-trips the discovery preset, disabled preset feeds and the LLM key", async () => {
    const [t1, t2] = [await newTenant(), await newTenant()];
    await repo.saveConfig(configFor(t1, { discoveryPreset: "eu-uk", discoveryPresets: ["eu-uk", "global-remote"], presetFeedsDisabled: ["telegram", "hn"] }));
    await repo.saveConfig(configFor(t2));
    const c1 = await repo.getConfig(t1);
    expect(c1?.discoveryPreset).toBe("eu-uk");
    expect(c1?.discoveryPresets).toEqual(["eu-uk", "global-remote"]);
    expect(c1?.presetFeedsDisabled).toEqual(["telegram", "hn"]);
    expect(c1?.llmApiKey).toBe("sk-test-123");
    expect(c1?.sourcesEnabled).toEqual(["greenhouse", "lever"]);
    expect((await repo.getConfig(t2))?.discoveryPreset).toBe("india");
    expect(await repo.getConfig(await newTenant())).toBeNull();
  });

  // ── saved searches ──
  it("saved searches: tenant isolation, case-insensitive name clash, run recording", async () => {
    const [t1, t2] = [await newTenant(), await newTenant()];
    const a = searchFor(t1, "Rust remote");
    await repo.saveSavedSearch(a);
    await expect(repo.saveSavedSearch(searchFor(t1, "rust REMOTE"))).rejects.toThrow(/already exists/);
    await repo.saveSavedSearch(searchFor(t2, "Rust remote")); // same name, other tenant: fine
    const b = searchFor(t1, "Berlin backend", { asSource: false });
    await repo.saveSavedSearch(b);

    expect((await repo.listSavedSearches(t1)).map((s) => s.name)).toEqual(["Berlin backend", "Rust remote"]);
    expect(await repo.getSavedSearch(t2, a.id)).toBeNull();
    const got = await repo.getSavedSearch(t1, a.id);
    expect(got?.query.keywords).toEqual(["rust"]);

    // renaming itself to a case variant of its own name is not a clash
    await repo.saveSavedSearch({ ...a, name: "RUST remote", enabled: false });
    expect((await repo.getSavedSearch(t1, a.id))?.name).toBe("RUST remote");
    // another tenant can't overwrite the row by id
    await expect(repo.saveSavedSearch({ ...a, tenantId: t2, name: "hijack" })).rejects.toThrow();
    expect((await repo.getSavedSearch(t1, a.id))?.name).toBe("RUST remote");

    await repo.recordSavedSearchRun(t2, b.id, { found: 99 }); // wrong tenant → no-op
    expect((await repo.getSavedSearch(t1, b.id))?.lastRunAt).toBeNull();
    await repo.recordSavedSearchRun(t1, b.id, { found: 3 });
    const ran = await repo.getSavedSearch(t1, b.id);
    expect(ran?.lastRunAt).not.toBeNull();
    expect(ran?.lastResult).toEqual({ found: 3 });

    const all = (await repo.listAllSourceSearches()).map((s) => s.id);
    expect(all).not.toContain(a.id); // disabled
    expect(all).not.toContain(b.id); // view only

    await repo.deleteSavedSearch(t2, b.id); // wrong tenant → no-op
    expect(await repo.getSavedSearch(t1, b.id)).not.toBeNull();
    await repo.deleteSavedSearch(t1, b.id);
    expect(await repo.getSavedSearch(t1, b.id)).toBeNull();
  });

  // ── discovery sources ──
  it("discovery sources dedupe by (tenant, configKey) and stay tenant-scoped", async () => {
    const [t1, t2] = [await newTenant(), await newTenant()];
    const key = `k-${randomUUID()}`;
    const first = sourceFor(t1, key, { label: "first" });
    expect((await repo.saveDiscoverySource(first)).id).toBe(first.id);
    const again = await repo.saveDiscoverySource(sourceFor(t1, key, { label: "second" }));
    expect(again.id).toBe(first.id);
    expect(again.label).toBe("first");
    const other = sourceFor(t2, key);
    expect((await repo.saveDiscoverySource(other)).id).toBe(other.id); // other tenant: own row

    expect((await repo.listDiscoverySources(t1)).map((s) => s.id)).toEqual([first.id]);
    expect((await repo.listDiscoverySources(t1))[0]?.config).toEqual(first.config);
    await expect(repo.saveDiscoverySource({ ...first, tenantId: t2, configKey: `x-${randomUUID()}` })).rejects.toThrow();

    await repo.recordDiscoverySourceRun(first.id, { status: "error", count: 0, error: "boom" });
    const ran = (await repo.listDiscoverySources(t1))[0];
    expect(ran?.lastStatus).toBe("error");
    expect(ran?.lastCount).toBe(0);
    expect(ran?.lastError).toBe("boom");
    expect(ran?.lastRunAt).not.toBeNull();

    await repo.saveDiscoverySource({ ...first, enabled: false });
    const enabled = (await repo.listAllEnabledDiscoverySources()).map((s) => s.id);
    expect(enabled).toContain(other.id);
    expect(enabled).not.toContain(first.id);

    await repo.deleteDiscoverySource(t2, first.id); // wrong tenant → no-op
    expect(await repo.listDiscoverySources(t1)).toHaveLength(1);
    await repo.deleteDiscoverySource(t1, first.id);
    expect(await repo.listDiscoverySources(t1)).toHaveLength(0);
  });

  // ── follows ──
  it("company follows are an idempotent per-tenant overlay", async () => {
    const [t1, t2] = [await newTenant(), await newTenant()];
    const co = await repo.upsertCompany({ name: "Follow Co", nameNorm: `follow-${randomUUID()}` });
    await repo.followCompany(t1, co.id);
    await repo.followCompany(t1, co.id);
    expect(await repo.listFollowedCompanyIds(t1)).toEqual([co.id]);
    expect(await repo.listFollowedCompanyIds(t2)).toEqual([]);
    await repo.unfollowCompany(t2, co.id);
    expect(await repo.listFollowedCompanyIds(t1)).toEqual([co.id]);
    await repo.unfollowCompany(t1, co.id);
    expect(await repo.listFollowedCompanyIds(t1)).toEqual([]);
  });

  // ── command plane ──
  it("claimJob honours the tenant filter; requeueStuckJobs re-queues only old running jobs", async () => {
    const [t1, t2] = [await newTenant(), await newTenant()];
    const j1 = await repo.enqueueJob({ tenantId: t1, type: "tier3_poll", runtime: "local" });
    const j2 = await repo.enqueueJob({ tenantId: t2, type: "tier3_poll", runtime: "local" });

    const c2 = await repo.claimJob("local", { tenantId: t2 });
    expect(c2?.id).toBe(j2.id);
    expect(c2?.status).toBe("running");
    expect(await repo.claimJob("local", { tenantId: t2 })).toBeNull();
    expect(await repo.claimJob("cloud", { tenantId: t1 })).toBeNull(); // wrong runtime

    const c1 = await repo.claimJob("local", { tenantId: t1 });
    expect(c1?.id).toBe(j1.id);

    expect(await repo.requeueStuckJobs("local", 60)).toBe(0); // just picked — not stuck
    await sleep(30);
    expect(await repo.requeueStuckJobs("local", 0.0002)).toBe(2); // 12 ms
    const again = await repo.claimJob("local", { tenantId: t1 });
    expect(again?.id).toBe(j1.id);
    await repo.completeJob(j1.id, "done", { result: { ok: true } });
    expect((await repo.listJobs(t1))[0]?.status).toBe("done");
    // drain t2's re-queued job so nothing is left running/queued
    expect((await repo.claimJob("local", { tenantId: t2 }))?.id).toBe(j2.id);
    await repo.completeJob(j2.id, "error", { error: "x" });
  });

  // ── postings (shared global) ──
  it("posting upsert is idempotent and markStale / invalidate behave", async () => {
    const co = await repo.upsertCompany({ name: "Acme", nameNorm: `acme-${randomUUID()}`, atsType: "greenhouse", atsSlug: "acme" });
    const np = postingFor(co.id);
    const p = await repo.upsertPosting(np);
    const p2 = await repo.upsertPosting(np);
    expect(p2.id).toBe(p.id);
    expect(p2.repostCount).toBe(0);
    expect((await repo.listPostingsByCompany(co.id)).map((x) => x.id)).toEqual([p.id]);

    const t = await newTenant();
    const m: Match = {
      id: randomUUID(),
      tenantId: t,
      postingId: p.id,
      score: 77,
      scoreBreakdown: { semantic: 0, stackAdjacency: 0, archetype: 0, seniority: 0, location: 0, freshness: 0, salary: 0, sourceTrust: 0.7 },
      rulePass: true,
      whyFit: null,
      gap: null,
      stackNote: null,
      levelNote: null,
      redFlags: [],
      generatedAt: new Date(),
    };
    await repo.saveMatches([m]);
    expect((await repo.listMatches(t)).map((x) => x.postingId)).toEqual([p.id]);
    expect(await repo.listMatches(await newTenant())).toEqual([]);
    // a posting that became a duplicate keeps its old match row, but the feed doesn't list it
    const co2 = await repo.upsertCompany({ name: "Acme Two", nameNorm: `acme2-${randomUUID()}`, atsType: "greenhouse", atsSlug: "acme2" });
    const other = await repo.upsertPosting({ ...np, companyId: co2.id, atsJobId: `${np.atsJobId}-canon` });
    await repo.setCanonical(p.id, other.id);
    expect(await repo.listMatches(t)).toEqual([]);
    await repo.setCanonical(p.id, null);
    expect((await repo.listMatches(t)).map((x) => x.postingId)).toEqual([p.id]);

    await repo.invalidatePosting(p.id, "spam");
    expect((await repo.getPosting(p.id))?.status).toBe("invalidated");
    expect(await repo.listMatches(t)).toEqual([]);
    await repo.revalidatePosting(p.id);
    expect((await repo.getPosting(p.id))?.status).toBe("active");

    expect(await repo.markStale(co.id, [])).toBe(1);
    const stale = await repo.getPosting(p.id);
    expect(stale?.isActive).toBe(false);
    expect(stale?.status).toBe("stale");
    await repo.upsertPosting(np); // re-seen → active again
    expect((await repo.getPosting(p.id))?.status).toBe("active");
  });

  it("a re-upsert refreshes the dedup key and company spelling but keeps the row's identity", async () => {
    const co = await repo.upsertCompany({ name: "Acme", nameNorm: `acme-${randomUUID()}`, atsType: "greenhouse", atsSlug: "acme" });
    const other = await repo.upsertCompany({ name: "Acme Two", nameNorm: `acme2-${randomUUID()}`, atsType: "greenhouse", atsSlug: "acme2" });
    const np = postingFor(co.id, { dedupKey: "acme|software-engineer|blr" });
    const p = await repo.upsertPosting(np);
    // the same req re-polled after a key change (and via another company row), retitled
    const again = await repo.upsertPosting({
      ...np,
      companyId: other.id,
      companyName: "Acme Inc",
      source: "lever",
      tier: "tier2",
      title: "Backend Engineer, Payments",
      dedupKey: "acme|backend-engineer-payments|bengaluru",
    });
    expect(again.id).toBe(p.id);
    const stored = await repo.getPosting(p.id);
    expect(stored?.dedupKey).toBe("acme|backend-engineer-payments|bengaluru");
    expect(stored?.companyName).toBe("Acme Inc");
    expect(stored?.title).toBe("Backend Engineer, Payments");
    expect(stored?.companyId).toBe(co.id);
    expect(stored?.source).toBe("greenhouse");
    expect(stored?.tier).toBe("tier1");
    expect(iso(stored?.firstSeen)).toBe(iso(p.firstSeen));
  });

  it("setCanonical points a duplicate at its canonical and null clears the pointer", async () => {
    const co = await repo.upsertCompany({ name: "Acme", nameNorm: `acme-${randomUUID()}`, atsType: "greenhouse", atsSlug: "acme" });
    const a = await repo.upsertPosting(postingFor(co.id));
    const b = await repo.upsertPosting(postingFor(co.id));
    await repo.setCanonical(b.id, a.id);
    expect((await repo.getPosting(b.id))?.canonicalId).toBe(a.id);
    // a re-poll doesn't drop the pointer: only the deduper decides it
    await repo.upsertPosting({ ...postingFor(co.id), atsJobId: b.atsJobId });
    expect((await repo.getPosting(b.id))?.canonicalId).toBe(a.id);
    await repo.setCanonical(b.id, null);
    expect((await repo.getPosting(b.id))?.canonicalId).toBeNull();
    await repo.setCanonical(b.id, null); // idempotent
    expect((await repo.getPosting(b.id))?.canonicalId).toBeNull();
    expect((await repo.getPosting(a.id))?.canonicalId).toBeNull();
  });

  it("postings round-trip every country + the location text; updatePostingNormalized rewrites only those", async () => {
    const co = await repo.upsertCompany({ name: "Acme", nameNorm: `acme-${randomUUID()}`, atsType: "greenhouse", atsSlug: "acme" });
    const base = postingFor(co.id);
    const np: NewPosting = {
      ...base,
      atsJobId: `loc-${randomUUID()}`,
      locationRaw: "Hybrid - Austin, TX; London, United Kingdom",
      location: { ...base.location, mode: "hybrid", city: "Austin", country: "United States", countries: ["US", "GB"] },
    };
    const p = await repo.upsertPosting(np);
    expect(p.location.countries).toEqual(["US", "GB"]);
    expect(p.locationRaw).toBe("Hybrid - Austin, TX; London, United Kingdom");
    const lastSeen = (await repo.getPosting(p.id))!.lastSeen;
    await repo.updatePostingNormalized(p.id, {
      location: { ...p.location, city: "London", country: "Europe", countries: ["GB"] },
      postedByAgency: true,
    });
    const got = await repo.getPosting(p.id);
    expect(got?.location).toMatchObject({ city: "London", country: "Europe", countries: ["GB"] });
    expect(got?.postedByAgency).toBe(true);
    expect(got?.locationRaw).toBe("Hybrid - Austin, TX; London, United Kingdom");
    expect(got?.lastSeen).toEqual(lastSeen); // no lifecycle side effects
    // a location with no countries reads back without the field (older rows alike)
    await repo.updatePostingNormalized(p.id, { location: { ...p.location, countries: undefined }, postedByAgency: false });
    expect((await repo.getPosting(p.id))?.location.countries).toBeUndefined();
  });

  it("updatePostingNormalized rewrites the title / JD derivations when given, and leaves omitted ones", async () => {
    const co = await repo.upsertCompany({ name: "Acme", nameNorm: `acme-${randomUUID()}`, atsType: "greenhouse", atsSlug: "acme" });
    const p = await repo.upsertPosting({ ...postingFor(co.id), atsJobId: `tax-${randomUUID()}` });
    const lastSeen = (await repo.getPosting(p.id))!.lastSeen;
    await repo.updatePostingNormalized(p.id, {
      location: p.location,
      postedByAgency: false,
      title: "Data Analyst & Reporting",
      titleNorm: "data-analyst-reporting",
      roleArchetype: "data_analytics",
      levelBand: null,
      jdText: "SQL & Tableau, 3+ years.",
      jdSkills: ["sql", "tableau"],
      requirements: [{ skill: "sql", strength: "must_have" }],
      experience: { min: 3, max: null },
      dedupKey: "acme|x~analyst-data|onsite:na",
    });
    const got = (await repo.getPosting(p.id))!;
    expect(got).toMatchObject({
      title: "Data Analyst & Reporting", titleNorm: "data-analyst-reporting", roleArchetype: "data_analytics", levelBand: null,
      jdText: "SQL & Tableau, 3+ years.", jdSkills: ["sql", "tableau"], requirements: [{ skill: "sql", strength: "must_have" }],
      experience: { min: 3, max: null }, dedupKey: "acme|x~analyst-data|onsite:na",
    });
    expect(got.lastSeen).toEqual(lastSeen);
    // omitted fields stay as stored
    await repo.updatePostingNormalized(p.id, { location: p.location, postedByAgency: true });
    expect((await repo.getPosting(p.id))!).toMatchObject({ title: "Data Analyst & Reporting", jdSkills: ["sql", "tableau"], postedByAgency: true });
  });

  it("keeps sync-run history: upsert by id, newest first, pruned to the newest SYNC_RUNS_KEPT", async () => {
    const run = (i: number, status: SyncRunRecord["status"] = "done"): SyncRunRecord => {
      const startedAt = Date.UTC(2026, 0, 1, 0, i);
      return {
        id: `run-${name}-${i}`,
        trigger: "manual",
        origin: "web",
        status,
        startedAt: new Date(startedAt),
        finishedAt: status === "running" ? null : new Date(startedAt + 30_000),
        summary: {
          runId: `run-${name}-${i}`,
          trigger: "manual",
          origin: "web",
          status,
          startedAt,
          finishedAt: status === "running" ? null : startedAt + 30_000,
          cancelRequested: false,
          phase: null,
          phases: [{ id: "boards", status: "done", startedAt, finishedAt: startedAt + 1 }],
          boards: { total: 3, done: 2, failed: 1, notDue: 0, deferred: 0, skipped: 0, inFlight: [] },
          feeds: { total: 1, done: 1, failed: 0 },
          postings: { fetched: 10, new: i, updated: 2, gone: 0, expired: 0 },
          resolved: 0,
          timing: { elapsedMs: 30_000, etaMs: null, budgetMs: null, avgBoardMs: 900, concurrency: 8 },
          errors: [{ source: "Acme", message: "timed out", tenantIds: ["t1"] }],
          sources: { remotive: { label: "remotive", kind: "feed", status: "ok", fetched: 4, created: 1, ms: 100, error: null } },
          message: "ok",
        },
      };
    };
    await repo.saveSyncRun(run(1, "running"));
    await repo.saveSyncRun(run(1, "done")); // the same run, finished: replaced, not duplicated
    await repo.saveSyncRun(run(2, "cancelled"));
    const got = (await repo.listSyncRuns(10)).filter((r) => r.id.startsWith(`run-${name}-`));
    expect(got.map((r) => [r.id, r.status])).toEqual([
      [`run-${name}-2`, "cancelled"],
      [`run-${name}-1`, "done"],
    ]);
    expect(got[1]?.summary.postings.new).toBe(1);
    expect(got[1]?.summary.errors[0]?.tenantIds).toEqual(["t1"]);
    expect(iso(got[1]?.finishedAt)).toBe(new Date(Date.UTC(2026, 0, 1, 0, 1) + 30_000).toISOString());
    for (let i = 3; i < SYNC_RUNS_KEPT + 5; i++) await repo.saveSyncRun(run(i));
    const all = await repo.listSyncRuns(SYNC_RUNS_KEPT + 10);
    expect(all.length).toBeLessThanOrEqual(SYNC_RUNS_KEPT);
    expect(all[0]?.id).toBe(`run-${name}-${SYNC_RUNS_KEPT + 4}`);
    expect(all.some((r) => r.id === `run-${name}-1`)).toBe(false);
  });

  it("a stated salary keeps how it was stated (period / basis / equity); annual figures unchanged", async () => {
    const co = await repo.upsertCompany({ name: "Units Co", nameNorm: `units-${randomUUID()}` });
    const p = await repo.upsertPosting(
      postingFor(co.id, {
        salary: { min: 66_000, max: 78_000, currency: "EUR", source: "jd_direct", confidence: "high", period: "month", basis: "ote", equity: true },
      }),
    );
    expect((await repo.getPosting(p.id))?.salary).toMatchObject({ min: 66_000, max: 78_000, currency: "EUR", period: "month", basis: "ote", equity: true });
    await repo.updatePostingSalary(p.id, { min: 104_000, max: 145_600, currency: "USD", source: "jd_direct", confidence: "medium_high", period: "hour", basis: null, equity: false });
    expect((await repo.getPosting(p.id))?.salary).toMatchObject({ min: 104_000, max: 145_600, period: "hour", equity: false });
    // a band written without the new fields (an older writer) reads back as before: no period
    const legacy = await repo.upsertPosting(postingFor(co.id, { salary: { min: 1, max: 2, currency: "USD", source: "jd_direct", confidence: "low" } }));
    const got = (await repo.getPosting(legacy.id))?.salary;
    expect(got?.period).toBeUndefined();
    expect(got?.basis ?? null).toBeNull();
  });

  it("store meta: absent → null, set, overwrite (no TTL)", async () => {
    const key = `test_${randomUUID()}`;
    expect(await repo.getStoreMeta(key)).toBeNull();
    await repo.setStoreMeta(key, "1");
    expect(await repo.getStoreMeta(key)).toBe("1");
    await repo.setStoreMeta(key, "2");
    expect(await repo.getStoreMeta(key)).toBe("2");
  });

  if (name === "pglite") {
    it("encrypts the LLM key at rest when JOBFLOW_SECRET_KEY is set (callers see plaintext)", async () => {
      const pg = repo as PgRepository;
      const t = await newTenant();
      const prev = process.env.JOBFLOW_SECRET_KEY;
      process.env.JOBFLOW_SECRET_KEY = Buffer.alloc(32, 7).toString("base64");
      try {
        await repo.saveConfig(configFor(t, { llmApiKey: "sk-secret-value" }));
        const { rows } = await pg.client.query("select llm_api_key, llm_api_key_enc from tenant_config where tenant_id = $1", [t]);
        expect(rows[0]?.llm_api_key).toBe("");
        expect(String(rows[0]?.llm_api_key_enc)).toMatch(/^v1:/);
        expect(String(rows[0]?.llm_api_key_enc)).not.toContain("sk-secret-value");
        expect((await repo.getConfig(t))?.llmApiKey).toBe("sk-secret-value");
      } finally {
        if (prev === undefined) delete process.env.JOBFLOW_SECRET_KEY;
        else process.env.JOBFLOW_SECRET_KEY = prev;
      }
      // legacy plaintext rows still read back without a key
      const legacy = await newTenant();
      await repo.saveConfig(configFor(legacy, { llmApiKey: "sk-plain" }));
      expect((await repo.getConfig(legacy))?.llmApiKey).toBe("sk-plain");
    });
  }
});
