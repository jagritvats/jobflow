import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizePosting } from "@jobflow/core";
import { extractLdSalary, formatRangeRaw, periodLabel } from "../src/salary-raw.js";
import { GreenhouseAdapter, greenhouseSalary } from "../src/ats/greenhouse.js";
import { LeverAdapter, leverSalary } from "../src/ats/lever.js";
import { AshbyAdapter, ashbySalary } from "../src/ats/ashby.js";
import { TalentBrewAdapter } from "../src/ats/talentbrew.js";
import { BreezyAdapter } from "../src/ats/breezy.js";
import { RipplingAdapter, ripplingSalary } from "../src/ats/rippling.js";
import { ZohoRecruitAdapter, zohoSalary } from "../src/ats/zoho.js";
import { parseRecruiteeOffers } from "../src/ats/recruitee.js";
import { PersonioAdapter } from "../src/ats/personio.js";
import { InstahyreAdapter } from "../src/india/instahyre.js";
import { timesJobsSalary } from "../src/india/timesjobs.js";
import { parseFeed } from "../src/feeds/xml.js";
import { parseRssItems } from "../src/feeds/rss.js";
import { HnWhoIsHiringAdapter } from "../src/hn/whoishiring.js";
import { parseAdzunaResults } from "../src/aggregators/adzuna.js";
import { HimalayasAdapter } from "../src/aggregators/himalayas.js";
import { parseRemoteOk } from "../src/aggregators/remoteok.js";
import { parseJobicyJobs } from "../src/aggregators/jobicy.js";
import { parsePeerlistPage } from "../src/tier3/peerlist.js";
import { parseDarwinboxJobs, parseDarwinboxSlug } from "../src/tier3/darwinbox.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const text = (body: string, status = 200) => new Response(body, { status });

describe("formatRangeRaw & periodLabel", () => {
  it("formats min+max, min-only, equal bounds, cap-only, decimals, and rejects zero/inverted", () => {
    expect(formatRangeRaw(120_000, 160_000, "USD", "per year")).toBe("USD 120000 - 160000 per year");
    expect(formatRangeRaw(120_000, null, "USD", "per year")).toBe("USD 120000 per year");
    expect(formatRangeRaw(120_000, 120_000, "USD", "per year")).toBe("USD 120000 per year");
    expect(formatRangeRaw(null, 150_000, "USD", "per year")).toBe("up to USD 150000 per year");
    expect(formatRangeRaw(0, 150_000, "USD", "per year")).toBe("up to USD 150000 per year");
    expect(formatRangeRaw(15.5, 25.5, "INR")).toBe("INR 15.5 - 25.5");
    expect(formatRangeRaw(45.5, 60.25, "USD", "per hour")).toBe("USD 45.5 - 60.25 per hour");
    expect(formatRangeRaw(0, 0, "USD")).toBeNull();
    expect(formatRangeRaw(null, null, "USD")).toBeNull();
    expect(formatRangeRaw(-5, -1, "USD")).toBeNull();
    expect(formatRangeRaw(180_000, 120_000, "USD")).toBeNull();
    expect(formatRangeRaw(0, 80_000)).toBe("up to 80000");
  });

  it("maps standard period tokens to 'per <unit>'", () => {
    expect(periodLabel("YEAR")).toBe("per year");
    expect(periodLabel("per-year-salary")).toBe("per year");
    expect(periodLabel("M")).toBe("per month");
    expect(periodLabel("WEEK")).toBe("per week");
    expect(periodLabel("D")).toBe("per day");
    expect(periodLabel("per-hour-wage")).toBe("per hour");
    expect(periodLabel("one-time")).toBeNull();
  });
});

describe("extractLdSalary (schema.org JobPosting.baseSalary)", () => {
  it("extracts nested MonetaryAmount/QuantitativeValue ranges, caps, points, arrays, and units", () => {
    expect(
      extractLdSalary({
        baseSalary: {
          "@type": "MonetaryAmount",
          currency: "USD",
          value: { "@type": "QuantitativeValue", minValue: 140_000, maxValue: 190_000, unitText: "YEAR" },
        },
      }),
    ).toBe("USD 140000 - 190000 per year");

    expect(
      extractLdSalary({
        baseSalary: {
          currency: "EUR",
          value: { minValue: 0, maxValue: 6_000, unitText: "MONTH" },
        },
      }),
    ).toBe("up to EUR 6000 per month");

    expect(
      extractLdSalary({
        baseSalary: {
          currency: "GBP",
          value: { value: 550, unitText: "DAY" },
        },
      }),
    ).toBe("GBP 550 per day");

    expect(
      extractLdSalary({
        baseSalary: [
          { currency: "USD", value: { minValue: 0, maxValue: 0 } },
          { currency: "CAD", minValue: "50", maxValue: "65", unitText: "HOUR" },
        ],
      }),
    ).toBe("CAD 50 - 65 per hour");

    expect(extractLdSalary({ baseSalary: { currency: "USD", value: 120_000, unitText: "YEAR" } })).toBe("USD 120000 per year");
    expect(extractLdSalary({})).toBeNull();
    expect(extractLdSalary(null)).toBeNull();
  });
});

describe("ATS structured salary recovery", () => {
  it("Greenhouse requests pay_transparency=true and parses pay_input_ranges (cents → units)", async () => {
    expect(greenhouseSalary([{ min_cents: 15_000_000, max_cents: 20_000_000, currency_type: "USD", title: "Base" }])).toBe(
      "USD 150000 - 200000",
    );
    expect(greenhouseSalary([{ min_cents: 0, max_cents: 0, currency_type: "USD" }, { min_cents: 0, max_cents: 18_000_000, currency_type: "USD" }])).toBe(
      "up to USD 180000",
    );

    const calls = vi.fn(async (_url: string | URL) =>
      json({
        jobs: [
          {
            id: 42,
            title: "Staff Backend Engineer",
            location: { name: "San Francisco, CA" },
            content: "<p>Build distributed systems.</p>",
            pay_input_ranges: [{ min_cents: 18_500_000, max_cents: 23_000_000, currency_type: "USD" }],
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", calls);
    const [posting] = await new GreenhouseAdapter().fetch({ slug: "acme" });
    expect(String(calls.mock.calls[0]![0])).toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true&pay_transparency=true");
    expect(posting!.salaryRaw).toBe("USD 185000 - 230000");
    expect(normalizePosting(posting!).salary).toMatchObject({ min: 185_000, max: 230_000, currency: "USD", confidence: "high" });
  });

  it("Lever prefers structured salaryRange over salaryDescriptionPlain", async () => {
    expect(leverSalary({ min: 130_000, max: 170_000, currency: "USD", interval: "per-year-salary" }, "$130k-$170k")).toBe(
      "USD 130000 - 170000 per year",
    );
    expect(leverSalary({ min: 0, max: 90, currency: "USD", interval: "per-hour-wage" })).toBe("up to USD 90 per hour");
    expect(leverSalary(null, "$140,000 - $160,000")).toBe("$140,000 - $160,000");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json([
          {
            id: "lev-1",
            text: "Backend Engineer",
            descriptionPlain: "Go services",
            categories: { location: "New York, NY" },
            salaryRange: { min: 160_000, max: 195_000, currency: "USD", interval: "per-year-salary" },
            salaryDescriptionPlain: "Competitive",
          },
        ]),
      ),
    );
    const [posting] = await new LeverAdapter().fetch({ slug: "acme" });
    expect(posting!.salaryRaw).toBe("USD 160000 - 195000 per year");
  });

  it("Ashby prefers structured Salary components in compensationTiers, falling back to summaries", async () => {
    expect(
      ashbySalary({
        compensationTierSummary: "$150K – $200K • Offers Equity",
        compensationTiers: [
          {
            title: "US Tier",
            components: [
              { compensationType: "EquityPercentage", summary: "0.1% - 0.2%" },
              { compensationType: "Salary", currencyCode: "USD", minValue: 150_000, maxValue: 200_000, interval: "1 YEAR" },
            ],
          },
        ],
      }),
    ).toBe("USD 150000 - 200000 per year");

    expect(ashbySalary({ compensationTierSummary: "$120K – $140K" })).toBe("$120K – $140K");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json({
          jobs: [
            {
              id: "ash-1",
              title: "Platform Engineer",
              location: "Remote",
              isRemote: true,
              descriptionPlain: "Rust and Postgres",
              compensation: {
                compensationTiers: [
                  { components: [{ compensationType: "Salary", currencyCode: "EUR", minValue: 85_000, maxValue: 105_000, interval: "1 YEAR" }] },
                ],
              },
            },
          ],
        }),
      ),
    );
    const [posting] = await new AshbyAdapter().fetch({ slug: "acme" });
    expect(posting!.salaryRaw).toBe("EUR 85000 - 105000 per year");
  });

  it("TalentBrew, Breezy, and Instahyre extract JSON-LD baseSalary", async () => {
    const ldHtml = `<html><script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org/",
      "@type": "JobPosting",
      title: "Backend Engineer",
      description: "<p>Java & Go</p>",
      datePosted: "2026-11-10",
      baseSalary: {
        "@type": "MonetaryAmount",
        currency: "USD",
        value: { "@type": "QuantitativeValue", minValue: 130_000, maxValue: 175_000, unitText: "YEAR" },
      },
    })}</script></html>`;

    // Breezy falls back to JSON-LD baseSalary when p.salary is empty
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const u = String(input);
        if (u.endsWith("/json")) return json([{ id: "abc123", name: "Backend Engineer", salary: "" }]);
        return text(ldHtml);
      }),
    );
    const [breezy] = await new BreezyAdapter().fetch({ slug: "acme" });
    expect(breezy!.salaryRaw).toBe("USD 130000 - 175000 per year");

    // TalentBrew reads baseSalary from job page JSON-LD
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const u = String(input);
        if (u.includes("/search-jobs/results")) {
          return json({
            hasJobs: true,
            results: `<section data-total-results="1" data-total-pages="1"><a href="/job/us/backend/1/999"><h2>Backend Engineer</h2><span class="job-location">Austin, TX</span></a></section>`,
          });
        }
        return text(ldHtml);
      }),
    );
    const [tb] = await new TalentBrewAdapter().fetch({ slug: "jobs.example.com" });
    expect(tb!.salaryRaw).toBe("USD 130000 - 175000 per year");

    // Instahyre reads baseSalary from public HTML page JSON-LD
    const ihHtml = `<html><script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org/",
      "@type": "JobPosting",
      datePosted: "2026-11-05",
      baseSalary: {
        "@type": "MonetaryAmount",
        currency: "INR",
        value: { "@type": "QuantitativeValue", minValue: 2_500_000, maxValue: 4_000_000, unitText: "YEAR" },
      },
    })}</script></html>`;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const u = String(input);
        if (u.includes("/api/v1/job_search")) {
          return json({
            objects: [{ id: 777, title: "SDE 2", public_url: "https://www.instahyre.com/job-777/", employer: { company_name: "Acme" } }],
            meta: { total_count: 1 },
          });
        }
        if (u.includes("/api/v1/employer_public_jobs/777")) {
          return json({ is_active: true, description: "<p>Build APIs</p>", workex_min: 2, workex_max: 5, locations: ["Bengaluru"] });
        }
        return text(ihHtml);
      }),
    );
    const [ih] = await new InstahyreAdapter().fetch({ query: "go", limit: 5 });
    expect(ih!.salaryRaw).toBe("INR 2500000 - 4000000 per year");
    expect(ih!.postedAt).toBe("2026-11-05");
  });

  it("Rippling, Zoho, and TimesJobs extract structured salary fields and skip undisclosed placeholders", async () => {
    expect(
      ripplingSalary({
        payRangeDetails: [{ rangeStart: 140_000, rangeEnd: 185_000, currency: "USD", frequency: "YEARLY" }],
      }),
    ).toBe("USD 140000 - 185000 per year");
    expect(ripplingSalary({ payRange: "$120,000 - $150,000" })).toBe("$120,000 - $150,000");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const u = String(input);
        if (u.includes("/v2/board/")) return json({ items: [{ id: "r1", name: "Backend Engineer" }], totalPages: 1 });
        return json({ companyName: "Acme", payRangeDetails: [{ min: 150_000, max: 190_000, currency: "USD", interval: "YEAR" }] });
      }),
    );
    const [rp] = await new RipplingAdapter().fetch({ slug: "acme" });
    expect(rp!.salaryRaw).toBe("USD 150000 - 190000 per year");

    expect(zohoSalary({ Min_Salary: 1_800_000, Max_Salary: 2_600_000, Currency: "INR" })).toBe("INR 1800000 - 2600000");
    expect(zohoSalary({ Salary: "20 - 30 LPA" })).toBe("20 - 30 LPA");
    expect(zohoSalary({ Salary: "As per Industry Standards" })).toBeNull();
    expect(zohoSalary({ Salary: "Not Disclosed" })).toBeNull();

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const u = String(input);
        if (!u.includes("/Job_Openings/")) return json({ data: [{ id: "z1", Posting_Title: "SDE", Publish: true }] });
        return json({ data: [{ id: "z1", Posting_Title: "SDE", Salary: "22 - 32 LPA", Job_Description: "<p>Go</p>" }] });
      }),
    );
    const [z] = await new ZohoRecruitAdapter().fetch({ slug: "careers.acme.in" });
    expect(z!.salaryRaw).toBe("22 - 32 LPA");

    expect(timesJobsSalary({ salary: "As per Industry Standards", lowSalary: 0, highSalary: 0 })).toBeNull();
    expect(timesJobsSalary({ salary: "Not Disclosed" })).toBeNull();
    expect(timesJobsSalary({ salary: "Rs 15.00 - 22.00 Lacs p.a." })).toBe("Rs 15.00 - 22.00 Lacs p.a.");
    expect(timesJobsSalary({ salary: "Not Disclosed", lowSalary: 1_500_000, highSalary: 2_400_000 })).toBe("INR 1500000 - 2400000");
    expect(timesJobsSalary({ ctc: "18-24 LPA" })).toBe("18-24 LPA");
  });

  it("RSS/Atom extracts <salary>, <job:salary>, and <remotive:salary> into salaryRaw", () => {
    const xml = `<rss version="2.0" xmlns:job="https://example.org/job" xmlns:remotive="https://remotive.com/ns">
      <channel><title>Jobs</title>
        <item><title>Backend at Acme</title><guid>1</guid><salary>$140,000 - $170,000</salary><description>Go</description></item>
        <item><title>SRE at Beta</title><guid>2</guid><job:salary>EUR 80,000 - 95,000</job:salary><description>K8s</description></item>
        <item><title>Data at Gamma</title><guid>3</guid><remotive:salary>$120k - $150k</remotive:salary><description>SQL</description></item>
      </channel>
    </rss>`;
    const feed = parseFeed(xml);
    expect(feed.items.map((i) => i.salary)).toEqual(["$140,000 - $170,000", "EUR 80,000 - 95,000", "$120k - $150k"]);
    const raws = parseRssItems(feed.items, { feedKey: "k" });
    expect(raws.map((r) => r.salaryRaw)).toEqual(["$140,000 - $170,000", "EUR 80,000 - 95,000", "$120k - $150k"]);
  });
});

describe("Broken salary extraction fixes", () => {
  it("HN Who is Hiring leaves salaryRaw null so fundraising ($500k) never becomes pay while real JD pay still parses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const u = String(input);
        if (u.includes("search_by_date")) {
          return json({ hits: [{ objectID: "1", title: "Ask HN: Who is hiring? (November 2026)", created_at: "2026-11-01T00:00:00Z" }] });
        }
        return json({
          children: [
            {
              id: 10,
              author: "founder1",
              text: "Acme AI | Backend Engineer | San Francisco, CA | ONSITE<p>We raised $500k in seed funding to build developer tools. Apply: https://acme.ai/jobs",
            },
            {
              id: 11,
              author: "founder2",
              text: "Beta Corp | Senior Backend Engineer | Remote (US)<p>Salary: $170k - $210k plus equity. Apply: https://beta.dev/jobs",
            },
          ],
        });
      }),
    );

    const [raised, realPay] = await new HnWhoIsHiringAdapter().fetch({});
    expect(raised!.salaryRaw).toBeNull();
    expect(realPay!.salaryRaw).toBeNull();
    // Fundraising amount is rejected by core's context guards when parsed from jdText
    expect(normalizePosting(raised!).salary).toMatchObject({ min: null, max: null, source: "none" });
    // Genuine salary in jdText is still extracted cleanly
    expect(normalizePosting(realPay!).salary).toMatchObject({ min: 170_000, max: 210_000, currency: "USD" });
  });

  it("Adzuna maps currencies for all 19 supported countries and formats cap-only ranges", () => {
    const pairs: Array<[string, string]> = [
      ["us", "USD"], ["gb", "GBP"], ["in", "INR"], ["de", "EUR"], ["fr", "EUR"],
      ["nl", "EUR"], ["es", "EUR"], ["it", "EUR"], ["at", "EUR"], ["be", "EUR"],
      ["ca", "CAD"], ["au", "AUD"], ["nz", "NZD"], ["sg", "SGD"], ["ch", "CHF"],
      ["pl", "PLN"], ["br", "BRL"], ["mx", "MXN"], ["za", "ZAR"],
    ];
    for (const [cc, cur] of pairs) {
      const [row] = parseAdzunaResults(
        { results: [{ id: `j-${cc}`, title: "Engineer", salary_min: 80_000, salary_max: 100_000, salary_is_predicted: "0" }] },
        cc,
      );
      expect(row!.salaryRaw, cc).toBe(`${cur} 80000 - 100000`);
    }
    const [cap] = parseAdzunaResults(
      { results: [{ id: "cap", title: "Engineer", salary_min: 0, salary_max: 140_000, salary_is_predicted: "0" }] },
      "ca",
    );
    expect(cap!.salaryRaw).toBe("up to CAD 140000");
  });

  it("Cap-only salaries emit 'up to ...' across Himalayas, RemoteOK, Jobicy, Recruitee, Personio, Peerlist, and Darwinbox", async () => {
    // Himalayas
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        json({
          jobs: [
            { title: "Backend Engineer", companyName: "Acme", guid: "https://himalayas.app/companies/acme/jobs/1", minSalary: 0, maxSalary: 160_000, currency: "USD" },
          ],
        }),
      ),
    );
    const [him] = await new HimalayasAdapter().fetch({ query: "backend", params: { country: "US" } });
    expect(him!.salaryRaw).toBe("up to USD 160000");

    // RemoteOK
    const [rok] = parseRemoteOk([
      { id: "1", company: "Acme", position: "Backend Engineer", salary_min: 0, salary_max: 140_000 },
    ]);
    expect(rok!.salaryRaw).toBe("up to USD 140000 per year");

    // Jobicy
    const [jcy] = parseJobicyJobs([
      { id: 1, jobTitle: "Engineer", companyName: "Acme", salaryMin: 0, salaryMax: 120_000, salaryCurrency: "USD", salaryPeriod: "yearly" },
    ]);
    expect(jcy!.salaryRaw).toBe("up to USD 120000 per year");

    // Recruitee
    const [rec] = parseRecruiteeOffers(
      [{ id: 1, title: "Engineer", status: "published", salary: { min: null, max: "6000", currency: "EUR", period: "month" } }],
      "acme",
    );
    expect(rec!.salaryRaw).toBe("up to EUR 6000 per month");

    // Personio
    const pXml = `<workzag-jobs><position><id>1</id><name>Engineer</name><office>Berlin</office>
      <salaryInformation><min></min><max>85000.00</max><currencyCode>EUR</currencyCode><type>yearly</type></salaryInformation>
    </position></workzag-jobs>`;
    vi.stubGlobal("fetch", vi.fn(async () => text(pXml)));
    const [per] = await new PersonioAdapter().fetch({ slug: "acme" });
    expect(per!.salaryRaw).toBe("up to EUR 85000 yearly");

    // Peerlist
    const plHtml = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: {
        pageProps: {
          jobsData: {
            jobs: [
              {
                jobId: "P1",
                jobTitle: "Backend Engineer",
                company: { name: "Acme", profileHandle: "acme" },
                salary: { currency: "USD", min: 0, max: 150_000, unit: "year" },
              },
            ],
          },
        },
      },
    })}</script>`;
    expect(parsePeerlistPage(plHtml)!.postings[0]!.salaryRaw).toBe("up to USD 150000 per year");

    // Darwinbox: cap-only AND never hardcodes INR for non-India jobs
    const board = parseDarwinboxSlug("acme")!;
    const dbxBody = JSON.stringify({
      status: "success",
      data: [
        {
          id: "d1",
          title: "Backend Engineer",
          country: "India",
          officelocations_without_area: ["Bengaluru, India"],
          salary_currency: "",
          salary_min: "0",
          salary_max: "2500000",
          salary_timeframe: "Annual",
        },
        {
          id: "d2",
          title: "US Backend Engineer",
          country: "United States",
          officelocations_without_area: ["Austin, TX, United States"],
          salary_currency: "",
          salary_min: "120000",
          salary_max: "160000",
          salary_timeframe: "Annual",
        },
      ],
    });
    const dbx = parseDarwinboxJobs(dbxBody, board, "Acme")!.postings;
    expect(dbx[0]!.salaryRaw).toBe("up to INR 2500000 Annual");
    expect(dbx[1]!.salaryRaw).toBe("120000 - 160000 Annual");
    expect(dbx[1]!.salaryRaw).not.toContain("INR");
  });
});
