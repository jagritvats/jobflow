import { describe, expect, it } from "vitest";
import { normalizePosting } from "@jobflow/core";
import { cutshortToRaw, type CsJob } from "../src/india/cutshort.js";

// fictional, minimised from the live `__NEXT_DATA__` shape (2026-11)
const job = (over: Partial<CsJob> = {}): CsJob => ({
  _id: "cs-1",
  headline: "Backend Developer",
  companyDetails: { name: "Leading provider of trading software" },
  sanitizedComment: "<p>Build order-matching services in Java.</p>",
  locationsText: "Bengaluru (Bangalore)",
  ...over,
});

describe("Cutshort: the poster's own 'hiring for a client' flag", () => {
  it("sets postedByAgency at the source when the poster says so", () => {
    const raw = cutshortToRaw(job({ hiringForClient: true }));
    expect(raw.postedByAgency).toBe(true);
    expect(normalizePosting(raw).postedByAgency).toBe(true);
  });

  it("leaves a 'no' to the name/JD rule (recruiters under their own brand often leave it off)", () => {
    const own = cutshortToRaw(job({ hiringForClient: false }));
    expect(own.postedByAgency).toBeUndefined();
    expect(normalizePosting(own).postedByAgency).toBe(false);
    const agency = cutshortToRaw(job({ hiringForClient: false, companyDetails: { name: "Example Staffing Solutions" } }));
    expect(normalizePosting(agency).postedByAgency).toBe(true);
  });

  it("keeps a multi-city listing's cities in India", () => {
    const raw = cutshortToRaw(job({ locationsText: "Bengaluru (Bangalore), Hyderabad, Pune" }));
    expect(normalizePosting(raw).location).toMatchObject({ country: "India", countries: ["IN"] });
  });

  it("formats salaries without zero-floors, preserves decimal precision, and supports non-INR currencies", () => {
    // zero min → cap-only "up to", never "₹0-25 LPA"
    const cap = cutshortToRaw(job({ salaryRange: { currency: "INR", min: 0, max: 2_500_000 } }));
    expect(cap.salaryRaw).toBe("up to INR 2500000");
    expect(normalizePosting(cap).salary).toMatchObject({ min: null, max: 2_500_000, currency: "INR", confidence: "high" });

    // exact rupees / decimal precision preserved (15.5 LPA = 1,550,000)
    const dec = cutshortToRaw(job({ salaryRange: { currency: "INR", min: 1_550_000, max: 2_550_000 } }));
    expect(dec.salaryRaw).toBe("INR 1550000 - 2550000");
    expect(normalizePosting(dec).salary).toMatchObject({ min: 1_550_000, max: 2_550_000, currency: "INR" });

    // non-INR currency supported
    const usd = cutshortToRaw(job({ salaryRange: { currency: "USD", min: 90_000, max: 130_000 } }));
    expect(usd.salaryRaw).toBe("USD 90000 - 130000");
    expect(normalizePosting(usd).salary).toMatchObject({ min: 90_000, max: 130_000, currency: "USD" });

    // hidden salary stays null
    const hidden = cutshortToRaw(job({ salaryRange: { currency: "INR", min: 1_500_000, max: 2_500_000, hideSalary: true } }));
    expect(hidden.salaryRaw).toBeNull();
  });
});
