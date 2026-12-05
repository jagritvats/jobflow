import type { RawPosting } from "@jobflow/core";
import { cleanTitle, type FetchTarget, type SourceAdapter } from "../types.js";
import { formatRangeRaw, periodLabel } from "../salary-raw.js";

/**
 * Generic Consider VC portfolio job board adapter (Peak XV, Sequoia Capital, Lightspeed,
 * Bessemer Venture Partners, First Round, Kleiner Perkins, Felicis, USV, Battery,
 * Bain Capital Ventures…).
 *
 * Consider hosts custom-domain VC job boards (`careers.peakxv.com`, `jobs.sequoiacap.com`…)
 * backed by one public JSON endpoint:
 *   1. GET `https://<host>/jobs` once to obtain the session cookie, CSRF token, and
 *      `window.serverInitialData.fixedBoard` board ID (cached per host for 10 min).
 *   2. POST `https://<host>/api-boards/search-jobs` with cursor pagination (`meta.sequence`).
 *
 * Outbound `applyUrl` values point directly to each startup's ATS (Greenhouse, Ashby,
 * Lever, Kula, Workday…), which `poll.ts` pipes into `harvestLinks()`.
 */

const UA = "JobFlow/0.1 (+personal job-search; contact via app)";
const MAX_LIMIT = 200;
const PAGE_SIZE = 50;
const SESSION_TTL_MS = 10 * 60_000;

export interface ConsiderTag {
  id?: string;
  label?: string;
  value?: string;
}

export interface ConsiderSalary {
  minValue?: number | null;
  maxValue?: number | null;
  isOriginal?: boolean;
  currency?: ConsiderTag | string | null;
  period?: ConsiderTag | string | null;
}

export interface ConsiderJob {
  jobId?: string | number;
  title?: string;
  applyUrl?: string | null;
  url?: string | null;
  companyName?: string;
  companySlug?: string;
  companyDomain?: string | null;
  companyStaffCount?: number | null;
  departments?: string[];
  locations?: string[];
  normalizedLocations?: ConsiderTag[];
  remote?: boolean;
  hybrid?: boolean;
  salary?: ConsiderSalary | null;
  timeStamp?: string | null;
  skills?: ConsiderTag[];
  requiredSkills?: ConsiderTag[];
  preferredSkills?: ConsiderTag[];
  jobFunctions?: ConsiderTag[];
  jobTypes?: ConsiderTag[];
  jobSeniorities?: ConsiderTag[];
  stages?: ConsiderTag[];
  markets?: ConsiderTag[];
  applicationWindow?: { status?: string } | null;
}

interface ConsiderSearchResponse {
  jobs?: ConsiderJob[];
  total?: number;
  meta?: { size?: number; sequence?: string };
}

export interface ConsiderBootstrap {
  boardId: string;
  csrfToken: string;
  label: string;
}

interface ConsiderSession extends ConsiderBootstrap {
  cookie: string;
  fetchedAt: number;
}

const SESSION_CACHE = new Map<string, ConsiderSession>();

/** Extract `{ boardId, csrfToken, label }` from a Consider board's `/jobs` HTML. */
export function parseConsiderBootstrap(html: string, fallbackHost: string): ConsiderBootstrap | null {
  const boardId = html.match(/"fixedBoard"\s*:\s*"([^"]+)"/)?.[1]?.trim() ?? "";
  const csrfToken =
    html.match(/csrfToken["']?\s*[:=]\s*["']([^"']+)["']/i)?.[1]?.trim() ??
    html.match(/name="csrf-token"\s+content="([^"]+)"/i)?.[1]?.trim() ??
    "";
  if (!boardId || !csrfToken) return null;
  const label =
    html.match(/"shortDisplayName"\s*:\s*"([^"]+)"/)?.[1]?.trim() ??
    html.match(/"displayName"\s*:\s*"([^"]+)"/)?.[1]?.trim() ??
    fallbackHost;
  return { boardId, csrfToken, label };
}

function tagLabel(t: ConsiderTag | string | null | undefined): string {
  if (!t) return "";
  if (typeof t === "string") return t.trim();
  return (t.label || t.value || t.id || "").trim();
}

function tagLabels(list: readonly (ConsiderTag | string)[] | undefined): string[] {
  if (!list?.length) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const s = tagLabel(item);
    if (s && !seen.has(s.toLowerCase())) {
      seen.add(s.toLowerCase());
      out.push(s);
    }
  }
  return out;
}

/**
 * Format Consider's structured `salary` object into canonical `salaryRaw`.
 * Skips Consider-estimated salaries (`isOriginal === false`) so only employer-stated pay
 * enters the stated-salary path.
 */
export function considerSalary(sal: ConsiderSalary | null | undefined): string | null {
  if (!sal || sal.isOriginal === false) return null;
  const lo = typeof sal.minValue === "number" && sal.minValue > 0 ? sal.minValue : null;
  const hi = typeof sal.maxValue === "number" && sal.maxValue > 0 ? sal.maxValue : null;
  if (lo == null && hi == null) return null;
  const cur = typeof sal.currency === "string" ? sal.currency : (sal.currency?.value ?? sal.currency?.label);
  const per = periodLabel(typeof sal.period === "string" ? sal.period : (sal.period?.value ?? sal.period?.label));
  return formatRangeRaw(lo, hi, cur, per);
}

function considerLocation(job: ConsiderJob): string | null {
  const raw = job.locations?.filter(Boolean) ?? [];
  const locs = raw.length ? raw : tagLabels(job.normalizedLocations);
  const base = locs
    .slice(0, 4)
    .map((s) => s.replace(/,\s*$/, "").trim())
    .filter(Boolean)
    .join(" / ");
  const hasRemote = /\bremote\b/i.test(base);
  const hasHybrid = /\bhybrid\b/i.test(base);
  if (job.remote && !hasRemote) return base ? `${base} / Remote` : "Remote";
  if (job.hybrid && !hasHybrid) return base ? `${base} / Hybrid` : "Hybrid";
  return base || null;
}

function considerSummary(job: ConsiderJob, vcLabel: string): string {
  const parts: string[] = [];
  if (job.companyName) parts.push(`${job.companyName} — ${job.title ?? ""}`);
  parts.push(`VC Portfolio: ${vcLabel} (Consider)`);
  const stages = tagLabels(job.stages);
  if (stages.length) parts.push(`Stage: ${stages.join(" · ")}`);
  if (typeof job.companyStaffCount === "number" && job.companyStaffCount > 0) {
    parts.push(`Company size: ~${job.companyStaffCount} employees`);
  }
  const markets = tagLabels(job.markets);
  if (markets.length) parts.push(`Markets: ${markets.slice(0, 8).join(", ")}`);
  const funcs = tagLabels(job.jobFunctions);
  const types = tagLabels(job.jobTypes);
  if (funcs.length || types.length) parts.push(`Role: ${[...funcs, ...types].join(" · ")}`);
  if (job.departments?.length) parts.push(`Department: ${job.departments.join(", ")}`);
  const seniorities = tagLabels(job.jobSeniorities);
  if (seniorities.length) parts.push(`Seniority: ${seniorities.join(", ")}`);
  const req = tagLabels(job.requiredSkills);
  const all = tagLabels(job.skills);
  const skills = req.length ? req : all;
  if (skills.length) parts.push(`Skills: ${skills.slice(0, 15).join(", ")}`);
  const pref = tagLabels(job.preferredSkills).filter((s) => !skills.includes(s));
  if (pref.length) parts.push(`Preferred: ${pref.slice(0, 10).join(", ")}`);
  if (job.companyDomain) parts.push(`Website: https://${job.companyDomain.replace(/^https?:\/\//i, "")}`);
  return parts.join("\n");
}

function considerApplyUrl(job: ConsiderJob, host: string): string | null {
  const direct = job.applyUrl?.trim();
  if (direct && /^https?:\/\//i.test(direct)) return direct;
  const url = job.url?.trim();
  if (url && /^https?:\/\//i.test(url)) return url;
  if (url && url.startsWith("/") && host) return `https://${host}${url}`;
  return host ? `https://${host}/jobs` : null;
}

/** Pure parser for Consider `/api-boards/search-jobs` job arrays. */
export function parseConsiderJobs(jobs: readonly ConsiderJob[], host: string, vcLabel?: string): RawPosting[] {
  const cleanHost = host.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").trim();
  const label = vcLabel || cleanHost;
  const out: RawPosting[] = [];
  const seen = new Set<string>();
  for (const job of jobs) {
    if (job.applicationWindow?.status && job.applicationWindow.status.toLowerCase() === "closed") continue;
    const rawId = job.jobId != null ? String(job.jobId).trim() : "";
    const companyName = job.companyName?.trim() ?? "";
    const title = cleanTitle(job.title ?? "");
    if (!rawId || !companyName || !title) continue;
    const coKey = (job.companySlug || companyName).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const atsJobId = `${coKey}:${rawId}`;
    if (seen.has(atsJobId)) continue;
    seen.add(atsJobId);

    const ts = job.timeStamp ? new Date(job.timeStamp) : null;
    const postedAt = ts && !Number.isNaN(ts.getTime()) ? ts.toISOString() : null;

    out.push({
      source: "consider",
      tier: "tier2",
      atsType: "unknown",
      atsJobId,
      companyName,
      companySlug: job.companySlug?.trim() || null,
      title,
      jdText: considerSummary(job, label),
      jdHtml: null,
      locationRaw: considerLocation(job),
      applyUrl: considerApplyUrl(job, cleanHost),
      salaryRaw: considerSalary(job.salary),
      postedAt,
      fetchedAt: new Date(),
      raw: job as unknown as Record<string, unknown>,
    });
  }
  return out;
}

async function openConsiderSession(host: string, force = false): Promise<ConsiderSession | null> {
  const cached = !force ? SESSION_CACHE.get(host) : undefined;
  if (cached && Date.now() - cached.fetchedAt < SESSION_TTL_MS) return cached;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(`https://${host}/jobs`, {
      signal: ctrl.signal,
      headers: { "User-Agent": UA, Accept: "text/html,*/*" },
    });
    if (!res.ok) return null;
    const setCookies = typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : (res.headers.get("set-cookie") ? [res.headers.get("set-cookie")!] : []);
    const cookie = setCookies.map((c) => c.split(";")[0]?.trim()).filter(Boolean).join("; ");
    const html = await res.text();
    const boot = parseConsiderBootstrap(html, host);
    if (!boot) return null;
    const session: ConsiderSession = { ...boot, cookie, fetchedAt: Date.now() };
    SESSION_CACHE.set(host, session);
    return session;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function postSearch(
  host: string,
  session: ConsiderSession,
  payload: Record<string, unknown>,
): Promise<{ status: number; data: ConsiderSearchResponse | null }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const res = await fetch(`https://${host}/api-boards/search-jobs`, {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        "User-Agent": UA,
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(session.cookie ? { Cookie: session.cookie } : {}),
        "x-csrf-token": session.csrfToken,
        Origin: `https://${host}`,
        Referer: `https://${host}/jobs`,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return { status: res.status, data: null };
    return { status: res.status, data: (await res.json()) as ConsiderSearchResponse };
  } catch {
    return { status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

function splitCsv(v: unknown): string[] {
  if (typeof v !== "string") return [];
  return v.split(",").map((s) => s.trim()).filter(Boolean);
}

export class ConsiderAdapter implements SourceAdapter {
  readonly source = "consider" as const;
  readonly tier = "tier2" as const;

  async fetch(target: FetchTarget): Promise<RawPosting[]> {
    const rawHost = String(target.params?.host ?? target.slug ?? "").trim();
    const host = rawHost.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
    if (!host) return [];

    let session = await openConsiderSession(host);
    if (!session) return [];

    const limit = Math.max(1, Math.min(MAX_LIMIT, target.limit ?? 80));
    const locations = splitCsv(target.params?.location ?? target.location);
    const allFunctions = target.params?.allFunctions === true;
    const jobFunctions = allFunctions
      ? []
      : splitCsv(target.params?.jobFunctions ?? "Engineering");
    const remoteOnly = target.params?.remote === true;
    const label = target.params?.label ? String(target.params.label).trim() : session.label;

    const query: Record<string, unknown> = { promoteFeatured: true };
    if (jobFunctions.length) query.jobFunctions = jobFunctions;
    if (locations.length) query.locations = locations;
    if (remoteOnly) query.remote = true;

    const collected: ConsiderJob[] = [];
    let sequence: string | undefined;
    const maxPages = Math.ceil(limit / PAGE_SIZE);

    for (let page = 0; page < maxPages && collected.length < limit; page++) {
      const size = Math.min(PAGE_SIZE, limit - collected.length);
      const payload = {
        meta: { size, ...(sequence ? { sequence } : {}) },
        board: { id: session.boardId, isParent: true },
        query,
      };
      let res = await postSearch(host, session, payload);
      // Session/CSRF expired: refresh once and retry
      if (res.status === 412 || res.status === 401 || res.status === 403) {
        const refreshed = await openConsiderSession(host, true);
        if (!refreshed) break;
        session = refreshed;
        res = await postSearch(host, session, {
          ...payload,
          board: { id: session.boardId, isParent: true },
        });
      }
      const jobs = res.data?.jobs ?? [];
      if (!jobs.length) break;
      collected.push(...jobs);
      const nextSeq = res.data?.meta?.sequence;
      if (!nextSeq || nextSeq === sequence || jobs.length < size) break;
      sequence = nextSeq;
    }

    return parseConsiderJobs(collected, host, label).slice(0, limit);
  }
}

export function clearConsiderCache(): void {
  SESSION_CACHE.clear();
}
