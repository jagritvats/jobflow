import type { RawPosting } from "@jobflow/core";
import {
  cleanTitle,
  decodeEntities,
  htmlToText,
  httpText,
  mapPool,
  pickForDetail,
  type FetchTarget,
  type SourceAdapter,
} from "../types.js";

/**
 * Y Combinator public job board adapter (`https://www.ycombinator.com/jobs/...`).
 *
 * YC serves public role and location directories with an Inertia `data-page` JSON
 * payload containing structured startup job postings (salary range, equity range,
 * YC batch, one-liner, skills, experience band, visa, relative age).
 *
 * For newly seen postings (`!target.known?.has(id)`), we politely fetch up to
 * `DETAIL_LIMIT` job detail pages to enrich with the full job description and the
 * startup's website URL (which `harvestLinks` can also inspect for ATS links).
 */

const YC_BASE = "https://www.ycombinator.com";
const DETAIL_LIMIT = 20;
const DAY_MS = 86_400_000;

export interface YcJobPosting {
  id?: number | string;
  title?: string;
  url?: string | null;
  applyUrl?: string | null;
  location?: string | null;
  type?: string | null;
  role?: string | null;
  roleSpecificType?: string | null;
  prettyRole?: string | null;
  salaryRange?: string | null;
  equityRange?: string | null;
  minExperience?: string | null;
  visa?: string | null;
  skills?: string[];
  companyUrl?: string | null;
  companyName?: string;
  companyBatchName?: string | null;
  companyOneLiner?: string | null;
  createdAt?: string | null;
  lastActive?: string | null;
  description?: string | null;
  interview_process?: string | null;
}

export interface YcPagePayload {
  props?: {
    jobPostings?: YcJobPosting[];
    job?: YcJobPosting;
    company?: { website?: string | null; name?: string | null; batch_name?: string | null; one_liner?: string | null };
  };
}

/** Extract and parse the Inertia `data-page="..."` JSON attribute from a YC page. */
export function extractYcDataPage(html: string): YcPagePayload | null {
  const m = html.match(/data-page="([^"]+)"/);
  if (!m?.[1]) return null;
  try {
    return JSON.parse(decodeEntities(m[1])) as YcPagePayload;
  } catch {
    return null;
  }
}

/**
 * Convert YC's relative age strings ("3 days", "about 1 month", "2 months", "over 1 year",
 * "less than a minute", "about 5 hours") to an approximate ISO timestamp so honest
 * freshness distinguishes fresh listings from year-old evergreen postings.
 */
export function parseYcRelativeDate(raw: string | null | undefined, now = Date.now()): string | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (/today|just now|minute|hour/.test(s)) return new Date(now).toISOString();
  if (/yesterday/.test(s)) return new Date(now - DAY_MS).toISOString();
  const m = s.match(/(\d+)\s*(day|week|month|year)/);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = m[2];
  const days =
    unit === "day" ? n :
    unit === "week" ? n * 7 :
    unit === "month" ? n * 30 :
    n * 365;
  return new Date(now - days * DAY_MS).toISOString();
}

function buildYcSummary(p: YcJobPosting, opts: { fullDesc?: string | null; website?: string | null } = {}): string {
  const header: string[] = [];
  const batch = p.companyBatchName ? ` (YC ${p.companyBatchName})` : " (Y Combinator)";
  if (p.companyName) header.push(`${p.companyName}${batch} — ${p.title ?? ""}`);
  if (p.companyOneLiner) header.push(p.companyOneLiner);
  const meta: string[] = [];
  if (p.prettyRole || p.roleSpecificType) {
    meta.push(`Role: ${[p.prettyRole, p.roleSpecificType].filter(Boolean).join(" · ")}`);
  }
  if (p.type) meta.push(`Type: ${p.type}`);
  if (p.equityRange) meta.push(`Equity: ${p.equityRange}`);
  if (p.minExperience) meta.push(`Experience: ${p.minExperience}`);
  if (p.visa) meta.push(`Visa: ${p.visa}`);
  if (meta.length) header.push(meta.join(" | "));
  if (p.skills?.length) header.push(`Skills: ${p.skills.join(", ")}`);
  if (opts.website) header.push(`Website: ${opts.website}`);
  if (opts.fullDesc) {
    return `${header.join("\n")}\n\n${opts.fullDesc}`;
  }
  return header.join("\n");
}

function ycJobUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return trimmed.startsWith("/") ? `${YC_BASE}${trimmed}` : `${YC_BASE}/${trimmed}`;
}

/** Pure parser for YC `jobPostings` arrays. */
export function parseYcJobPostings(
  postings: readonly YcJobPosting[],
  opts: { now?: number; details?: ReadonlyMap<string, { description?: string | null; website?: string | null }> } = {},
): RawPosting[] {
  const now = opts.now ?? Date.now();
  const out: RawPosting[] = [];
  const seen = new Set<string>();
  for (const p of postings) {
    const id = p.id != null ? String(p.id).trim() : "";
    const companyName = p.companyName?.trim() ?? "";
    const title = cleanTitle(p.title ?? "");
    if (!id || !companyName || !title || seen.has(id)) continue;
    seen.add(id);

    const detail = opts.details?.get(id);
    const fullDesc = detail?.description ? htmlToText(detail.description) : (p.description ? htmlToText(p.description) : null);
    const salaryRaw = p.salaryRange?.trim() || null;

    out.push({
      source: "yc",
      tier: "tier2",
      atsType: "unknown",
      atsJobId: id,
      companyName,
      companySlug: p.companyUrl?.replace(/^\/companies\//, "").trim() || null,
      title,
      jdText: buildYcSummary(p, { fullDesc, website: detail?.website }),
      jdHtml: detail?.description ?? p.description ?? null,
      locationRaw: p.location?.trim() || null,
      applyUrl: ycJobUrl(p.url) ?? ycJobUrl(p.applyUrl),
      salaryRaw,
      postedAt: parseYcRelativeDate(p.createdAt, now),
      fetchedAt: new Date(),
      raw: p as unknown as Record<string, unknown>,
    });
  }
  return out;
}

export function ycDirectoryUrl(role?: string | null, location?: string | null): string {
  const r = (role ?? "").trim().toLowerCase().replace(/[^a-z0-9-]+/g, "");
  const l = (location ?? "").trim().toLowerCase().replace(/[^a-z0-9-]+/g, "");
  if (r && l) return `${YC_BASE}/jobs/role/${r}/${l}`;
  if (r) return `${YC_BASE}/jobs/role/${r}`;
  if (l) return `${YC_BASE}/jobs/location/${l}`;
  return `${YC_BASE}/jobs`;
}

export class YcJobsAdapter implements SourceAdapter {
  readonly source = "yc" as const;
  readonly tier = "tier2" as const;

  async fetch(target: FetchTarget): Promise<RawPosting[]> {
    const role = target.params?.role !== undefined
      ? String(target.params.role).trim()
      : "software-engineer";
    const location = String(target.params?.location ?? target.location ?? "").trim();
    const limit = Math.max(1, Math.min(100, target.limit ?? 50));
    const fetchDetails = target.params?.fetchDetails !== false;

    const url = ycDirectoryUrl(role || null, location || null);
    const html = await httpText(url, { timeoutMs: 20_000 });
    if (!html) return [];

    const page = extractYcDataPage(html);
    const list = (page?.props?.jobPostings ?? []).slice(0, limit);
    if (!list.length) return [];

    const details = new Map<string, { description?: string | null; website?: string | null }>();
    if (fetchDetails) {
      const fresh = list.filter((p) => p.id != null && p.url && !target.known?.has(String(p.id)));
      const toFetch = pickForDetail(fresh, (p) => p.title ?? "", Math.min(DETAIL_LIMIT, limit));
      await mapPool(toFetch, 4, async (p) => {
        const detailUrl = ycJobUrl(p.url);
        if (!detailUrl) return;
        const dHtml = await httpText(detailUrl, { timeoutMs: 12_000 });
        if (!dHtml) return;
        const dp = extractYcDataPage(dHtml);
        if (dp?.props?.job?.description || dp?.props?.company?.website) {
          details.set(String(p.id), {
            description: dp.props.job?.description ?? null,
            website: dp.props.company?.website ?? null,
          });
        }
      });
    }

    return parseYcJobPostings(list, { details });
  }
}
