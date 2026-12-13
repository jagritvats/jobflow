import { describe, expect, it } from "vitest";
import { InMemoryRepository } from "@jobflow/db";
import { normCompany, normalizePosting, postingAgeDays, scoreSourceTrust, type Posting, type RawPosting } from "@jobflow/core";
import { toNewPosting } from "@jobflow/pipeline";
import { getFeed } from "../src/index.js";

const embed = Object.assign(async () => [1, 0, 0], { id: "test" });

/**
 * The pre-onboarding browse feed now streams the corpus and keeps a bounded top-N instead of
 * sorting `listActivePostings()`. Same picks, same order as the one-array sort. Fictional data.
 */
describe("browse feed streams the corpus", () => {
  it("returns the same top postings, in the same order, as sorting the whole corpus", async () => {
    const repo = new InMemoryRepository();
    const tenant = await repo.createTenant({ name: "t" });
    const now = Date.now();
    // enough rows that the bounded keep-best cuts several times mid-stream
    for (let i = 0; i < 1200; i++) {
      const name = `Fernwick ${i % 40} Labs`;
      const company = await repo.upsertCompany({ name, nameNorm: normCompany(name), atsType: "greenhouse", atsSlug: `fw${i % 40}` });
      const raw: RawPosting = {
        source: i % 7 === 0 ? "remotive" : "greenhouse", tier: "tier1", atsType: i % 7 === 0 ? "unknown" : "greenhouse",
        atsJobId: `job-${i}`, companyName: company.name, companySlug: `fw${i % 40}`, title: `Engineer ${i}`,
        // thin JDs (under 300 chars) lose trust; most are long
        jdText: i % 5 === 0 ? "Short." : "Build and run services in Go and Postgres. ".repeat(10 + (i % 4)),
        jdHtml: null, locationRaw: "Remote", applyUrl: `https://example.com/apply/${i}`, salaryRaw: null,
        postedAt: new Date(now - i * 37 * 60_000 - (i % 3) * 86_400_000), fetchedAt: new Date(now), raw: {},
      };
      await repo.upsertPosting(await toNewPosting(normalizePosting(raw), company.id, company.name, embed));
    }
    const feed = await getFeed(repo, tenant.id, { bootstrap: false, limit: 30, groupSiblings: false, diversify: false });
    expect(feed.stats.mode).toBe("browse");

    const key = (p: Posting) => scoreSourceTrust(p).score / (1 + postingAgeDays(p) / 14);
    const expected = (await repo.listActivePostings())
      .filter((p) => p.status === "active" && !p.canonicalId)
      .sort((a, b) => key(b) - key(a))
      .slice(0, 30)
      .map((p) => p.id);
    expect(feed.cards.map((c) => c.id)).toEqual(expected);

    // and a later page continues the same order
    const page2 = await getFeed(repo, tenant.id, { bootstrap: false, limit: 30, offset: 30, groupSiblings: false, diversify: false });
    const expected2 = (await repo.listActivePostings())
      .filter((p) => p.status === "active" && !p.canonicalId)
      .sort((a, b) => key(b) - key(a))
      .slice(30, 60)
      .map((p) => p.id);
    expect(page2.cards.map((c) => c.id)).toEqual(expected2);
  });
});
