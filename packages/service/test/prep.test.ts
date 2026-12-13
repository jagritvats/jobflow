import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { InMemoryRepository } from "@jobflow/db";
import { normCompany, normalizePosting, type RawPosting } from "@jobflow/core";
import { toNewPosting } from "@jobflow/pipeline";
import { JobNotFoundError, PrepInputError, exportPrepPlanMarkdown, getPrepPlan, loadSampleProfile, peekPrepPlan, setPrepItemStatus } from "../src/index.js";

// Fictional persona (the sample profile), fictional company, example.com links (scripts/check-pii.mjs).
const embed = Object.assign(async () => [1, 0, 0], { id: "test" });
const TODAY = "2026-12-01";

async function setup() {
  const repo = new InMemoryRepository();
  const a = (await repo.createTenant({ name: "a" })).id;
  const b = (await repo.createTenant({ name: "b" })).id;
  const company = await repo.upsertCompany({ name: "Quillbyte", nameNorm: normCompany("Quillbyte"), atsType: "greenhouse", atsSlug: "quillbyte" });
  const raw: RawPosting = {
    source: "greenhouse", tier: "tier1", atsType: "greenhouse", atsJobId: "prep-1", companyName: company.name, companySlug: "quillbyte",
    title: "Backend Engineer", jdText: "Backend engineer: Java, Kafka, PostgreSQL, Redis. Must have Kafka. 3+ years. Remote.",
    jdHtml: null, locationRaw: "Remote", applyUrl: "https://example.com/apply", salaryRaw: null, postedAt: new Date(), fetchedAt: new Date(), raw: {},
  };
  const posting = await repo.upsertPosting(await toNewPosting(normalizePosting(raw), company.id, company.name, embed));
  await loadSampleProfile(repo, a);
  return { repo, a, b, posting };
}

describe("prep plans (service)", () => {
  it("builds once, then serves the stored plan until an input changes", async () => {
    const { repo, a, posting } = await setup();
    const first = await getPrepPlan(repo, a, posting.id, { today: TODAY });
    expect(first.rebuilt).toBe(true);
    expect(first.plan.postingId).toBe(posting.id);
    expect(first.plan.budget).toEqual({ kind: "preset", preset: "4h" });
    expect(first.plan.rounds.length).toBeGreaterThan(0);
    expect(first.progress).toEqual({ done: 0, skipped: 0, total: first.plan.items.length });

    const again = await getPrepPlan(repo, a, posting.id, { today: "2026-12-02" }); // a fixed budget doesn't go stale overnight
    expect(again.rebuilt).toBe(false);
    expect(again.planId).toBe(first.planId);

    // new material is a new input: rebuilt in place
    await repo.saveEvidence({ id: randomUUID(), tenantId: a, project: "Ledger", headline: "Resolved a disagreement on the retry policy", detail: "Aligned two teams on idempotent retries.", metric: null, tags: [], embedding: null, origin: "manual" });
    const rebuilt = await getPrepPlan(repo, a, posting.id, { today: TODAY });
    expect(rebuilt.rebuilt).toBe(true);
    expect(rebuilt.planId).toBe(first.planId);
    expect((await peekPrepPlan(repo, a, posting.id))?.planId).toBe(first.planId);
  });

  it("item statuses are per tenant and survive a budget change", async () => {
    const { repo, a, b, posting } = await setup();
    const view = await getPrepPlan(repo, a, posting.id, { today: TODAY });
    const item = view.plan.items[0]!;
    const set = await setPrepItemStatus(repo, a, posting.id, item.id, "done");
    expect(set).toMatchObject({ itemId: item.id, status: "done", progress: { done: 1 } });

    const dated = await getPrepPlan(repo, a, posting.id, { budget: { kind: "date", date: "2026-12-05", hoursPerDay: 2 }, today: TODAY });
    expect(dated.rebuilt).toBe(true);
    expect(dated.plan.schedule.days.map((d) => d.date)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
    expect(dated.statuses[item.id]).toBe("done");
    // the budget sticks for later reads
    expect((await getPrepPlan(repo, a, posting.id, { today: TODAY })).plan.budget.kind).toBe("date");

    // another tenant: its own plan, none of a's ticks
    const other = await getPrepPlan(repo, b, posting.id, { today: TODAY });
    expect(other.planId).not.toBe(view.planId);
    expect(other.statuses).toEqual({});
    expect(other.plan.baseResume).toBeNull(); // b has no résumé on file
  });

  it("persist: false never writes (the MCP read), but shows the stored ticks", async () => {
    const { repo, a, posting } = await setup();
    const dry = await getPrepPlan(repo, a, posting.id, { persist: false, today: TODAY });
    expect(dry).toMatchObject({ stored: false, planId: null });
    expect(await repo.getPrepPlan(a, posting.id)).toBeNull();

    const real = await getPrepPlan(repo, a, posting.id, { today: TODAY });
    await setPrepItemStatus(repo, a, posting.id, real.plan.items[0]!.id, "done");
    const other = await getPrepPlan(repo, a, posting.id, { persist: false, budget: { kind: "preset", preset: "7d" }, today: TODAY });
    expect(other).toMatchObject({ stored: false, planId: real.planId });
    expect(other.statuses[real.plan.items[0]!.id]).toBe("done");
    expect((await repo.getPrepPlan(a, posting.id))?.plan.budget).toEqual({ kind: "preset", preset: "4h" }); // untouched
  });

  it("refuses unknown items and jobs, and an item before the plan exists", async () => {
    const { repo, a, b, posting } = await setup();
    await expect(setPrepItemStatus(repo, b, posting.id, "concept:hld.queues", "done")).rejects.toBeInstanceOf(PrepInputError);
    await getPrepPlan(repo, a, posting.id, { today: TODAY });
    await expect(setPrepItemStatus(repo, a, posting.id, "concept:not.a.topic", "done")).rejects.toMatchObject({ status: 404 });
    await expect(getPrepPlan(repo, a, randomUUID(), { today: TODAY })).rejects.toBeInstanceOf(JobNotFoundError);
  });

  it("exports Markdown with ticked boxes and a file name", async () => {
    const { repo, a, posting } = await setup();
    const view = await getPrepPlan(repo, a, posting.id, { budget: { kind: "preset", preset: "1h" }, today: TODAY });
    const first = view.plan.schedule.days[0]!.items[0]!.itemId;
    await setPrepItemStatus(repo, a, posting.id, first, "done");
    const out = await exportPrepPlanMarkdown(repo, a, posting.id, { today: TODAY });
    expect(out.filename).toBe("prep-quillbyte-backend-engineer.md");
    expect(out.markdown).toMatch(/^# Prep plan: Backend Engineer at Quillbyte/);
    expect(out.markdown).toContain("- [x] ");
    expect(out.markdown).toContain("Budget: 1 hour");
  });
});
