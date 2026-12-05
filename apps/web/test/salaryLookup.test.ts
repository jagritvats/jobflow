import { describe, expect, it } from "vitest";
import type { FeedCard } from "@jobflow/service";
import { buildSalaryLookupLinks, cleanRoleTitle, levelsCompanySlug } from "../lib/salaryLookup";

function makeCard(
  overrides: Partial<Pick<FeedCard, "company" | "title" | "archetype" | "location" | "comp" | "payCurrency">> = {},
): Pick<FeedCard, "company" | "title" | "archetype" | "location" | "comp" | "payCurrency"> {
  return {
    company: "Eloelo",
    title: "SDE 2 - Bengaluru (R0156)",
    archetype: "backend",
    location: {
      mode: "onsite",
      label: "Onsite · Bengaluru, India",
      place: "Bengaluru, India",
      places: ["Bengaluru, India"],
      remoteGeo: "unknown",
      country: "India",
      countries: ["IN"],
      confidence: 0.95,
    },
    comp: null,
    payCurrency: "INR",
    ...overrides,
  };
}

describe("cleanRoleTitle", () => {
  it("strips trailing location, remote markers, and req IDs while keeping the core role", () => {
    expect(cleanRoleTitle("SDE 2 - Bengaluru (R0156)")).toBe("SDE 2");
    expect(cleanRoleTitle("Senior Backend Engineer | Remote")).toBe("Senior Backend Engineer");
    expect(cleanRoleTitle("Staff Software Engineer - Bengaluru, India [Hybrid]")).toBe("Staff Software Engineer");
    expect(cleanRoleTitle("ML Engineer (Req 99421)")).toBe("ML Engineer");
    expect(cleanRoleTitle("Backend Engineer")).toBe("Backend Engineer");
  });
});

describe("levelsCompanySlug", () => {
  it("normalizes corporate and regional suffixes into a clean Levels.fyi slug", () => {
    expect(levelsCompanySlug("Walmart Global Tech India")).toBe("walmart");
    expect(levelsCompanySlug("Acme Technologies Pvt Ltd")).toBe("acme");
    expect(levelsCompanySlug("Stripe, Inc.")).toBe("stripe");
    expect(levelsCompanySlug("Weights & Biases (US)")).toBe("weights-and-biases");
  });
});

describe("buildSalaryLookupLinks", () => {
  it("builds India Google, Levels.fyi, and AmbitionBox links with YoE", () => {
    const links = buildSalaryLookupLinks(makeCard(), 3);
    expect(links.query).toBe("Eloelo average SDE 2 salary 3 years experience India");
    expect(links.googleUrl).toBe(
      `https://www.google.com/search?q=${encodeURIComponent("Eloelo average SDE 2 salary 3 years experience India")}`,
    );
    expect(links.levelsUrl).toBe("https://www.levels.fyi/companies/eloelo/salaries/software-engineer/locations/india");
    expect(links.altLabel).toBe("AmbitionBox");
    expect(links.altUrl).toContain(encodeURIComponent("site:ambitionbox.com Eloelo SDE 2 salary"));
  });

  it("omits YoE when userYoe is null or zero", () => {
    const linksNull = buildSalaryLookupLinks(makeCard(), null);
    expect(linksNull.query).toBe("Eloelo average SDE 2 salary India");

    const linksZero = buildSalaryLookupLinks(makeCard(), 0);
    expect(linksZero.query).toBe("Eloelo average SDE 2 salary India");
  });

  it("maps data_ml / data_analytics roles and non-India locations to Levels.fyi + Glassdoor", () => {
    const links = buildSalaryLookupLinks(
      makeCard({
        company: "Databricks Inc.",
        title: "Senior ML Engineer - San Francisco (JR-1022)",
        archetype: "data_ml",
        payCurrency: "USD",
        location: {
          mode: "hybrid",
          label: "Hybrid · San Francisco, United States",
          place: "San Francisco, United States",
          places: ["San Francisco, United States"],
          remoteGeo: "us_only",
          country: "United States",
          countries: ["US"],
          confidence: 0.95,
        },
      }),
      5,
    );
    expect(links.query).toBe("Databricks Inc. average Senior ML Engineer salary 5 years experience United States");
    expect(links.levelsUrl).toBe(
      "https://www.levels.fyi/companies/databricks/salaries/data-scientist/locations/united-states",
    );
    expect(links.altLabel).toBe("Glassdoor");
    expect(links.altUrl).toContain(encodeURIComponent("site:glassdoor.com Databricks Inc. Senior ML Engineer salary"));

    const analytics = buildSalaryLookupLinks(
      makeCard({
        company: "Shopify",
        title: "Data Analyst",
        archetype: "data_analytics",
        payCurrency: "CAD",
        location: {
          mode: "remote",
          label: "Remote · Canada only",
          place: "Canada",
          places: ["Canada"],
          remoteGeo: "country_only",
          country: "Canada",
          countries: ["CA"],
          confidence: 0.9,
        },
      }),
      1,
    );
    expect(analytics.query).toBe("Shopify average Data Analyst salary 1 year experience Canada");
    expect(analytics.levelsUrl).toBe("https://www.levels.fyi/companies/shopify/salaries/data-analyst/locations/canada");
    expect(analytics.altLabel).toBe("Glassdoor");
  });
});
