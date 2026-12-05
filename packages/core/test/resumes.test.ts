import { describe, it, expect } from "vitest";
import {
  buildCandidateSkillIndex,
  defaultArchetypesForCategory,
  lintResume,
  normalizeResumeSlug,
  parseWorkspaceSeed,
  recommendResume,
  scorePostingMulti,
  type Posting,
  type Profile,
  type Resume,
} from "../src/index.js";

const now = new Date();

function makeProfile(over: Partial<Profile["prefs"]> = {}): Profile {
  return {
    id: "00000000-0000-0000-0000-000000000010",
    tenantId: "00000000-0000-0000-0000-000000000001",
    masterResume: "Backend engineer working with Java and PostgreSQL.",
    resumeLatex: "",
    aboutText: "",
    profileEmbedding: null,
    yoe: 3,
    levelBand: "mid",
    onboardedAt: now,
    resumeFile: null,
    prefs: {
      salaryFloor: 2_000_000,
      currency: "INR",
      display: { currency: "auto", period: "year" },
      homeCountry: "IN",
      markets: ["IN"],
      contact: { firstName: "", lastName: "", email: "", phone: "", linkedin: "", github: "", portfolio: "", resumePath: "" },
      locationWeights: [{ label: "remote", weight: 1 }, { label: "india", weight: 0.9 }],
      stackMustHaves: [],
      stackProfile: ["java", "postgres"],
      remoteGeoOk: ["india_ok", "worldwide"],
      relocate: false,
      targetArchetypes: ["backend"],
      feedSize: 80,
      ...over,
    },
  };
}

function makeResume(over: Partial<Resume> & Pick<Resume, "slug" | "name">): Resume {
  return {
    id: `00000000-0000-0000-0000-0000000000${over.slug.slice(0, 2).padEnd(2, "1").replace(/[^0-9]/g, "1")}`.slice(0, 36),
    tenantId: "00000000-0000-0000-0000-000000000001",
    category: "custom",
    tags: [],
    targetArchetypes: [],
    skills: [],
    resumeText: "",
    resumeLatex: "",
    resumeFile: null,
    embedding: null,
    isDefault: false,
    createdAt: now,
    updatedAt: now,
    ...over,
  };
}

function makePosting(over: Partial<Posting> = {}): Posting {
  return {
    id: "00000000-0000-0000-0000-000000000100",
    companyId: "00000000-0000-0000-0000-000000000200",
    companyName: "ExampleCo",
    atsType: "greenhouse",
    atsJobId: "job-1",
    source: "greenhouse",
    tier: "tier1",
    title: "Backend Software Engineer",
    titleNorm: "software-engineer",
    roleArchetype: "backend",
    levelBand: "mid",
    jdText: "Build distributed services in Java, Spring Boot, Kafka, and PostgreSQL.",
    jdSkills: ["java", "spring_boot", "kafka", "postgres"],
    requirements: [
      { skill: "java", strength: "must_have" },
      { skill: "kafka", strength: "must_have" },
    ],
    location: { mode: "hybrid", city: "Bengaluru", country: "India", timezone: null, remoteGeo: "unknown", sponsorship: null, confidence: 0.9 },
    salary: { min: null, max: null, currency: "INR", source: "none", confidence: "low" },
    experience: { min: 2, max: 4 },
    applyUrl: "https://example.com/jobs/1",
    jdEmbedding: null,
    firstSeen: now,
    lastSeen: now,
    postedAt: now,
    isActive: true,
    repostCount: 0,
    canonicalId: null,
    dedupKey: "k1",
    postedByAgency: false,
    ...over,
  } as Posting;
}

describe("multi-résumé scoring & advice", () => {
  const resumes: Resume[] = [
    makeResume({
      id: "00000000-0000-0000-0000-000000000001",
      slug: "backend",
      name: "Backend SDE-2",
      category: "backend",
      targetArchetypes: defaultArchetypesForCategory("backend"),
      skills: ["java", "spring_boot", "kafka", "postgres", "redis"],
      resumeText: "Built high-throughput Java Spring Boot services with Kafka and PostgreSQL.",
      isDefault: true,
    }),
    makeResume({
      id: "00000000-0000-0000-0000-000000000002",
      slug: "ai",
      name: "AI Systems",
      category: "ai",
      targetArchetypes: defaultArchetypesForCategory("ai"),
      skills: ["python", "pytorch", "llm", "typescript", "postgres"],
      resumeText: "Built LLM agent orchestration systems in Python and TypeScript.",
    }),
    makeResume({
      id: "00000000-0000-0000-0000-000000000003",
      slug: "platform",
      name: "Platform / Infra",
      category: "platform",
      targetArchetypes: defaultArchetypesForCategory("platform"),
      skills: ["kubernetes", "docker", "terraform", "aws", "go"],
      resumeText: "Managed Kubernetes clusters, Terraform modules, and CI/CD pipelines on AWS.",
    }),
  ];

  it("picks the right winning résumé per role archetype & stack", () => {
    const profile = makeProfile();
    const backendJob = makePosting();
    const aiJob = makePosting({
      title: "AI Agent Engineer",
      roleArchetype: "data_ml",
      jdSkills: ["python", "llm", "typescript"],
      requirements: [{ skill: "python", strength: "must_have" }],
    });
    const infraJob = makePosting({
      title: "Platform Infrastructure Engineer",
      roleArchetype: "infra_devops",
      jdSkills: ["kubernetes", "terraform", "aws", "docker"],
      requirements: [{ skill: "kubernetes", strength: "must_have" }],
    });

    const bRes = scorePostingMulti(backendJob, profile, resumes);
    const aRes = scorePostingMulti(aiJob, profile, resumes);
    const iRes = scorePostingMulti(infraJob, profile, resumes);

    expect(bRes.winningResume?.slug).toBe("backend");
    expect(aRes.winningResume?.slug).toBe("ai");
    expect(iRes.winningResume?.slug).toBe("platform");
    expect(Object.keys(bRes.resumeScores).sort()).toEqual(["ai", "backend", "platform"]);
  });

  it("recommends use_as_is when winning résumé covers JD skills", () => {
    const job = makePosting();
    const res = scorePostingMulti(job, makeProfile(), resumes);
    const idx = buildCandidateSkillIndex(resumes, [], []);
    const advice = recommendResume(job, res.winningResume!, resumes, res.resumeScores, idx);
    expect(advice.action).toBe("use_as_is");
    expect(advice.resumeSlug).toBe("backend");
    expect(advice.coveragePct).toBe(100);
    expect(advice.summary).toMatch(/Apply with backend as-is/i);
  });

  it("recommends tailor when missing JD skills exist in another résumé or KB", () => {
    const job = makePosting({
      jdSkills: ["java", "spring_boot", "kafka", "kubernetes", "terraform"],
      requirements: [
        { skill: "java", strength: "must_have" },
        { skill: "kubernetes", strength: "must_have" },
      ],
    });
    const res = scorePostingMulti(job, makeProfile(), resumes);
    const idx = buildCandidateSkillIndex(resumes, [], []);
    const advice = recommendResume(job, res.winningResume!, resumes, res.resumeScores, idx);
    expect(advice.action).toBe("tailor");
    expect(advice.addableSkills.length).toBeGreaterThan(0);
    expect(advice.summary).toMatch(/Tailor backend — pull in/i);
  });

  it("recommends gap honestly when required skills exist nowhere in candidate material", () => {
    const job = makePosting({
      jdSkills: ["java", "rust", "elixir"],
      requirements: [
        { skill: "rust", strength: "must_have" },
        { skill: "elixir", strength: "must_have" },
      ],
    });
    const res = scorePostingMulti(job, makeProfile(), resumes);
    const idx = buildCandidateSkillIndex(resumes, [], []);
    const advice = recommendResume(job, res.winningResume!, resumes, res.resumeScores, idx);
    expect(advice.action).toBe("gap");
    expect(advice.missingSkills).toContain("Rust");
    expect(advice.summary).toMatch(/gap:/i);
  });

  it("lints 1-page length, long bullets, banned phrases, and JD keyword coverage", () => {
    const longBullet = "- " + "Implemented distributed backend microservice architecture ".repeat(6);
    const lint = lintResume(`SUMMARY\nJava Kafka engineer.\n${longBullet}`, {
      jdSkills: ["java", "kafka", "redis"],
      bannedPatterns: [{ pattern: "\\bdistributed\\b", why: "Avoid buzzword" }],
    });
    expect(lint.longBullets).toBe(1);
    expect(lint.issues.some((i) => i.level === "error" && i.message === "Avoid buzzword")).toBe(true);
    expect(lint.keywordCoverage?.pct).toBe(67);
    expect(lint.keywordCoverage?.miss).toContain("Redis");
  });

  it("parses Resume Workspace seed.json into clean base résumés (text + LaTeX + skills)", () => {
    const seed = {
      config: {
        header: { name: "Alex Example", location: "Bengaluru", email: "alex@example.com", phone: "+1-555-0100" },
        latex: { preamble: "\\documentclass{article}" },
      },
      resumes: [
        {
          id: "backend",
          name: "Backend SDE-2 (base)",
          kind: "base",
          category: "backend",
          tags: ["java", "kafka"],
          sections: [
            {
              title: "Experience",
              blocks: [
                { t: "org", name: "Acme", right: "Bengaluru" },
                { t: "role", title: "Software Engineer", right: "2023–Present" },
                { t: "bullets", items: [{ text: "Built Java & Kafka services on PostgreSQL" }, { text: "Hidden item", hidden: true }] },
              ],
            },
          ],
        },
        { id: "acme-tailored", name: "Acme", kind: "company", category: "backend", sections: [] },
      ],
    };
    const parsed = parseWorkspaceSeed(seed);
    expect(parsed).toHaveLength(1); // skips kind: "company" by default
    expect(parsed[0]!.slug).toBe("backend");
    expect(parsed[0]!.name).toBe("Backend SDE-2");
    expect(parsed[0]!.resumeText).toContain("Java & Kafka");
    expect(parsed[0]!.resumeText).not.toContain("Hidden item");
    expect(parsed[0]!.resumeLatex).toContain("\\documentclass{article}");
    expect(parsed[0]!.resumeLatex).toContain("\\begin{document}");
    expect(parsed[0]!.skills).toContain("java");
    expect(parsed[0]!.skills).toContain("kafka");
    expect(normalizeResumeSlug("AI / Agent Systems")).toBe("ai-agent-systems");
  });
});
