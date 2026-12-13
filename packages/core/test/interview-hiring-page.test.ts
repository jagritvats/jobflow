import { describe, expect, it } from "vitest";
import { hiringPageProcess, hiringPageRefusal, hiringPageText, isCompanyOwnPage, isTier3Url, reportToProcess, type InterviewReport } from "../src/index.js";

// Fictional companies and example domains throughout (scripts/check-pii.mjs).

describe("hiring page: Tier-3 and write-up hosts are refused", () => {
  it("knows the Tier-3 hosts, on any subdomain or Glassdoor TLD", () => {
    for (const u of [
      "https://www.ambitionbox.com/interviews/quillbyte-interview-questions",
      "https://www.glassdoor.co.in/Interview/x.htm",
      "https://glassdoor.com/Interview/x.htm",
      "https://in.linkedin.com/company/quillbyte",
      "https://www.naukri.com/quillbyte-jobs",
    ]) {
      expect(isTier3Url(u)).toBe(true);
      expect(hiringPageRefusal(u)).toMatch(/Tier-3/);
    }
    expect(isTier3Url("https://quillbyte.example/careers/how-we-hire")).toBe(false);
    expect(isTier3Url("https://notlinkedin.com.example/x")).toBe(false);
  });

  it("sends candidate write-up sites to the notes path, and wants a real link", () => {
    expect(hiringPageRefusal("https://www.geeksforgeeks.org/quillbyte-interview-experience/")).toMatch(/write-ups/);
    expect(hiringPageRefusal("https://leetcode.com/discuss/interview-experience/1")).toMatch(/write-ups/);
    expect(hiringPageRefusal("ftp://quillbyte.example/x")).toMatch(/http/);
    expect(hiringPageRefusal("not a url")).toMatch(/http/);
    expect(hiringPageRefusal("https://quillbyte.example/careers/how-we-hire")).toBeNull();
  });
});

describe("isCompanyOwnPage (what may be stored as shared data)", () => {
  it("is the company's own domain by name, or the careers URL's domain", () => {
    expect(isCompanyOwnPage("https://careers.quillbyte.example/how-we-hire", "Quillbyte")).toBe(true);
    expect(isCompanyOwnPage("https://jobs.qb-labs.example/process", "Quillbyte", "https://www.qb-labs.example/careers")).toBe(true);
    expect(isCompanyOwnPage("https://someblog.example/quill-process", "Quillbyte")).toBe(false);
    // a shared ATS host isn't anyone's own domain
    expect(isCompanyOwnPage("https://boards.greenhouse.io/other", "Quillbyte", "https://boards.greenhouse.io/quillbyte")).toBe(false);
  });
});

describe("hiringPageProcess", () => {
  const html = `<!doctype html><html><head><title>How we hire · Quillbyte</title></head><body>
    <nav><a href="/">Home</a><a href="/hire">How we hire</a><a href="/jobs">Jobs</a></nav>
    <main>
      <h1>How we hire</h1>
      <p>We keep the loop short and tell you what each step is for.</p>
      <ol>
        <li>Recruiter call (30 min): a chat about what you want next.</li>
        <li>Online assessment on HackerRank, 90 minutes, 2 problems.</li>
        <li>System design interview (60 min) with two engineers.</li>
        <li>Hiring manager conversation about past projects.</li>
      </ol>
      <p>The whole process usually takes 3-4 weeks.</p>
    </main>
    <footer>© Quillbyte · Interview process · Privacy</footer>
  </body></html>`;

  it("reads the steps, labels them first_party with the page as the source", () => {
    const p = hiringPageProcess(html, { url: "https://quillbyte.example/how-we-hire", companyName: "Quillbyte", fetchedAt: "2026-06-01T00:00:00.000Z" });
    expect(p).not.toBeNull();
    expect(p!.basis).toBe("first_party");
    expect(p!.rounds.map((r) => r.type)).toEqual(["recruiter_screen", "online_assessment", "system_design", "hiring_manager"]);
    expect(p!.rounds[1]!.platform).toBe("HackerRank");
    expect(p!.timelineWeeks).toBe(4);
    expect(p!.sources).toEqual([{ kind: "company_page", url: "https://quillbyte.example/how-we-hire", fetchedAt: "2026-06-01T00:00:00.000Z", note: "the company's own hiring page" }]);
    expect(p!.reportCount).toBe(0);
  });

  it("drops site chrome before reading", () => {
    const text = hiringPageText(html);
    expect(text).not.toMatch(/Privacy/);
    expect(text).not.toMatch(/Home/);
    expect(text).toMatch(/Recruiter call/);
  });

  it("reads a page that gives every step its own heading", () => {
    const headed = `<main><h1>Joining Quillbyte</h1><p>${"Some words about the team. ".repeat(10)}</p>
      <h2>Step 1: Intro call with a recruiter</h2><p>Thirty minutes.</p>
      <h2>Machine coding round</h2><p>Build a small thing in 90 minutes.</p>
      <h2>Behavioural interview</h2><p>How you work with others.</p>
      <h2>Our offices</h2><p>Bengaluru and remote.</p></main>`;
    const p = hiringPageProcess(headed, { url: "https://quillbyte.example/joining", companyName: "Quillbyte" });
    expect(p?.rounds.map((r) => r.type)).toEqual(["recruiter_screen", "machine_coding", "behavioral"]);
    expect(p?.basis).toBe("first_party");
  });

  it("returns null for a page with no process (never a made-up one)", () => {
    expect(hiringPageProcess("<main><h1>About us</h1><p>We build ledgers. We like tea.</p></main>", { url: "https://quillbyte.example/about" })).toBeNull();
  });

  it("a stored hiring page counts as no candidate report", () => {
    const report: InterviewReport = {
      id: "00000000-0000-4000-8000-0000000000aa",
      tenantId: null,
      scope: { companyId: null, companyName: "Quillbyte", archetype: null, level: null, country: null, segment: null },
      basis: "first_party",
      happenedAt: null,
      outcome: "unknown",
      process: { rounds: [], timelineWeeks: null },
      sources: [{ kind: "company_page", url: "https://quillbyte.example/how-we-hire", fetchedAt: null, note: null }],
      sourceKey: "https://quillbyte.example/how-we-hire#first_party",
    };
    expect(reportToProcess(report).reportCount).toBe(0);
    expect(reportToProcess({ ...report, basis: "reported" }).reportCount).toBe(1);
  });
});
