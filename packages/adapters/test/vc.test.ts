import { describe, expect, it } from "vitest";
import {
  ADAPTERS,
  extractGetroCollection,
  getroSalary,
  parseGetroJobs,
  parseConsiderBootstrap,
  considerSalary,
  parseConsiderJobs,
  extractYcDataPage,
  parseYcJobPostings,
  parseYcRelativeDate,
  ycDirectoryUrl,
  atsLinksFromRaws,
} from "../src/index.js";

describe("VC portfolio adapters registry", () => {
  it("registers getro, consider, and yc as tier2 cloud adapters", () => {
    for (const key of ["getro", "consider", "yc"] as const) {
      expect(ADAPTERS[key]?.source).toBe(key);
      expect(ADAPTERS[key]?.tier).toBe("tier2");
    }
  });
});

describe("GetroAdapter parsers", () => {
  it("extracts numeric collection id and label from __NEXT_DATA__", () => {
    const html = `<html><body><script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"network":{"id":"8672","name":"Accel","slug":"accel"}}}}</script></body></html>`;
    expect(extractGetroCollection(html, "jobs.accel.com")).toEqual({ id: "8672", label: "Accel" });
    expect(extractGetroCollection("<html>no data</html>", "jobs.accel.com")).toBeNull();
  });

  it("formats cents-based compensation and respects compensation_public=false", () => {
    expect(
      getroSalary({
        compensation_public: true,
        compensation_amount_min_cents: 14_800_000,
        compensation_amount_max_cents: 18_500_000,
        compensation_currency: "USD",
        compensation_period: "year",
      }),
    ).toBe("USD 148000 - 185000 per year");
    expect(
      getroSalary({
        compensation_public: false,
        compensation_amount_min_cents: 10_000_000,
        compensation_amount_max_cents: 15_000_000,
        compensation_currency: "USD",
      }),
    ).toBeNull();
  });

  it("parses Getro jobs with direct ATS links, remote/hybrid tags, unix timestamps, and dedup", () => {
    const raws = parseGetroJobs(
      [
        {
          id: 101605127,
          title: "Senior Backend Engineer",
          slug: "101605127-senior-backend-engineer",
          url: "https://jobs.ashbyhq.com/acmecorp/abc-123",
          work_mode: "remote",
          seniority: "mid_senior",
          created_at: 1733000000,
          locations: ["Bengaluru, Karnataka, India"],
          skills: ["Go", "PostgreSQL", "Kubernetes"],
          compensation_public: true,
          compensation_amount_min_cents: 350_000_000,
          compensation_amount_max_cents: 500_000_000,
          compensation_currency: "INR",
          compensation_period: "year",
          compensation_offers_equity: true,
          organization: {
            id: 42,
            name: "Acme AI",
            slug: "acme-ai",
            stage: "series_b",
            industry_tags: ["AI Infrastructure", "SaaS"],
          },
        },
        // duplicate id should be skipped
        {
          id: 101605127,
          title: "Senior Backend Engineer",
          organization: { name: "Acme AI" },
        },
      ],
      "jobs.accel.com",
      "Accel",
    );

    expect(raws).toHaveLength(1);
    const j = raws[0]!;
    expect(j.source).toBe("getro");
    expect(j.atsJobId).toBe("101605127");
    expect(j.companyName).toBe("Acme AI");
    expect(j.locationRaw).toBe("Bengaluru, Karnataka, India (Remote)");
    expect(j.salaryRaw).toBe("INR 3500000 - 5000000 per year");
    expect(j.applyUrl).toBe("https://jobs.ashbyhq.com/acmecorp/abc-123");
    expect(j.postedAt).toBe(new Date(1733000000 * 1000).toISOString());
    expect(j.jdText).toContain("VC Portfolio: Accel (Getro)");
    expect(j.jdText).toContain("Go, PostgreSQL, Kubernetes");
    // Outbound ATS link is visible to harvestLinks
    expect(atsLinksFromRaws(raws)).toEqual(["https://jobs.ashbyhq.com/acmecorp/abc-123"]);
  });
});

describe("ConsiderAdapter parsers", () => {
  it("extracts fixedBoard, csrfToken, and display label from Consider HTML", () => {
    const html = `<script>window.serverInitialData = {"fixedBoard":"sequoia-capital-india","talentNetwork":{"shortDisplayName":"Peak XV"},"csrfToken":"tok-abc-123"};</script>`;
    expect(parseConsiderBootstrap(html, "careers.peakxv.com")).toEqual({
      boardId: "sequoia-capital-india",
      csrfToken: "tok-abc-123",
      label: "Peak XV",
    });
    expect(parseConsiderBootstrap("<html>nope</html>", "careers.peakxv.com")).toBeNull();
  });

  it("formats employer-stated Consider salaries and ignores estimated (isOriginal=false) ones", () => {
    expect(
      considerSalary({
        minValue: 207000,
        maxValue: 250900,
        isOriginal: true,
        currency: { label: "USD", value: "USD" },
        period: { label: "Year", value: "year" },
      }),
    ).toBe("USD 207000 - 250900 per year");

    expect(
      considerSalary({
        minValue: 180000,
        maxValue: 220000,
        isOriginal: false,
        currency: { value: "USD" },
        period: { value: "year" },
      }),
    ).toBeNull();
  });

  it("parses Consider jobs, skips closed windows, and exposes direct ATS applyUrls", () => {
    const raws = parseConsiderJobs(
      [
        {
          jobId: "6275936004",
          title: "Staff Backend Engineer",
          applyUrl: "https://job-boards.greenhouse.io/mercury/jobs/6275936004",
          companyName: "Mercury",
          companySlug: "mercury",
          companyDomain: "mercury.com",
          companyStaffCount: 1800,
          locations: ["San Francisco, CA,", "Bengaluru, India"],
          remote: true,
          timeStamp: "2026-12-01T15:54:29Z",
          salary: {
            minValue: 210000,
            maxValue: 255000,
            isOriginal: true,
            currency: { value: "USD" },
            period: { value: "year" },
          },
          requiredSkills: [{ label: "TypeScript" }, { label: "PostgreSQL" }],
          stages: [{ label: "Growth" }],
          applicationWindow: { status: "accepting" },
        },
        {
          jobId: "999",
          title: "Closed Role",
          companyName: "ClosedCo",
          applicationWindow: { status: "closed" },
        },
      ],
      "jobs.sequoiacap.com",
      "Sequoia",
    );

    expect(raws).toHaveLength(1);
    const j = raws[0]!;
    expect(j.source).toBe("consider");
    expect(j.atsJobId).toBe("mercury:6275936004");
    expect(j.companyName).toBe("Mercury");
    expect(j.locationRaw).toBe("San Francisco, CA / Bengaluru, India / Remote");
    expect(j.salaryRaw).toBe("USD 210000 - 255000 per year");
    expect(j.postedAt).toBe("2026-12-01T15:54:29.000Z");
    expect(j.applyUrl).toBe("https://job-boards.greenhouse.io/mercury/jobs/6275936004");
    expect(j.jdText).toContain("VC Portfolio: Sequoia (Consider)");
    expect(j.jdText).toContain("TypeScript, PostgreSQL");
    expect(atsLinksFromRaws(raws)).toEqual(["https://job-boards.greenhouse.io/mercury/jobs/6275936004"]);
  });
});

describe("YcJobsAdapter parsers", () => {
  it("builds YC role/location directory URLs", () => {
    expect(ycDirectoryUrl("software-engineer", "india")).toBe("https://www.ycombinator.com/jobs/role/software-engineer/india");
    expect(ycDirectoryUrl("software-engineer", null)).toBe("https://www.ycombinator.com/jobs/role/software-engineer");
    expect(ycDirectoryUrl(null, "remote")).toBe("https://www.ycombinator.com/jobs/location/remote");
    expect(ycDirectoryUrl(null, null)).toBe("https://www.ycombinator.com/jobs");
  });

  it("decodes Inertia data-page JSON and parses relative YC timestamps", () => {
    const html = `<div id="app" data-page="{&quot;props&quot;:{&quot;jobPostings&quot;:[{&quot;id&quot;:80382,&quot;title&quot;:&quot;Founding Engineer&quot;,&quot;companyName&quot;:&quot;Boundary&quot;}]}}"></div>`;
    const page = extractYcDataPage(html);
    expect(page?.props?.jobPostings?.[0]?.companyName).toBe("Boundary");

    const now = Date.UTC(2026, 11, 2, 0, 0, 0);
    expect(parseYcRelativeDate("3 days", now)).toBe(new Date(now - 3 * 86_400_000).toISOString());
    expect(parseYcRelativeDate("about 2 months", now)).toBe(new Date(now - 60 * 86_400_000).toISOString());
    expect(parseYcRelativeDate("over 1 year", now)).toBe(new Date(now - 365 * 86_400_000).toISOString());
    expect(parseYcRelativeDate("5 hours", now)).toBe(new Date(now).toISOString());
  });

  it("parses YC jobPostings with salary, equity, batch, and optional detail enrichment", () => {
    const now = Date.UTC(2026, 11, 2, 0, 0, 0);
    const raws = parseYcJobPostings(
      [
        {
          id: 80382,
          title: "Backend / Distributed Systems Engineer",
          url: "/companies/signoz/jobs/7uiVVvh-backend",
          location: "Bengaluru, India / Remote",
          type: "Full-time",
          prettyRole: "Engineering",
          roleSpecificType: "Backend",
          salaryRange: "$100K - $180K",
          equityRange: "0.15% - 0.75%",
          minExperience: "2+ years",
          skills: ["Go", "ClickHouse", "OpenTelemetry"],
          companyName: "SigNoz",
          companyBatchName: "W21",
          companyOneLiner: "Open-source observability platform",
          createdAt: "4 days",
        },
      ],
      {
        now,
        details: new Map([
          ["80382", { description: "<p>Build high-throughput ingestion pipelines.</p>", website: "https://signoz.io" }],
        ]),
      },
    );

    expect(raws).toHaveLength(1);
    const j = raws[0]!;
    expect(j.source).toBe("yc");
    expect(j.atsJobId).toBe("80382");
    expect(j.companyName).toBe("SigNoz");
    expect(j.salaryRaw).toBe("$100K - $180K");
    expect(j.applyUrl).toBe("https://www.ycombinator.com/companies/signoz/jobs/7uiVVvh-backend");
    expect(j.postedAt).toBe(new Date(now - 4 * 86_400_000).toISOString());
    expect(j.jdText).toContain("SigNoz (YC W21)");
    expect(j.jdText).toContain("Build high-throughput ingestion pipelines.");
    expect(j.jdText).toContain("https://signoz.io");
  });
});
