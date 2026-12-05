import { describe, expect, it } from "vitest";
import type { FeedCard } from "@jobflow/service";
import { STATIC_FX, salarySliderTicks } from "@jobflow/core";
import {
  convertMinPay,
  countActiveFilters,
  currencyBucketOf,
  effectiveSliderCurrency,
  emptyFilters,
  hasActiveFilters,
  hiddenBy,
  hydrateFilters,
  parseInitialFilters,
  serializeFilterParams,
  sliderCurrencyChoices,
  switchSliderCurrency,
  toggleCurrencyFilter,
  type FeedPayMeta,
} from "../lib/feedFilters";

const FX: FeedPayMeta["fx"] = { asOf: STATIC_FX.asOf, perUsd: STATIC_FX.perUsd };

function makeCard(overrides: Partial<FeedCard> = {}): FeedCard {
  return {
    id: "c1",
    companyId: "co1",
    title: "Backend Engineer",
    company: "Acme",
    score: 82,
    archetype: "backend",
    source: "greenhouse",
    tier: "tier1",
    ats: "greenhouse",
    ageDays: 2,
    atsDirect: true,
    location: {
      mode: "remote",
      label: "Remote · worldwide",
      place: "Worldwide",
      places: ["Worldwide"],
      remoteGeo: "worldwide",
      country: null,
      countries: [],
      confidence: 0.9,
    },
    experience: { min: 3, max: 6, fit: "ok" },
    workable: true,
    agency: false,
    services: false,
    companyType: null,
    companyTypeReason: null,
    trust: 0.85,
    level: "mid",
    levelNote: null,
    stackNote: null,
    skills: ["java", "kafka"],
    comp: null,
    payCurrency: "USD",
    payCurrencySource: "location",
    rating: null,
    redFlags: [],
    applyUrl: "https://example.com/apply",
    applied: false,
    bookmarked: false,
    archived: false,
    invalidated: false,
    invalidReason: null,
    presets: ["global-remote"],
    siblings: [],
    alsoPosted: "",
    bestResume: null,
    ...overrides,
  };
}

function statedComp(currency: string, min: number | null, max: number | null): NonNullable<FeedCard["comp"]> {
  return {
    label: `${currency} ${min ?? ""}–${max ?? ""}`,
    currency,
    min,
    max,
    median: null,
    period: "year",
    estimate: false,
    rough: false,
    confidence: "high",
    confidenceScore: null,
    source: "structured",
    basis: null,
    note: null,
    warning: null,
    rateDate: null,
  };
}

function estimatedComp(currency: string, min: number, max: number, median: number, rough = false): NonNullable<FeedCard["comp"]> {
  return {
    label: `est. ${currency} ${min}–${max}`,
    currency,
    min,
    max,
    median,
    period: "year",
    estimate: true,
    rough,
    confidence: rough ? "low" : "medium",
    confidenceScore: rough ? 0.3 : 0.65,
    source: "corpus",
    basis: "similar roles",
    note: null,
    warning: null,
    rateDate: null,
  };
}

describe("currencyBucketOf", () => {
  it("buckets USD, INR, other ISO currencies, and unknown null", () => {
    expect(currencyBucketOf({ payCurrency: "USD", comp: null })).toBe("USD");
    expect(currencyBucketOf({ payCurrency: "inr", comp: null })).toBe("INR");
    expect(currencyBucketOf({ payCurrency: "EUR", comp: null })).toBe("OTHER");
    expect(currencyBucketOf({ payCurrency: "GBP", comp: null })).toBe("OTHER");
    expect(currencyBucketOf({ payCurrency: null, comp: statedComp("CAD", 100_000, 140_000) })).toBe("OTHER");
    expect(currencyBucketOf({ payCurrency: null, comp: null })).toBeNull();
  });
});

describe("effectiveSliderCurrency", () => {
  const feedPayINR = { displayCurrency: "INR", floorCurrency: "INR", fx: FX };
  const feedPayNone = { displayCurrency: null, floorCurrency: "USD", fx: FX };

  it("prefers explicit payCurrency override first", () => {
    const f = { ...emptyFilters(), payCurrency: "GBP", currencies: new Set(["USD"]) };
    expect(effectiveSliderCurrency(f, feedPayINR, [])).toBe("GBP");
  });

  it("follows sole USD or INR currency filter when no explicit override", () => {
    expect(effectiveSliderCurrency({ ...emptyFilters(), currencies: new Set(["USD"]) }, feedPayINR, [])).toBe("USD");
    expect(effectiveSliderCurrency({ ...emptyFilters(), currencies: new Set(["INR"]) }, feedPayNone, [])).toBe("INR");
  });

  it("falls back to feedPay displayCurrency → floorCurrency → dominant card currency → USD", () => {
    const f = emptyFilters();
    expect(effectiveSliderCurrency(f, feedPayINR, [])).toBe("INR");
    expect(effectiveSliderCurrency(f, feedPayNone, [])).toBe("USD");
    const cards = [
      makeCard({ payCurrency: "EUR" }),
      makeCard({ payCurrency: "EUR" }),
      makeCard({ payCurrency: "USD" }),
    ];
    expect(effectiveSliderCurrency(f, { displayCurrency: null, floorCurrency: "" }, cards)).toBe("EUR");
    expect(effectiveSliderCurrency(f, null, [])).toBe("USD");
  });

  it("does not switch slider to OTHER when sole bucket is OTHER", () => {
    const f = { ...emptyFilters(), currencies: new Set(["OTHER"]) };
    expect(effectiveSliderCurrency(f, feedPayINR, [])).toBe("INR");
  });
});

describe("currency switching + conversion snap", () => {
  const feedPayINR: FeedPayMeta = { displayCurrency: "INR", floorCurrency: "INR", period: "year", fx: FX };

  it("converts ₹40L to ~$40k (never $4,000,000) when toggling currency filter to USD", () => {
    const start = { ...emptyFilters(), minPay: 4_000_000 }; // ₹40L in INR
    const next = toggleCurrencyFilter(start, "USD", feedPayINR, []);
    expect([...next.currencies]).toEqual(["USD"]);
    expect(next.payCurrency).toBeNull();
    // 4_000_000 / 93.44 ≈ $42,808 → nearest USD tick is $40,000
    expect(next.minPay).toBe(40_000);
    expect(salarySliderTicks("USD")).toContain(next.minPay);
  });

  it("converts $150k to nearest INR tick when switching slider currency to INR", () => {
    const start = { ...emptyFilters(), currencies: new Set(["USD"]), minPay: 150_000 };
    const next = switchSliderCurrency(start, "INR", feedPayINR, []);
    expect(next.payCurrency).toBe("INR");
    // 150_000 * 93.44 = 14_016_000 → nearest INR tick is 15_000_000 (₹1.5Cr)
    expect(next.minPay).toBe(15_000_000);
    expect(salarySliderTicks("INR")).toContain(next.minPay);
  });

  it("clears explicit payCurrency override when narrowing filter to sole USD or INR", () => {
    const start = { ...emptyFilters(), payCurrency: "INR", minPay: 5_000_000 };
    const next = toggleCurrencyFilter(start, "USD", feedPayINR, []);
    expect(next.payCurrency).toBeNull();
    expect(effectiveSliderCurrency(next, feedPayINR, [])).toBe("USD");
    expect(next.minPay).toBe(60_000); // 5_000_000 / 93.44 ≈ $53,510 → nearest USD tick $60k
  });

  it("keeps minPay = 0 when switching currency at 'any'", () => {
    const next = toggleCurrencyFilter(emptyFilters(), "USD", feedPayINR, []);
    expect(next.minPay).toBe(0);
    expect(convertMinPay(0, "INR", "USD", FX)).toBe(0);
  });

  it("includes USD, INR, and any extra feed currencies in sliderCurrencyChoices", () => {
    const cards = [makeCard({ payCurrency: "EUR" }), makeCard({ payCurrency: "GBP" }), makeCard({ payCurrency: "EUR" })];
    expect(sliderCurrencyChoices(feedPayINR, cards, "INR")).toEqual(["USD", "INR", "EUR", "GBP"]);
  });
});

describe("hiddenBy — pay currency, stated vs estimated vs unpriced, and cross-currency FX", () => {
  const usdStatedHigh = makeCard({ payCurrency: "USD", payCurrencySource: "stated", comp: statedComp("USD", 150_000, 190_000) });
  const usdStatedLow = makeCard({ payCurrency: "USD", payCurrencySource: "stated", comp: statedComp("USD", 60_000, 80_000) });
  const inrStatedMid = makeCard({ payCurrency: "INR", payCurrencySource: "stated", comp: statedComp("INR", 2_500_000, 3_500_000) });
  const inrEstLow = makeCard({ payCurrency: "INR", payCurrencySource: "estimated", comp: estimatedComp("INR", 1_200_000, 2_000_000, 1_600_000) });
  const inrEstHigh = makeCard({ payCurrency: "INR", payCurrencySource: "estimated", comp: estimatedComp("INR", 2_500_000, 4_200_000, 3_300_000) });
  const unpriced = makeCard({ payCurrency: "INR", payCurrencySource: "location", comp: null });
  const eurUnpriced = makeCard({ payCurrency: "EUR", payCurrencySource: "location", comp: null });
  const unknownCur = makeCard({ payCurrency: null, payCurrencySource: null, comp: null });

  it("filters by USD / INR / OTHER currency bucket transparently", () => {
    const onlyUsd = { ...emptyFilters(), currencies: new Set(["USD"]) };
    expect(hiddenBy(usdStatedHigh, onlyUsd, "USD", FX)).toBeNull();
    expect(hiddenBy(inrStatedMid, onlyUsd, "USD", FX)).toBe("pay currency");
    expect(hiddenBy(eurUnpriced, onlyUsd, "USD", FX)).toBe("pay currency");
    expect(hiddenBy(unknownCur, onlyUsd, "USD", FX)).toBe("pay currency");

    const onlyOther = { ...emptyFilters(), currencies: new Set(["OTHER"]) };
    expect(hiddenBy(eurUnpriced, onlyOther, "USD", FX)).toBeNull();
    expect(hiddenBy(usdStatedHigh, onlyOther, "USD", FX)).toBe("pay currency");
  });

  it("keeps unpriced cards shown by default even when minPay > 0 (Invariant #4)", () => {
    const f = { ...emptyFilters(), minPay: 3_000_000 };
    expect(hiddenBy(unpriced, f, "INR", FX)).toBeNull();
    expect(hiddenBy(inrStatedMid, f, "INR", FX)).toBeNull(); // max 35L >= 30L
    expect(hiddenBy(inrEstHigh, f, "INR", FX)).toBeNull(); // upper band 42L >= 30L
    expect(hiddenBy(inrEstLow, f, "INR", FX)).toBe("min pay (est.)"); // upper band 20L < 30L
  });

  it("hides unpriced cards when hideUnpriced is enabled", () => {
    const f = { ...emptyFilters(), hideUnpriced: true };
    expect(hiddenBy(unpriced, f, "INR", FX)).toBe("no pay info");
    expect(hiddenBy(inrEstLow, f, "INR", FX)).toBeNull();
    expect(hiddenBy(inrStatedMid, f, "INR", FX)).toBeNull();
  });

  it("hides both estimates and unpriced when statedPayOnly is enabled", () => {
    const f = { ...emptyFilters(), statedPayOnly: true };
    expect(hiddenBy(unpriced, f, "INR", FX)).toBe("stated pay only");
    expect(hiddenBy(inrEstHigh, f, "INR", FX)).toBe("stated pay only");
    expect(hiddenBy(inrStatedMid, f, "INR", FX)).toBeNull();
  });

  it("checks minPay across currencies with FX conversion + uncertainty margin", () => {
    // $80k max USD ≈ ₹74.75L — passes a ₹40L INR slider, fails a ₹1.5Cr INR slider
    expect(hiddenBy(usdStatedLow, { ...emptyFilters(), minPay: 4_000_000 }, "INR", FX)).toBeNull();
    expect(hiddenBy(usdStatedLow, { ...emptyFilters(), minPay: 15_000_000 }, "INR", FX)).toBe("min pay");

    // ₹35L max INR ≈ $37.5k — clearly below $100k USD slider
    expect(hiddenBy(inrStatedMid, { ...emptyFilters(), minPay: 100_000 }, "USD", FX)).toBe("min pay");
    // $37.5k + >=3% FX uncertainty is ~>= $38.6k; against $38k it passes (no shaky exclusion)
    expect(hiddenBy(inrStatedMid, { ...emptyFilters(), minPay: 38_000 }, "USD", FX)).toBeNull();
  });
});

describe("URL round-trip (parseInitialFilters + serializeFilterParams)", () => {
  it("round-trips view, currencies, minPay, payCur, stated, and priced", () => {
    const filters = {
      ...emptyFilters(),
      currencies: new Set(["INR", "USD"]),
      minPay: 3_000_000,
      payCurrency: "INR",
      statedPayOnly: true,
      hideUnpriced: false,
    };
    const qs = serializeFilterParams({ kind: "view", id: "remote-india" }, filters, "INR");
    const sp = new URLSearchParams(qs);
    expect(sp.get("view")).toBe("remote-india");
    expect(sp.get("cur")).toBe("USD,INR");
    expect(sp.get("minPay")).toBe("3000000");
    expect(sp.get("payCur")).toBe("INR");
    expect(sp.get("stated")).toBe("1");
    expect(sp.get("priced")).toBeNull();

    const parsed = parseInitialFilters(sp);
    expect(parsed).toEqual({
      currencies: ["USD", "INR"],
      minPay: 3_000_000,
      payCurrency: "INR",
      statedPayOnly: true,
      hideUnpriced: false,
      resumes: [],
      resumeActions: [],
    });

    const hydrated = hydrateFilters(parsed);
    expect([...hydrated.currencies]).toEqual(["USD", "INR"]);
    expect(hydrated.minPay).toBe(3_000_000);
    expect(hydrated.payCurrency).toBe("INR");
    expect(hydrated.statedPayOnly).toBe(true);
    expect(hydrated.hideUnpriced).toBe(false);
    expect([...hydrated.resumes]).toEqual([]);
    expect([...hydrated.resumeActions]).toEqual([]);
  });

  it("round-trips best résumé (`res`) and apply readiness (`act`) URL params", () => {
    const filters = {
      ...emptyFilters(),
      resumes: new Set(["backend", "ai"]),
      resumeActions: new Set(["tailor", "use_as_is"]),
    };
    const qs = serializeFilterParams({ kind: "all" }, filters, "USD");
    const sp = new URLSearchParams(qs);
    expect(sp.get("res")).toBe("ai,backend");
    expect(sp.get("act")).toBe("use_as_is,tailor");

    const parsed = parseInitialFilters(sp);
    expect(parsed.resumes).toEqual(["ai", "backend"]);
    expect(parsed.resumeActions).toEqual(["use_as_is", "tailor"]);

    const hydrated = hydrateFilters(parsed);
    expect([...hydrated.resumes]).toEqual(["ai", "backend"]);
    expect([...hydrated.resumeActions]).toEqual(["use_as_is", "tailor"]);
  });

  it("omits payCur when sole currency filter (USD/INR) already determines slider currency", () => {
    const filters = { ...emptyFilters(), currencies: new Set(["USD"]), minPay: 140_000 };
    const qs = serializeFilterParams({ kind: "all" }, filters, "USD");
    const sp = new URLSearchParams(qs);
    expect(sp.get("view")).toBeNull();
    expect(sp.get("cur")).toBe("USD");
    expect(sp.get("minPay")).toBe("140000");
    expect(sp.get("payCur")).toBeNull();
  });

  it("includes payCur when minPay > 0 without a sole USD/INR currency filter", () => {
    const filters = { ...emptyFilters(), minPay: 3_000_000 };
    const qs = serializeFilterParams({ kind: "all" }, filters, "INR");
    const sp = new URLSearchParams(qs);
    expect(sp.get("minPay")).toBe("3000000");
    expect(sp.get("payCur")).toBe("INR");
  });

  it("sanitizes invalid URL params safely", () => {
    const parsed = parseInitialFilters({
      cur: "usd,bogus,INR,usd",
      minPay: "-500",
      payCur: "ZZZ",
      stated: "0",
      priced: "true",
      res: "AI, bad slug!,backend,ai",
      act: "tailor,bogus,USE_AS_IS,tailor",
    });
    expect(parsed).toEqual({
      currencies: ["USD", "INR"],
      minPay: 0,
      payCurrency: null,
      statedPayOnly: false,
      hideUnpriced: true,
      resumes: ["ai", "backend"],
      resumeActions: ["use_as_is", "tailor"],
    });
  });

  it("filters cards by winning résumé (`resumes`) and apply readiness (`resumeActions`)", () => {
    const aiReady = makeCard({
      bestResume: {
        id: "r1",
        slug: "ai",
        name: "AI Engineer",
        score: 91,
        scores: { ai: 91, backend: 82 },
        advice: {
          action: "use_as_is",
          resumeSlug: "ai",
          resumeName: "AI Engineer",
          score: 91,
          runnerUp: null,
          coveredSkills: ["python"],
          addableSkills: [],
          missingSkills: [],
          coveragePct: 90,
          summary: "Apply with ai as-is (90% skill match)",
        },
      },
    });
    const backendTailor = makeCard({
      bestResume: {
        id: "r2",
        slug: "backend",
        name: "Backend Engineer",
        score: 84,
        scores: { backend: 84, ai: 70 },
        advice: {
          action: "tailor",
          resumeSlug: "backend",
          resumeName: "Backend Engineer",
          score: 84,
          runnerUp: null,
          coveredSkills: ["java"],
          addableSkills: ["kafka"],
          missingSkills: [],
          coveragePct: 75,
          summary: "Tailor backend — pull in kafka",
        },
      },
    });
    const singleMode = makeCard({ bestResume: null });

    const onlyAi = { ...emptyFilters(), resumes: new Set(["ai"]) };
    expect(hiddenBy(aiReady, onlyAi, "USD", FX)).toBeNull();
    expect(hiddenBy(backendTailor, onlyAi, "USD", FX)).toBe("best résumé");
    expect(hiddenBy(singleMode, onlyAi, "USD", FX)).toBe("best résumé");

    const onlyTailor = { ...emptyFilters(), resumeActions: new Set(["tailor"]) };
    expect(hiddenBy(backendTailor, onlyTailor, "USD", FX)).toBeNull();
    expect(hiddenBy(aiReady, onlyTailor, "USD", FX)).toBe("apply readiness");
    expect(hiddenBy(singleMode, onlyTailor, "USD", FX)).toBe("apply readiness");
  });

  it("counts active filters cleanly including resumes and resumeActions", () => {
    expect(countActiveFilters(emptyFilters())).toBe(0);
    expect(hasActiveFilters(emptyFilters())).toBe(false);

    const f1 = {
      ...emptyFilters(),
      currencies: new Set(["USD", "INR"]),
      minPay: 120_000,
      hideUnpriced: true,
    };
    expect(countActiveFilters(f1)).toBe(4); // 2 currencies + minPay + hideUnpriced

    const f2 = { ...f1, statedPayOnly: true };
    expect(countActiveFilters(f2)).toBe(4); // 2 currencies + minPay + statedPayOnly (hideUnpriced subsumed)

    const f3 = { ...emptyFilters(), resumes: new Set(["ai", "backend"]), resumeActions: new Set(["use_as_is"]) };
    expect(countActiveFilters(f3)).toBe(3);
    expect(hasActiveFilters(f3)).toBe(true);
  });
});
