import type { RawPosting } from "@jobflow/core";
import { cleanTitle, httpJsonPolite, httpText, type FetchTarget, type SourceAdapter } from "../types.js";
import { formatRangeRaw, periodLabel } from "../salary-raw.js";

/**
 * Generic Getro VC portfolio job board adapter (Accel, Khosla Ventures, General Catalyst,
 * Craft Ventures, Thrive Capital, Insight Partners, NFX, Menlo Ventures, Techstars, GGV…).
 *
 * Getro powers hundreds of VC portfolio job boards with one public search API:
 *   1. Resolve the numeric collection ID once from `https://<host>/jobs` `__NEXT_DATA__`
 *      (`props.pageProps.network.id`) — or accept `params.collectionId` directly.
 *   2. POST `https://api.getro.com/api/v2/collections/<id>/search/jobs` with optional
 *      `searchable_locations`, `job_functions`, and `work_mode` filters.
 *
 * Outbound `url` fields point directly to each portfolio startup's ATS / career page,
 * which `poll.ts` pipes into `harvestLinks()` to register their real ATS boards.
 */

const GETRO_API = "https://api.getro.com/api/v2/collections";
const MAX_LIMIT = 200;
const PAGE_SIZE = 100;

export interface GetroOrganization {
  id?: number | string;
  name?: string;
  slug?: string;
  stage?: string | null;
  head_count?: number | null;
  industry_tags?: string[];
  topics?: string[];
}

export interface GetroJob {
  id?: number | string;
  title?: string;
  slug?: string;
  url?: string | null;
  source?: string | null;
  work_mode?: string | null;
  seniority?: string | null;
  created_at?: number | string | null;
  locations?: string[];
  searchable_locations?: string[];
  skills?: string[];
  compensation_public?: boolean;
  compensation_amount_min_cents?: number | null;
  compensation_amount_max_cents?: number | null;
  compensation_currency?: string | null;
  compensation_period?: string | null;
  compensation_offers_equity?: boolean;
  organization?: GetroOrganization | null;
}

interface GetroSearchResponse {
  results?: {
    jobs?: GetroJob[];
    count?: number;
  };
}

interface GetroCollectionMeta {
  id: string;
  label: string;
}

const COLLECTION_CACHE = new Map<string, GetroCollectionMeta>();

/** Extract `{ id, label }` from a Getro board's `/jobs` SSR HTML (`__NEXT_DATA__`). */
export function extractGetroCollection(html: string, fallbackHost: string): GetroCollectionMeta | null {
  const m = html.match(/<script\s+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!m?.[1]) return null;
  try {
    const parsed = JSON.parse(m[1]) as {
      props?: { pageProps?: { network?: { id?: string | number; name?: string; label?: string; slug?: string } } };
    };
    const net = parsed.props?.pageProps?.network;
    const id = net?.id != null ? String(net.id).trim() : "";
    if (!id) return null;
    const label = (net?.name || net?.label || net?.slug || fallbackHost).trim();
    return { id, label };
  } catch {
    return null;
  }
}

/** Format Getro's cents-based compensation into canonical `salaryRaw`, skipping non-public or empty ranges. */
export function getroSalary(job: GetroJob): string | null {
  if (job.compensation_public === false) return null;
  const lo = typeof job.compensation_amount_min_cents === "number" && job.compensation_amount_min_cents > 0
    ? job.compensation_amount_min_cents / 100
    : null;
  const hi = typeof job.compensation_amount_max_cents === "number" && job.compensation_amount_max_cents > 0
    ? job.compensation_amount_max_cents / 100
    : null;
  if (lo == null && hi == null) return null;
  return formatRangeRaw(lo, hi, job.compensation_currency, periodLabel(job.compensation_period));
}

function getroPostedAt(raw: number | string | null | undefined): string | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    // Getro sends unix seconds (10 digits), guard against ms (13 digits)
    const ms = raw > 1e12 ? raw : raw * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof raw === "string" && raw.trim()) {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return getroPostedAt(n);
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

function getroLocation(job: GetroJob): string | null {
  const locs = (job.locations?.length ? job.locations : job.searchable_locations)?.filter(Boolean) ?? [];
  const base = locs.slice(0, 4).join(" / ");
  const mode = (job.work_mode ?? "").toLowerCase();
  const hasRemote = /\bremote\b/i.test(base);
  const hasHybrid = /\bhybrid\b/i.test(base);
  if (mode === "remote" && !hasRemote) return base ? `${base} (Remote)` : "Remote";
  if (mode === "hybrid" && !hasHybrid) return base ? `${base} (Hybrid)` : "Hybrid";
  return base || null;
}

function getroSummary(job: GetroJob, vcLabel: string): string {
  const parts: string[] = [];
  const org = job.organization;
  if (org?.name) parts.push(`${org.name} — ${job.title ?? ""}`);
  parts.push(`VC Portfolio: ${vcLabel} (Getro)`);
  if (org?.stage && org.stage !== "other") parts.push(`Stage: ${org.stage}`);
  if (job.seniority) parts.push(`Seniority: ${job.seniority.replace(/_/g, " ")}`);
  if (job.work_mode) parts.push(`Work mode: ${job.work_mode.replace(/_/g, " ")}`);
  if (job.locations?.length) parts.push(`Locations: ${job.locations.join(", ")}`);
  if (job.skills?.length) parts.push(`Skills: ${job.skills.join(", ")}`);
  if (org?.industry_tags?.length) parts.push(`Domains: ${org.industry_tags.slice(0, 12).join(", ")}`);
  if (job.compensation_offers_equity) parts.push("Compensation includes equity.");
  return parts.join("\n");
}

/** Pure parser for Getro API v2 job arrays. */
export function parseGetroJobs(jobs: readonly GetroJob[], host: string, vcLabel?: string): RawPosting[] {
  const cleanHost = host.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").trim();
  const label = vcLabel || cleanHost;
  const out: RawPosting[] = [];
  const seen = new Set<string>();
  for (const job of jobs) {
    const id = job.id != null ? String(job.id).trim() : "";
    const companyName = job.organization?.name?.trim() ?? "";
    const title = cleanTitle(job.title ?? "");
    if (!id || !companyName || !title || seen.has(id)) continue;
    seen.add(id);

    const directUrl = job.url && /^https?:\/\//i.test(job.url.trim()) ? job.url.trim() : null;
    const fallbackUrl = cleanHost && job.organization?.slug
      ? `https://${cleanHost}/companies/${job.organization.slug}/jobs/${job.slug || id}`
      : cleanHost
        ? `https://${cleanHost}/jobs`
        : null;

    out.push({
      source: "getro",
      tier: "tier2",
      atsType: "unknown",
      atsJobId: id,
      companyName,
      companySlug: job.organization?.slug?.trim() || null,
      title,
      jdText: getroSummary(job, label),
      jdHtml: null,
      locationRaw: getroLocation(job),
      applyUrl: directUrl ?? fallbackUrl,
      salaryRaw: getroSalary(job),
      postedAt: getroPostedAt(job.created_at),
      fetchedAt: new Date(),
      raw: job as unknown as Record<string, unknown>,
    });
  }
  return out;
}

function splitCsv(v: unknown): string[] {
  if (typeof v !== "string") return [];
  return v.split(",").map((s) => s.trim()).filter(Boolean);
}

async function resolveCollection(host: string, explicitId?: string, explicitLabel?: string): Promise<GetroCollectionMeta | null> {
  if (explicitId) return { id: explicitId, label: explicitLabel || host };
  const cached = COLLECTION_CACHE.get(host);
  if (cached) return cached;
  const html = await httpText(`https://${host}/jobs`, { timeoutMs: 15_000 });
  if (!html) return null;
  const meta = extractGetroCollection(html, host);
  if (meta) {
    const resolved = { id: meta.id, label: explicitLabel || meta.label };
    COLLECTION_CACHE.set(host, resolved);
    return resolved;
  }
  return null;
}

export class GetroAdapter implements SourceAdapter {
  readonly source = "getro" as const;
  readonly tier = "tier2" as const;

  async fetch(target: FetchTarget): Promise<RawPosting[]> {
    const rawHost = String(target.params?.host ?? target.slug ?? "").trim();
    const host = rawHost.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
    const explicitId = target.params?.collectionId != null ? String(target.params.collectionId).trim() : "";
    const explicitLabel = target.params?.label ? String(target.params.label).trim() : "";
    if (!host && !explicitId) return [];

    const meta = await resolveCollection(host, explicitId || undefined, explicitLabel || undefined);
    if (!meta) return [];

    const limit = Math.max(1, Math.min(MAX_LIMIT, target.limit ?? 80));
    const locations = splitCsv(target.params?.location ?? target.location);
    const allFunctions = target.params?.allFunctions === true;
    const jobFunctions = allFunctions
      ? []
      : splitCsv(target.params?.jobFunctions ?? "Software Engineering");
    const workModes = splitCsv(target.params?.workMode);

    const filters: Record<string, unknown> = {};
    if (locations.length) filters.searchable_locations = locations;
    if (jobFunctions.length) filters.job_functions = jobFunctions;
    if (workModes.length) filters.work_mode = workModes;

    const collected: GetroJob[] = [];
    const maxPages = Math.ceil(limit / PAGE_SIZE);
    for (let page = 0; page < maxPages && collected.length < limit; page++) {
      const hitsPerPage = Math.min(PAGE_SIZE, limit - collected.length);
      const body: Record<string, unknown> = {
        hitsPerPage,
        page,
        filters: { ...filters, page },
        ...(target.query?.trim() ? { query: target.query.trim() } : {}),
      };
      const data = await httpJsonPolite<GetroSearchResponse>(
        `${GETRO_API}/${encodeURIComponent(meta.id)}/search/jobs`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          timeoutMs: 20_000,
        },
        { retries: 2, baseDelayMs: 2000 },
      );
      const jobs = data?.results?.jobs ?? [];
      if (!jobs.length) break;
      collected.push(...jobs);
      if (jobs.length < hitsPerPage) break;
    }

    return parseGetroJobs(collected, host || meta.label, meta.label).slice(0, limit);
  }
}

export function clearGetroCache(): void {
  COLLECTION_CACHE.clear();
}
