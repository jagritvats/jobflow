import type { RawPosting } from "@jobflow/core";
import { formatRangeRaw, parseNum, periodLabel } from "../salary-raw.js";
import { DETAIL_CAP, pickForDetail, htmlToText, httpJson, mapPool, type FetchTarget, type SourceAdapter } from "../types.js";

/**
 * Rippling ATS (Tier 2: public board API, no auth) — Rippling itself plus companies
 * hiring in India on it (Copado, RSA, Pythian, Forbes Advisor, CBTS India…).
 * slug = the board name in ats.rippling.com/{slug}/jobs. Verified live 2026-09:
 *   GET https://api.rippling.com/platform/api/ats/v2/board/{slug}/jobs?country=IN&page=0&pageSize=1000
 *   GET https://api.rippling.com/platform/api/ats/v1/board/{slug}/jobs/{uuid}   (JD + createdOn)
 * The list has no date; `createdOn` from the detail looks like true creation.
 */

export interface RpPayRangeDetail {
  rangeStart?: number | string | null;
  rangeEnd?: number | string | null;
  min?: number | string | null;
  max?: number | string | null;
  minValue?: number | string | null;
  maxValue?: number | string | null;
  minAmount?: number | string | null;
  maxAmount?: number | string | null;
  currency?: string | null;
  currencyCode?: string | null;
  frequency?: string | null;
  interval?: string | null;
  period?: string | null;
}

interface RpItem {
  id: string;
  name: string;
  url?: string;
  locations?: Array<{ name?: string; countryCode?: string; workplaceType?: string }>;
  payRange?: string | RpPayRangeDetail | null;
  payRangeDetails?: RpPayRangeDetail | RpPayRangeDetail[] | null;
}
interface RpList {
  items?: RpItem[];
  totalPages?: number;
}
interface RpDetail {
  createdOn?: string;
  companyName?: string;
  description?: { company?: string; role?: string };
  payRange?: string | RpPayRangeDetail | null;
  payRangeDetails?: RpPayRangeDetail | RpPayRangeDetail[] | null;
}

export class RipplingAdapter implements SourceAdapter {
  readonly source = "rippling" as const;
  readonly tier = "tier2" as const;

  async fetch(target: FetchTarget): Promise<RawPosting[]> {
    const slug = target.slug;
    if (!slug) return [];
    const base = `https://api.rippling.com/platform/api/ats`;
    const items: RpItem[] = [];
    for (let page = 0; page < 10; page++) {
      const qs = new URLSearchParams({ page: String(page), pageSize: "1000" });
      if (target.location) qs.set("country", target.location.toUpperCase());
      const res = await httpJson<RpList>(`${base}/v2/board/${encodeURIComponent(slug)}/jobs?${qs}`);
      if (!res) return []; // all-or-nothing (markStale)
      items.push(...(res.items ?? []));
      if (page + 1 >= (res.totalPages ?? 1)) break;
    }

    const needDetail = pickForDetail(items.filter((i) => !target.known?.has(i.id)), (i) => i.name, target.limit ?? DETAIL_CAP);
    const details = new Map<string, RpDetail | null>();
    await mapPool(needDetail, 3, async (i) =>
      details.set(i.id, await httpJson<RpDetail>(`${base}/v1/board/${encodeURIComponent(slug)}/jobs/${i.id}`)),
    );

    return items.map((i) => {
      const d = details.get(i.id);
      const locs = (i.locations ?? []).map((l) => l.name).filter(Boolean);
      const types = (i.locations ?? []).map((l) => l.workplaceType ?? "");
      const mode = types.some((t) => /remote/i.test(t)) ? "Remote - " : types.some((t) => /hybrid/i.test(t)) ? "Hybrid - " : "";
      return {
        source: "rippling",
        tier: "tier2",
        atsType: "rippling",
        atsJobId: i.id,
        companyName: d?.companyName ?? slug,
        companySlug: slug,
        title: i.name.trim(),
        jdText: [htmlToText(d?.description?.role), htmlToText(d?.description?.company)].filter(Boolean).join("\n\n"),
        jdHtml: d?.description?.role ?? null,
        locationRaw: `${mode}${locs.join("; ")}` || null,
        applyUrl: i.url ?? `https://ats.rippling.com/${slug}/jobs/${i.id}`,
        salaryRaw: ripplingSalary(d, i),
        postedAt: d?.createdOn ?? null,
        fetchedAt: new Date(),
        raw: { id: i.id } as Record<string, unknown>,
      } satisfies RawPosting;
    });
  }
}

function formatRpRange(r: RpPayRangeDetail | null | undefined): string | null {
  if (!r || typeof r !== "object") return null;
  const lo = parseNum(r.rangeStart ?? r.min ?? r.minValue ?? r.minAmount);
  const hi = parseNum(r.rangeEnd ?? r.max ?? r.maxValue ?? r.maxAmount);
  const cur = r.currency ?? r.currencyCode ?? null;
  const per = periodLabel(r.frequency ?? r.interval ?? r.period);
  return formatRangeRaw(lo, hi, cur, per);
}

/** Extract structured `payRangeDetails` / `payRange` from Rippling detail (or list) payload. */
export function ripplingSalary(
  detail?: { payRange?: string | RpPayRangeDetail | null; payRangeDetails?: RpPayRangeDetail | RpPayRangeDetail[] | null } | null,
  item?: { payRange?: string | RpPayRangeDetail | null; payRangeDetails?: RpPayRangeDetail | RpPayRangeDetail[] | null } | null,
): string | null {
  for (const src of [detail, item]) {
    if (!src) continue;
    const det = src.payRangeDetails;
    if (Array.isArray(det)) {
      for (const entry of det) {
        const f = formatRpRange(entry);
        if (f) return f;
      }
    } else if (det) {
      const f = formatRpRange(det);
      if (f) return f;
    }
    const pr = src.payRange;
    if (typeof pr === "string") {
      const s = pr.trim();
      if (s && /\d/.test(s)) return s;
    } else if (pr) {
      const f = formatRpRange(pr);
      if (f) return f;
    }
  }
  return null;
}
