import type { RawPosting } from "@jobflow/core";
import type { Repository } from "@jobflow/db";
import { ingestRaws } from "../src/ingest.js";
import type { Embedder } from "../src/embedder.js";

/**
 * A deterministic, entirely FICTIONAL job corpus for the streaming-equivalence tests and the
 * heap benchmark (scripts/bench/corpus-memory.ts): board postings from invented employers,
 * aggregator copies of some (so dedup has cross-source clusters), JDs of a few KB, stated pay
 * on a share of them. No real company, person or posting.
 */

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const SYLLABLES = ["quil", "fern", "bras", "wick", "tol", "land", "mar", "row", "ox", "bel", "pine", "crest", "ul", "mo", "sa", "ble", "ver", "dant", "lo", "rix"];
const TITLES = [
  "Senior Backend Engineer", "Backend Engineer", "Staff Platform Engineer", "Platform Engineer", "Data Engineer",
  "Senior Data Engineer", "Frontend Developer", "Senior Frontend Engineer", "Site Reliability Engineer", "Machine Learning Engineer",
  "Full Stack Engineer", "Engineering Manager", "Product Designer", "Account Executive", "Junior Software Engineer",
];
const PLACES = ["Remote - Worldwide", "Berlin, Germany", "Bengaluru, India", "London, United Kingdom", "Austin, TX", "Remote - US", "Hybrid - Pune, India", "Amsterdam, Netherlands"];
const SKILLS = ["Java", "Kotlin", "Go", "Python", "TypeScript", "React", "PostgreSQL", "Kafka", "Kubernetes", "AWS", "Terraform", "Spark", "Redis", "gRPC", "Rust"];
const FILLER = [
  "You will design, build and operate services that handle millions of requests a day.",
  "We value clear writing, careful code review and owning what you ship end to end.",
  "Our team is small, remote-friendly and works in two-week cycles with a weekly demo.",
  "You will pair with product and design to turn fuzzy problems into simple systems.",
  "We offer a learning budget, flexible hours and a home-office stipend.",
  "On-call is shared across the team, with a follow-the-sun rotation and paid time back.",
  "Experience with observability, incident response and capacity planning is a plus.",
];
const PAY: Record<string, (r: () => number) => string> = {
  "Austin, TX": (r) => `$${120 + Math.floor(r() * 40)},000 - $${170 + Math.floor(r() * 40)},000 per year`,
  "Remote - US": (r) => `$${110 + Math.floor(r() * 40)},000 - $${160 + Math.floor(r() * 40)},000`,
  "Bengaluru, India": (r) => `₹${25 + Math.floor(r() * 15)},00,000 - ₹${45 + Math.floor(r() * 15)},00,000 per annum`,
  "Berlin, Germany": (r) => `€${65 + Math.floor(r() * 15)},000 - €${85 + Math.floor(r() * 20)},000`,
};

function companyName(i: number): string {
  const a = SYLLABLES[i % SYLLABLES.length]!;
  const b = SYLLABLES[(i * 7 + 3) % SYLLABLES.length]!;
  return `${a[0]!.toUpperCase()}${a.slice(1)}${b} ${["Labs", "Systems", "Health", "Pay", "Robotics", "Data"][i % 6]}`;
}

function jd(r: () => number, title: string): string {
  const skills = SKILLS.filter(() => r() < 0.3);
  const lines = [`About the role: ${title}.`, `You'll work with ${skills.join(", ") || "Java"}.`, `${3 + Math.floor(r() * 5)}+ years of experience.`];
  // a few KB of text, like a real JD
  const target = 2000 + Math.floor(r() * 3000);
  while (lines.join("\n").length < target) lines.push(FILLER[Math.floor(r() * FILLER.length)]!);
  return lines.join("\n");
}

/** `n` raw postings grouped by source, ready for `ingestRaws`. */
export function syntheticRaws(n: number, seed = 1): Map<string, RawPosting[]> {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const out = new Map<string, RawPosting[]>();
  let total = 0;
  const push = (p: RawPosting) => {
    (out.get(p.source) ?? out.set(p.source, []).get(p.source)!).push(p);
    total++;
  };
  const companies = Math.max(8, Math.floor(n / 25));
  const fetchedAt = new Date("2026-12-01T00:00:00Z");
  for (let i = 0; total < n; i++) {
    const c = i % companies;
    const title = pick(TITLES);
    const place = pick(PLACES);
    const posted = new Date(fetchedAt.getTime() - Math.floor(r() * 60) * 86_400_000).toISOString();
    const text = jd(r, title);
    const salaryRaw = PAY[place] && r() < 0.5 ? PAY[place]!(r) : null;
    const name = companyName(c);
    const slug = name.toLowerCase().replace(/[^a-z]+/g, "");
    push({
      source: "greenhouse", tier: "tier1", atsType: "greenhouse", atsJobId: `gh-${i}`, companyName: name, companySlug: slug,
      title, jdText: text, jdHtml: null, locationRaw: place, applyUrl: `https://example.com/${slug}/${i}`, salaryRaw,
      postedAt: posted, fetchedAt, raw: {},
    });
    // a quarter of the roles resurface on an aggregator (sometimes re-titled): cross-source dupes
    if (total < n && r() < 0.25) {
      const src = pick(["himalayas", "remotive", "adzuna"] as const);
      push({
        source: src, tier: "tier2", atsType: "unknown", atsJobId: `${src}-${i}`, companyName: name, companySlug: null,
        title: r() < 0.5 ? title : `${title} (${pick(["Payments", "Platform", "Growth"])})`,
        jdText: r() < 0.7 ? text : jd(r, title), jdHtml: null, locationRaw: place, applyUrl: `https://example.org/${src}/${i}`,
        salaryRaw: null, postedAt: posted, fetchedAt, raw: {},
      });
    }
  }
  return out;
}

/** ingest a synthetic corpus of about `n` postings into `repo`. */
export async function seedSyntheticCorpus(repo: Repository, n: number, embedder: Embedder, seed = 1): Promise<number> {
  let total = 0;
  for (const [source, raws] of syntheticRaws(n, seed)) total += await ingestRaws(repo, source, raws, embedder);
  return total;
}
