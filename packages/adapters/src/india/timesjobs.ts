import type { RawPosting, SearchQuery } from "@jobflow/core";
import { formatRangeRaw, parseNum } from "../salary-raw.js";
import { htmlToText, httpJson, mapPool, httpStatus, liveFromStatus, type FetchTarget, type SourceAdapter, type LivenessTarget, type SearchCaps, type SearchTargetContext } from "../types.js";
import { inIndia, queryCity, queryTerms } from "../search.js";

/**
 * TimesJobs (Tier 2: the JSON its own search page calls, no auth). Its value is the
 * detail call's `externalJobsLink`, which points STRAIGHT at the company's own posting
 * (Greenhouse/Lever/SmartRecruiters/Keka/careers pages) — so a TimesJobs hit doubles as
 * discovery: the apply link resolves the employer's board. Verified live 2026-09:
 *   POST https://tjapi.timesjobs.com/search/api/v1/search/jobs/list   (JSON body below)
 *   GET  https://tjapi.timesjobs.com/job-api/api/jobs/public/{jobId}   (JD + external link)
 * `experience` filters server-side to ranges containing that many years; multi-word
 * keywords are OR-matched, so feeds use single words. `postDate` is when TimesJobs
 * picked the job up (lags the ATS date by 1–13 days). ~39% of results are IT services.
 */

const LOCATIONS =
  "Bengaluru,Hyderabad/Secunderabad,Pune,Gurugram,Noida/Greater Noida,Mumbai,Chennai,Remote,India,Delhi,Navi Mumbai";

interface TjListJob {
  jobId: string;
  title: string;
  company?: string;
  location?: string;
  experienceFrom?: number;
  experienceTo?: number;
  postDate?: string;
  skills?: string;
  description?: string;
  jobDetailUrl?: string;
  salary?: string | null;
  lowSalary?: number | string | null;
  highSalary?: number | string | null;
  ctc?: string | null;
  currency?: string | null;
}
interface TjList {
  jobs?: TjListJob[];
  totalPages?: number;
}
interface TjDetail {
  description?: string;
  minExperience?: number;
  maxExperience?: number;
  postedAt?: string;
  externalJobsLink?: string | null;
  locationNames?: string[];
  companyName?: string;
  salary?: string | null;
  lowSalary?: number | string | null;
  highSalary?: number | string | null;
  ctc?: string | null;
  currency?: string | null;
}

export class TimesJobsAdapter implements SourceAdapter {
  readonly source = "timesjobs" as const;
  readonly tier = "tier2" as const;
  readonly searchCaps: SearchCaps = {
    keywords: true, location: true, country: false, remote: false, postedWithin: false, salaryMin: false, seniority: false, cost: "free",
  };

  /**
   * India only. Multi-word keywords are OR-matched server-side, so each term is searched as
   * given (the matcher ranks); a named Indian city narrows `locations`.
   */
  toTargets(q: SearchQuery, ctx: SearchTargetContext): FetchTarget[] {
    if (!inIndia(q, ctx)) return [];
    const city = queryCity(q, "IN");
    return queryTerms(q).map((term) => ({
      query: term,
      limit: 60,
      params: { experience: Math.max(0, Math.round(ctx.yoe)), ...(city ? { locations: city } : {}) },
    }));
  }

  /**
   * The public job JSON keeps serving long-closed jobs (a 2025 id still returns 200), so
   * the listing's own `expiresAt` decides; a 404 is gone too (verified 2026-09).
   */
  async isLive(job: LivenessTarget): Promise<boolean | null> {
    const r = await httpStatus(`https://tjapi.timesjobs.com/job-api/api/jobs/public/${encodeURIComponent(job.jobId)}`);
    if (r?.status !== 200) return liveFromStatus(r);
    try {
      const expires = (JSON.parse(r.body) as { expiresAt?: string }).expiresAt;
      const t = expires ? Date.parse(`${expires}T23:59:59+05:30`) : NaN; // a date, IST end of day
      return Number.isFinite(t) ? t >= Date.now() : true;
    } catch {
      return null;
    }
  }

  async fetch(target: FetchTarget): Promise<RawPosting[]> {
    const limit = target.limit ?? 60;
    const jobs: TjListJob[] = [];
    for (let page = 1; jobs.length < limit && page <= 5; page++) {
      const body = {
        keyword: target.query ?? "backend",
        location: String(target.params?.locations ?? LOCATIONS),
        experience: String(target.params?.experience ?? ""),
        functionAreaId: "",
        company: "",
        jobFunction: String(target.params?.jobFunction ?? "IT Software : Software Products & Services"),
        industry: "",
        size: "100",
        page: String(page),
      };
      const res = await httpJson<TjList>("https://tjapi.timesjobs.com/search/api/v1/search/jobs/list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        timeoutMs: 30_000,
      });
      const batch = res?.jobs ?? [];
      jobs.push(...batch);
      if (batch.length < 100 || page >= (res?.totalPages ?? 1)) break;
    }
    const top = jobs.slice(0, limit);

    const details = new Map<string, TjDetail | null>();
    await mapPool(top, 3, async (j) =>
      details.set(j.jobId, await httpJson<TjDetail>(`https://tjapi.timesjobs.com/job-api/api/jobs/public/${j.jobId}`)),
    );

    return top.map((j) => {
      const d = details.get(j.jobId);
      const lo = d?.minExperience ?? j.experienceFrom;
      const hi = d?.maxExperience ?? j.experienceTo;
      const exp = lo != null && lo >= 0 ? `Experience: ${lo}${hi != null && hi > lo ? `-${hi}` : "+"} years\n` : "";
      const skills = j.skills ? `\nSkills: ${j.skills}` : "";
      const places = d?.locationNames?.length ? d.locationNames.join("; ") : j.location ?? "";
      return {
        source: "timesjobs",
        tier: "tier2",
        atsType: "unknown",
        atsJobId: j.jobId,
        companyName: (d?.companyName ?? j.company ?? "Unknown").trim(),
        companySlug: null,
        title: j.title.trim(),
        jdText: `${exp}${htmlToText(d?.description) || j.description || ""}${skills}`,
        jdHtml: d?.description ?? null,
        locationRaw: places ? `${places}${/india/i.test(places) ? "" : ", India"}` : "India",
        // the employer's own posting when TimesJobs has it — trust + board discovery
        applyUrl: d?.externalJobsLink || j.jobDetailUrl || null,
        salaryRaw: timesJobsSalary(d, j),
        postedAt: j.postDate ?? d?.postedAt ?? null,
        experienceHint: lo != null && lo >= 0 ? { min: lo, max: hi != null && hi >= lo ? hi : null } : undefined,
        fetchedAt: new Date(),
        raw: { jobId: j.jobId } as Record<string, unknown>,
      } satisfies RawPosting;
    });
  }
}

const TJ_PLACEHOLDER = /^(?:as per industry(?:\s+standards)?|not disclosed|best in industry|competitive|negotiable|confidential|n\/a|na|tbd|open|unspecified|0(?:\s*-\s*0)?)$/i;

type TjSalaryFields = {
  salary?: string | null;
  lowSalary?: number | string | null;
  highSalary?: number | string | null;
  ctc?: string | null;
  currency?: string | null;
};

/** Extract TimesJobs salary / CTC / lowSalary-highSalary, skipping boilerplate like "As per Industry Standards". */
export function timesJobsSalary(detail?: TjSalaryFields | null, list?: TjSalaryFields | null): string | null {
  for (const s of [detail?.salary, list?.salary, detail?.ctc, list?.ctc]) {
    const trimmed = typeof s === "string" ? s.trim() : "";
    if (trimmed && !TJ_PLACEHOLDER.test(trimmed) && /\d/.test(trimmed)) return trimmed;
  }
  const lo = parseNum(detail?.lowSalary ?? list?.lowSalary);
  const hi = parseNum(detail?.highSalary ?? list?.highSalary);
  const cur = (detail?.currency ?? list?.currency)?.trim() || "INR";
  return formatRangeRaw(lo, hi, cur);
}
