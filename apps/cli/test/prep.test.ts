import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InMemoryRepository } from "@jobflow/db";
import { normCompany, normalizePosting, type RawPosting } from "@jobflow/core";
import { toNewPosting } from "@jobflow/pipeline";
import { run, tempDir } from "./helpers.js";

// A fictional company and example.com links only (scripts/check-pii.mjs).

let tmp: ReturnType<typeof tempDir>;
let repo: InMemoryRepository;
let jobId: string;
beforeEach(async () => {
  tmp = tempDir();
  repo = new InMemoryRepository();
  const company = await repo.upsertCompany({ name: "Quillbyte", nameNorm: normCompany("Quillbyte"), atsType: "greenhouse", atsSlug: "quillbyte" });
  const raw: RawPosting = {
    source: "greenhouse", tier: "tier1", atsType: "greenhouse", atsJobId: "cli-prep-1", companyName: company.name, companySlug: "quillbyte",
    title: "Backend Engineer", jdText: "Backend engineer: Java, Kafka, PostgreSQL. Must have Kafka. Remote.", jdHtml: null, locationRaw: "Remote",
    applyUrl: "https://example.com/apply", salaryRaw: null, postedAt: new Date(), fetchedAt: new Date(), raw: {},
  };
  const embed = Object.assign(async () => [1, 0, 0], { id: "test" });
  jobId = (await repo.upsertPosting(await toNewPosting(normalizePosting(raw), company.id, company.name, embed))).id;
});
afterEach(() => tmp.cleanup());
const cli = (args: string[]) => run(args, { dataDir: tmp.dir, repo });

describe("jobflow prep", () => {
  it("prints the plan, ticks items, and exports Markdown", async () => {
    await cli(["init", "--yes", "--sample"]);
    const r = await cli(["prep", jobId.slice(0, 8), "--budget", "1h"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("Prep plan · Backend Engineer · Quillbyte");
    expect(r.out).toContain("Schedule");
    expect(r.out).toContain("Rounds");

    const j = (await cli(["--json", "prep", jobId])).json();
    expect(j.plan.budget).toEqual({ kind: "preset", preset: "1h" }); // the budget sticks
    const item = j.plan.schedule.days[0].items[0].itemId as string;
    const done = await cli(["--json", "prep", jobId, "--done", item]);
    expect(done.code, done.err).toBe(0);
    expect(done.json().progress.done).toBe(1);

    const md = await cli(["prep", jobId, "--export", "md"]);
    expect(md.out).toMatch(/^# Prep plan: Backend Engineer at Quillbyte/);
    expect(md.out).toContain("- [x] ");
    const file = join(tmp.dir, "prep.md");
    expect((await cli(["prep", jobId, "--export", "md", "--out", file])).code).toBe(0);
    expect(readFileSync(file, "utf8")).toMatch(/^# Prep plan: /);
  });

  it("refuses a bad budget, an unknown item, and --out without --export", async () => {
    expect((await cli(["prep", jobId, "--budget", "5 weeks"])).code).toBe(2);
    expect((await cli(["prep", jobId, "--out", "x.md"])).code).toBe(2);
    const bad = await cli(["prep", jobId, "--done", "concept:not.a.topic"]);
    expect(bad.code).toBe(3);
    expect(bad.err).toContain("No item");
  });
});
