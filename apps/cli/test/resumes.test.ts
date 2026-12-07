import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { InMemoryRepository } from "@jobflow/db";
import { normCompany, normalizePosting, type RawPosting } from "@jobflow/core";
import { toNewPosting } from "@jobflow/pipeline";
import { run, tempDir } from "./helpers.js";

const embed = Object.assign(async () => [1, 0, 0], { id: "test" });

async function seedPosting(
  repo: InMemoryRepository,
  n: number,
  title: string,
  jdText: string,
  companyName = `Acme ${n}`,
) {
  const slug = companyName.toLowerCase().replace(/\W+/g, "-");
  const company = await repo.upsertCompany({ name: companyName, nameNorm: normCompany(companyName), atsType: "greenhouse", atsSlug: slug });
  const raw: RawPosting = {
    source: "greenhouse",
    tier: "tier1",
    atsType: "greenhouse",
    atsJobId: String(6000 + n),
    companyName: company.name,
    companySlug: slug,
    title,
    jdText,
    jdHtml: null,
    locationRaw: "Remote",
    applyUrl: `https://boards.greenhouse.io/${slug}/jobs/${6000 + n}`,
    salaryRaw: null,
    postedAt: new Date(),
    fetchedAt: new Date(),
    raw: {},
  };
  return repo.upsertPosting(await toNewPosting(normalizePosting(raw), company.id, company.name, embed));
}

/** Fictional Resume Workspace seed.json fixture (nobody real). */
function makeSeedJson() {
  return {
    config: {
      header: {
        name: "Sam Placeholder",
        location: "Austin, TX",
        email: "sam@example.com",
      },
      latex: {
        preamble: "\\documentclass[10pt]{article}",
      },
    },
    resumes: [
      {
        id: "backend",
        name: "Backend Systems",
        kind: "base",
        category: "backend",
        tags: ["systems"],
        sections: [
          {
            title: "Summary",
            blocks: [{ t: "para", text: "Backend engineer specializing in Java, Spring, Kafka, PostgreSQL, and distributed ledgers." }],
          },
          {
            title: "Experience",
            blocks: [
              { t: "org", name: "Example Pay", right: "2022–Present" },
              { t: "role", title: "Senior Backend Engineer" },
              {
                t: "bullets",
                items: [
                  { text: "Built idempotent Java and Kafka event pipeline on PostgreSQL handling 2M tx/day." },
                  { text: "Reduced p99 Redis and Postgres checkout latency by 40%." },
                ],
              },
            ],
          },
          {
            title: "Skills",
            blocks: [{ t: "kv", items: [{ k: "Backend", v: "Java, Kafka, PostgreSQL, Redis, Docker, Kubernetes" }] }],
          },
        ],
      },
      {
        id: "ai",
        name: "Applied AI Engineer",
        kind: "base",
        category: "ai",
        tags: ["llm", "rag"],
        sections: [
          {
            title: "Summary",
            blocks: [{ t: "para", text: "Applied AI engineer building LLM agents, RAG evaluation harnesses, and PyTorch inference pipelines in Python." }],
          },
          {
            title: "Experience",
            blocks: [
              { t: "org", name: "Placeholder AI", right: "2023–Present" },
              { t: "role", title: "Applied AI Engineer" },
              {
                t: "bullets",
                items: [
                  { text: "Designed Python RAG retrieval pipeline with PyTorch embeddings and vector evaluation benchmarks." },
                  { text: "Shipped multi-step LLM agent workflows with structured tool calling and latency guardrails." },
                ],
              },
            ],
          },
          {
            title: "Skills",
            blocks: [{ t: "kv", items: [{ k: "AI / ML", v: "Python, PyTorch, LLM, RAG, FastAPI, Docker" }] }],
          },
        ],
      },
      {
        id: "acme-custom",
        name: "Acme Tailored",
        kind: "company",
        category: "custom",
        sections: [
          {
            title: "Summary",
            blocks: [{ t: "para", text: "Company-specific resume for Acme Corp." }],
          },
        ],
      },
    ],
  };
}

const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const k of ["LLM_PROVIDER", "JOBFLOW_DATA_DIR", "JOBFLOW_BROWSER", "JOBFLOW_BROWSER_MODE"]) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
});

let tmp: ReturnType<typeof tempDir>;
let repo: InMemoryRepository;
beforeEach(() => {
  tmp = tempDir();
  repo = new InMemoryRepository();
});
afterEach(() => {
  tmp.cleanup();
});
const cli = (args: string[]) => run(args, { dataDir: tmp.dir, repo });

describe("jobflow resumes + multi-résumé feed / show / tailor", () => {
  it("import-workspace imports base résumés (skipping company by default), supports list/show/default/rm", async () => {
    await cli(["init", "--yes", "--sample"]);
    const seedPath = join(tmp.dir, "seed.json");
    writeFileSync(seedPath, JSON.stringify(makeSeedJson(), null, 2));

    const imp = await cli(["--json", "resumes", "import-workspace", seedPath]);
    expect(imp.code, imp.err).toBe(0);
    const data = imp.json();
    expect(data.count).toBe(2);
    expect(data.imported.map((r: { slug: string }) => r.slug).sort()).toEqual(["ai", "backend"]);
    expect(data.imported.every((r: { hasLatex: boolean }) => r.hasLatex)).toBe(true);

    // list (human & json)
    const lsHuman = await cli(["resumes", "list"]);
    expect(lsHuman.code, lsHuman.err).toBe(0);
    expect(lsHuman.out).toContain("backend");
    expect(lsHuman.out).toContain("ai");
    expect(lsHuman.out).toContain("LaTeX");

    // show
    const show = await cli(["resumes", "show", "ai"]);
    expect(show.code, show.err).toBe(0);
    expect(show.out).toContain("Applied AI Engineer");
    expect(show.out).toContain("python");
    expect(show.out).toMatch(/words/);

    // default switches default résumé
    const def = await cli(["resumes", "default", "ai"]);
    expect(def.code, def.err).toBe(0);
    const listed = (await cli(["--json", "resumes", "ls"])).json();
    expect(listed.find((r: { slug: string }) => r.slug === "ai").isDefault).toBe(true);
    expect(listed.find((r: { slug: string }) => r.slug === "backend").isDefault).toBe(false);

    // import single file
    const platformTxt = join(tmp.dir, "platform.txt");
    writeFileSync(platformTxt, "Sam Placeholder\nPlatform engineer: Kubernetes, Terraform, Go, AWS, CI/CD.\n");
    const single = await cli(["--json", "resumes", "import", platformTxt, "--as", "platform", "--name", "Platform Infra", "--category", "platform", "--roles", "platform,sre"]);
    expect(single.code, single.err).toBe(0);
    expect(single.json().resume).toMatchObject({ slug: "platform", name: "Platform Infra", category: "platform" });

    // rm deletes and promotes another if default removed
    const rm = await cli(["resumes", "rm", "ai"]);
    expect(rm.code, rm.err).toBe(0);
    const afterRm = (await cli(["--json", "resumes", "list"])).json();
    expect(afterRm.map((r: { slug: string }) => r.slug).sort()).toEqual(["backend", "platform"]);
    expect(afterRm.some((r: { isDefault: boolean }) => r.isDefault)).toBe(true);

    // rm nonexistent returns exit 3
    expect((await cli(["resumes", "rm", "does-not-exist"])).code).toBe(3);

    // --include-company imports company variant too
    const withCo = await cli(["--json", "resumes", "import-workspace", seedPath, "--include-company"]);
    expect(withCo.code, withCo.err).toBe(0);
    expect(withCo.json().count).toBe(3);
  });

  it("import-workspace --rerank scores postings per résumé, feed --resume / --advice filters, show prints breakdown, tailor --base selects résumé + lint", async () => {
    await cli(["init", "--yes", "--sample"]);
    const backendJob = await seedPosting(
      repo,
      1,
      "Senior Backend Engineer, Ledger",
      "Build high-throughput distributed payment ledgers in Java, Kafka, PostgreSQL, and Redis. 2-5 years experience. Remote worldwide.",
      "LedgerWorks",
    );
    const aiJob = await seedPosting(
      repo,
      2,
      "Applied AI / LLM Engineer",
      "Build production LLM agents, RAG evaluation systems, and PyTorch inference services in Python and FastAPI. 2-5 years experience. Remote worldwide.",
      "NeuralForge",
    );

    const seedPath = join(tmp.dir, "seed.json");
    writeFileSync(seedPath, JSON.stringify(makeSeedJson(), null, 2));
    const imp = await cli(["--json", "resumes", "import-workspace", seedPath, "--rerank"]);
    expect(imp.code, imp.err).toBe(0);
    expect(imp.json().ranked).toBe(true);

    // feed shows a concise `best: <slug>` badge (or `close call: <a> or <b>` when two are within a few points)
    const feedAll = await cli(["feed"]);
    expect(feedAll.code, feedAll.err).toBe(0);
    expect(feedAll.out).toMatch(/best: (ai|backend)|close call: (ai|backend) or (ai|backend)/);

    // feed --resume ai filters to AI winners only
    const feedAi = await cli(["--json", "feed", "--resume", "ai"]);
    expect(feedAi.code, feedAi.err).toBe(0);
    const aiCards = feedAi.json().cards;
    expect(aiCards.length).toBeGreaterThanOrEqual(1);
    expect(aiCards.every((c: { bestResume?: { slug: string } }) => c.bestResume?.slug === "ai")).toBe(true);
    expect(aiCards.some((c: { id: string }) => c.id === aiJob.id)).toBe(true);

    // feed --resume backend filters to backend winners only
    const feedBackend = await cli(["--json", "feed", "--resume", "backend"]);
    expect(feedBackend.code, feedBackend.err).toBe(0);
    const backendCards = feedBackend.json().cards;
    expect(backendCards.length).toBeGreaterThanOrEqual(1);
    expect(backendCards.every((c: { bestResume?: { slug: string } }) => c.bestResume?.slug === "backend")).toBe(true);
    expect(backendCards.some((c: { id: string }) => c.id === backendJob.id)).toBe(true);

    // feed --advice validates and filters
    const badAdvice = await cli(["feed", "--advice", "bogus"]);
    expect(badAdvice.code).toBe(2);
    const firstAction = aiCards[0].bestResume.advice.action as string;
    const byAdvice = await cli(["--json", "feed", "--advice", firstAction]);
    expect(byAdvice.code, byAdvice.err).toBe(0);
    expect(byAdvice.json().cards.length).toBeGreaterThanOrEqual(1);
    expect(byAdvice.json().cards.every((c: { bestResume?: { advice?: { action: string } } }) => c.bestResume?.advice?.action === firstAction)).toBe(true);

    // show prints multi-résumé breakdown & advice
    const shown = await cli(["show", aiJob.id]);
    expect(shown.code, shown.err).toBe(0);
    expect(shown.out).toMatch(/Best: ai · \d+ \(backend \d+\)/);
    expect(shown.out).toContain("advice");

    // tailor --base selects explicit base résumé and emits lint
    const tailoredJson = await cli(["--json", "tailor", backendJob.id, "--kind", "resume-md", "--base", "ai"]);
    expect(tailoredJson.code, tailoredJson.err).toBe(0);
    const td = tailoredJson.json();
    expect(td.baseResumeSlug).toBe("ai");
    expect(td.lint).not.toBeNull();
    expect(typeof td.lint.words).toBe("number");
    expect(["short", "ok", "long"]).toContain(td.lint.pageFit);

    // human tailor prints base résumé & lint readout
    const tailoredHuman = await cli(["tailor", backendJob.id, "--kind", "resume-md", "--base", "backend"]);
    expect(tailoredHuman.code, tailoredHuman.err).toBe(0);
    expect(tailoredHuman.err).toContain("base: backend");
    expect(tailoredHuman.err).toMatch(/lint: \d+ words/);

    // unknown --base exits 3
    expect((await cli(["tailor", backendJob.id, "--kind", "resume-md", "--base", "nonexistent"])).code).toBe(3);

    // track add --resume / apply --resume record the base résumé on the application
    const tracked = await cli(["--json", "track", "add", aiJob.id, "--resume", "backend"]);
    expect(tracked.code, tracked.err).toBe(0);
    const backendId = (await repo.listResumes(tracked.json().tenantId)).find((r) => r.slug === "backend")!.id;
    expect(tracked.json().baseResumeId).toBe(backendId);
    const applied = await cli(["--json", "apply", backendJob.id, "--resume", "ai"]);
    expect(applied.code, applied.err).toBe(0);
    expect(applied.json().submitted).toBe(false);
    // workspace résumés carry no file → nothing to attach, and the resolver says why
    expect(applied.json().resume.source).toBe("none");
    expect(typeof applied.json().resume.reason === "string" || applied.json().resume.reason === null).toBe(true);
    expect((await cli(["track", "add", aiJob.id, "--resume", "nonexistent"])).code).toBe(3);
    expect((await cli(["apply", backendJob.id, "--resume", "nonexistent"])).code).toBe(3);
  });

  it("`resumes add` is `resumes import`", async () => {
    await cli(["init", "--yes", "--sample"]);
    const txt = join(tmp.dir, "data.txt");
    writeFileSync(txt, "Sam Placeholder\nData engineer: Spark, Airflow, Python, SQL.\n");
    const added = await cli(["--json", "resumes", "add", txt, "--as", "data", "--name", "Data Eng"]);
    expect(added.code, added.err).toBe(0);
    expect(added.json().resume).toMatchObject({ slug: "data", name: "Data Eng" });
  });
});
