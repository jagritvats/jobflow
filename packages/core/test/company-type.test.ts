import { describe, expect, it } from "vitest";
import { classifyCompanyType } from "../src/index.js";

describe("classifyCompanyType", () => {
  it("tags YC, VC boards, and startup metadata as startup", () => {
    expect(
      classifyCompanyType({
        companyName: "Boundary",
        source: "yc",
        raw: { companyBatchName: "W23" },
      }),
    ).toEqual({ type: "startup", reason: "Y Combinator (W23)" });

    expect(
      classifyCompanyType({
        companyName: "Plum HQ",
        source: "consider",
        raw: { companyStaffCount: 180, stages: [{ label: "Series B" }] },
      }),
    ).toEqual({ type: "startup", reason: "Series B startup" });

    expect(
      classifyCompanyType({
        companyName: "TinyAI",
        source: "getro",
        raw: { organization: { stage: "series_a", head_count: 2 } },
      }),
    ).toEqual({ type: "startup", reason: "series a startup" });
  });

  it("tags large public tech, MNCs, IT services, enterprise ATS, and 1000+ employee firms as corporate", () => {
    expect(classifyCompanyType({ companyName: "Google", source: "greenhouse" }).type).toBe("corporate");
    expect(classifyCompanyType({ companyName: "JPMorgan Chase", source: "workday", atsType: "workday" }).type).toBe("corporate");
    expect(classifyCompanyType({ companyName: "Acme Services", companyTags: ["services"], source: "hirist" }).type).toBe("corporate");
    expect(
      classifyCompanyType({
        companyName: "BigGrowthCo",
        source: "consider",
        raw: { companyStaffCount: 1800, stages: [{ label: "1000+ employees" }] },
      }).type,
    ).toBe("corporate");
    expect(classifyCompanyType({ companyName: "Unknown Enterprise", atsType: "workday", source: "workday" }).type).toBe("corporate");
  });

  it("returns null when genuinely ambiguous", () => {
    expect(classifyCompanyType({ companyName: "Quiet Labs", source: "greenhouse", atsType: "greenhouse" })).toEqual({
      type: null,
      reason: null,
    });
  });
});
