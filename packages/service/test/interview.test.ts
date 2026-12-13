import { describe, expect, it } from "vitest";
import { InMemoryRepository } from "@jobflow/db";
import { normCompany } from "@jobflow/core";
import { addInterviewNotes, deleteInterviewItem, getCompanyInterviewOutlook, importHiringPage } from "../src/index.js";

// Fictional companies and example domains throughout (scripts/check-pii.mjs).

const EXPERIENCE = `Quillbyte interview experience, March 2026
Round 1: Online assessment on HackerRank, 90 minutes, 2 problems.
- Given an array of intervals, merge the overlapping ones and return the result?
Round 2: Machine coding (2 hours)
- Design a parking lot with multiple floors and vehicle types?
Round 3: Hiring manager discussion about past projects.
Got the offer.`;

const HIRING_PAGE = `<html><body><nav>How we hire · Careers</nav><main>
  <h1>How we hire</h1>
  <ol><li>Recruiter call (30 min)</li><li>Take-home assignment, about 3 hours</li><li>System design interview with two engineers</li><li>Founder chat</li></ol>
  </main></body></html>`;

async function setup() {
  const repo = new InMemoryRepository();
  const a = await repo.createTenant({ name: "a" });
  const b = await repo.createTenant({ name: "b" });
  const company = await repo.upsertCompany({ name: "Quillbyte", nameNorm: normCompany("Quillbyte"), atsType: "greenhouse", atsSlug: "quillbyte" });
  return { repo, a: a.id, b: b.id, company };
}

describe("extension capture (addInterviewNotes with a source kind)", () => {
  it("stores structure only, private, basis reported, with the page URL and the site's kind", async () => {
    const { repo, a, b, company } = await setup();
    const url = "https://www.geeksforgeeks.org/quillbyte-interview-experience-sde-2/";
    const r = await addInterviewNotes(repo, a, { company: "Quillbyte", text: EXPERIENCE, url, basis: "reported", sourceKind: "gfg" });
    expect(r.kept.reports).toBe(1);

    const reports = await repo.listInterviewReports(a, { companyId: company.id });
    expect(reports).toHaveLength(1);
    const rep = reports[0]!;
    expect(rep.tenantId).toBe(a);
    expect(rep.basis).toBe("reported");
    expect(rep.sources[0]).toMatchObject({ kind: "gfg", url, note: "captured from the page you were viewing" });
    expect(rep.process.rounds.map((x) => x.type)).toEqual(["online_assessment", "machine_coding", "hiring_manager"]);
    // the prose itself is never stored: no field carries the narrative lines
    expect(JSON.stringify(rep)).not.toMatch(/Got the offer/);

    // another tenant sees none of it
    expect(await repo.listInterviewReports(b, { companyId: company.id })).toHaveLength(0);
  });

  it("the URL's own host wins over a claimed kind; excerpts of one page keep separate rows", async () => {
    const { repo, a, company } = await setup();
    const url = "https://leetcode.com/discuss/interview-experience/123/quillbyte";
    await addInterviewNotes(repo, a, { company: "Quillbyte", text: EXPERIENCE, url, basis: "reported", sourceKind: "glassdoor", excerpt: true });
    await addInterviewNotes(repo, a, { company: "Quillbyte", text: EXPERIENCE.replace("March 2026", "April 2026"), url, basis: "reported", sourceKind: "leetcode", excerpt: true });
    const reports = await repo.listInterviewReports(a, { companyId: company.id });
    expect(reports).toHaveLength(2);
    expect(reports.every((r) => r.sources[0]?.kind === "leetcode")).toBe(true);
    // the same excerpt captured again updates its row
    await addInterviewNotes(repo, a, { company: "Quillbyte", text: EXPERIENCE, url, basis: "reported", sourceKind: "leetcode", excerpt: true });
    expect(await repo.listInterviewReports(a, { companyId: company.id })).toHaveLength(2);
  });

  it("a captured page with no URL is refused for someone else's experience", async () => {
    const { repo, a } = await setup();
    await expect(addInterviewNotes(repo, a, { company: "Quillbyte", text: EXPERIENCE, basis: "reported", sourceKind: "gfg" })).rejects.toThrow(/link/);
  });
});

describe("outlook.own (ids of the caller's own items, for list + delete)", () => {
  it("lists only the caller's rows, and they delete", async () => {
    const { repo, a, b, company } = await setup();
    await addInterviewNotes(repo, a, { company: "Quillbyte", text: EXPERIENCE });
    await addInterviewNotes(repo, b, { company: "Quillbyte", text: EXPERIENCE });
    await importHiringPage(repo, a, { url: "https://careers.quillbyte.example/how-we-hire", companyId: company.id }, { fetchText: async () => HIRING_PAGE });

    const o = await getCompanyInterviewOutlook(repo, a, { companyId: company.id });
    expect(o.own.reports).toHaveLength(1); // the shared hiring page isn't "yours"
    expect(o.own.reports[0]).toMatchObject({ basis: "user", rounds: ["online_assessment", "machine_coding", "hiring_manager"] });
    expect(o.own.questions.length).toBeGreaterThan(0);
    expect(o.own.questions.every((q) => typeof q.id === "string" && q.text.length > 0)).toBe(true);

    for (const q of o.own.questions) await deleteInterviewItem(repo, a, "question", q.id);
    await deleteInterviewItem(repo, a, "report", o.own.reports[0]!.id);
    const after = await getCompanyInterviewOutlook(repo, a, { companyId: company.id });
    expect(after.own).toEqual({ reports: [], questions: [] });
    // tenant b's copy is untouched
    expect((await getCompanyInterviewOutlook(repo, b, { companyId: company.id })).own.reports).toHaveLength(1);
  });
});

describe("importHiringPage (first_party)", () => {
  it("stores the company's own page as shared data, labelled first_party, with the URL as source", async () => {
    const { repo, a, b, company } = await setup();
    const url = "https://careers.quillbyte.example/how-we-hire";
    const r = await importHiringPage(repo, a, { url, company: "Quillbyte" }, { fetchText: async () => HIRING_PAGE, now: "2026-06-01T00:00:00.000Z" });
    expect(r.kept).toBe(true);
    expect(r.shared).toBe(true);
    expect(r.process?.rounds.map((x) => x.type)).toEqual(["recruiter_screen", "take_home", "system_design", "founder_cto"]);

    // shared: tenant b sees it too, as the best process (nothing stronger is known)
    const o = await getCompanyInterviewOutlook(repo, b, { companyId: company.id });
    expect(o.best.basis).toBe("first_party");
    expect(o.best.sources[0]).toMatchObject({ kind: "company_page", url });
    expect(o.best.reportCount).toBe(0);
    // a company page is not a reported loop
    expect(o.gaps.some((g) => /No reported interview loops/.test(g))).toBe(true);

    // re-importing the same page updates the same row
    await importHiringPage(repo, b, { url, company: "Quillbyte" }, { fetchText: async () => HIRING_PAGE });
    expect((await repo.listInterviewReports(a, { companyId: company.id })).filter((x) => x.basis === "first_party")).toHaveLength(1);
  });

  it("a page off the company's domain is kept private to the caller", async () => {
    const { repo, a, b, company } = await setup();
    const r = await importHiringPage(repo, a, { url: "https://someblog.example/how-quill-hires", companyId: company.id }, { fetchText: async () => HIRING_PAGE });
    expect(r.kept).toBe(true);
    expect(r.shared).toBe(false);
    expect((await repo.listInterviewReports(a, { companyId: company.id }))[0]?.tenantId).toBe(a);
    expect(await repo.listInterviewReports(b, { companyId: company.id })).toHaveLength(0);
  });

  it("refuses Tier-3 hosts and write-up sites before any request", async () => {
    const { repo, a } = await setup();
    let fetched = 0;
    const fetchText = async () => {
      fetched++;
      return HIRING_PAGE;
    };
    for (const url of ["https://www.glassdoor.co.in/Interview/Quillbyte.htm", "https://www.ambitionbox.com/interviews/quillbyte", "https://www.linkedin.com/company/quillbyte", "https://www.naukri.com/quillbyte"]) {
      await expect(importHiringPage(repo, a, { url, company: "Quillbyte" }, { fetchText })).rejects.toThrow(/Tier-3/);
    }
    await expect(importHiringPage(repo, a, { url: "https://www.geeksforgeeks.org/quillbyte/", company: "Quillbyte" }, { fetchText })).rejects.toThrow(/write-ups/);
    expect(fetched).toBe(0);
  });

  it("says so when the page describes no process, and stores nothing", async () => {
    const { repo, a, company } = await setup();
    const r = await importHiringPage(repo, a, { url: "https://quillbyte.example/about", companyId: company.id }, { fetchText: async () => "<main><p>We build ledgers.</p></main>" });
    expect(r.kept).toBe(false);
    expect(r.reason).toMatch(/doesn't describe/);
    expect(await repo.listInterviewReports(a, { companyId: company.id })).toHaveLength(0);
  });

  it("turns a fetch failure into a readable 400", async () => {
    const { repo, a } = await setup();
    await expect(
      importHiringPage(repo, a, { url: "https://quillbyte.example/hire", company: "Quillbyte" }, { fetchText: async () => Promise.reject(new Error("HTTP 404")) }),
    ).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/HTTP 404/) });
  });
});
