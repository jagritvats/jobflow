import { describe, expect, it } from "vitest";
import { dedup, dedupEmbeddingCandidates, type DedupPosting, type ParsedLocation, type SourceKind } from "../src/index.js";

/**
 * `dedupEmbeddingCandidates` lets a whole-corpus caller cluster postings WITHOUT their JD
 * vectors and fetch only the few dedup can read. That is only sound if it's a superset: dedup
 * over postings carrying vectors for the candidates alone must equal dedup over all of them.
 * Fictional companies; a seeded generator so the corpus is the same every run.
 */

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const loc = (city: string | null, country: string | null, mode: ParsedLocation["mode"] = "onsite"): ParsedLocation => ({
  mode, city, country, timezone: null, remoteGeo: mode === "remote" ? "worldwide" : "unknown", sponsorship: null, confidence: 0.9,
  ...(country ? { countries: [country] } : {}),
});

function corpus(n: number, seed: number): DedupPosting[] {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const companies = ["Quillfern Labs", "Brasswick Pay", "Tolland Robotics", "Marrow & Finch", "Oxbel Health", "Pinecrest Data", "Ulmo Freight", "Sable Yard"];
  // close phrasings of one role (title-token jaccard between 0.5 and 0.8) so stage 2 needs the vector
  const titles = [
    "Senior Backend Engineer", "Senior Backend Engineer Payments", "Senior Backend Engineer, Payments Platform",
    "Platform Engineer", "Platform Engineer Infrastructure", "Data Engineer", "Data Engineer Analytics Pipelines",
    "Frontend Developer", "Frontend Developer React", "Site Reliability Engineer",
  ];
  const sources: SourceKind[] = ["greenhouse", "lever", "himalayas", "remotive", "adzuna"];
  const places = [loc("Berlin", "DE"), loc("London", "GB"), loc(null, null, "remote"), loc("Austin", "US")];
  const out: DedupPosting[] = [];
  for (let i = 0; i < n; i++) {
    const company = pick(companies);
    const title = pick(titles);
    // vectors keyed by company + role family, with jitter: same-role pairs land above 0.92
    const family = title.split(" ")[0]!;
    const base = [...`${company}|${family}`].map((c) => (c.charCodeAt(0) % 7) + 1).slice(0, 8);
    const jitter = r() < 0.2 ? 3 : 0.05; // a few unrelated vectors
    const v = base.map((x) => x + (r() - 0.5) * jitter);
    out.push({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      companyName: company,
      title,
      location: pick(places),
      // one company only ever seen through one board: never a candidate
      source: company === "Sable Yard" ? "greenhouse" : pick(sources),
      jdEmbedding: r() < 0.9 ? v : null,
    });
  }
  return out;
}

const plain = (r: ReturnType<typeof dedup>) => ({ ids: r.canonicalIds, map: [...r.canonicalByPostingId.entries()] });

describe("dedupEmbeddingCandidates", () => {
  for (const seed of [1, 7, 42, 2026]) {
    it(`dedup with vectors for the candidates only == dedup with every vector (seed ${seed})`, () => {
      const all = corpus(600, seed);
      const want = dedupEmbeddingCandidates(all);
      const onlyCandidates = all.map((p) => ({ ...p, jdEmbedding: want.has(p.id) ? p.jdEmbedding : null }));
      expect(plain(dedup(onlyCandidates))).toEqual(plain(dedup(all)));
      // a real saving: far from every posting needs its vector fetched
      expect(want.size).toBeLessThan(all.length / 2);
      // a company seen through one source never reaches the embedding
      expect(all.filter((p) => p.companyName === "Sable Yard").some((p) => want.has(p.id))).toBe(false);
    });
  }

  it("the vectors matter on this corpus (else the equality above proves nothing)", () => {
    const all = corpus(600, 42);
    const none = all.map((p) => ({ ...p, jdEmbedding: null }));
    expect(plain(dedup(none))).not.toEqual(plain(dedup(all)));
  });
});
