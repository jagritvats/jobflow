import { jdHtmlToText } from "../normalize/jd.js";
import { classifyRound, parseInterviewProcess } from "./parse.js";
import type { InterviewProcess, InterviewSourceKind } from "./schema.js";
import { sourceKindForUrl } from "./submission.js";

/**
 * A company's own "how we hire" page (plan §4, M3: basis `first_party`). Pure: the service
 * fetches the page and stores the result; this reads it.
 *
 * Tier boundary (invariant #1): AmbitionBox, Glassdoor, LinkedIn and Naukri are Tier-3 sites —
 * the server never fetches them, so a "hiring page" on one of those hosts is refused before any
 * request goes out. Candidate write-up sites (LeetCode, GeeksforGeeks, Reddit, Blind) aren't
 * the company's page either: those are someone's report, read through the notes path.
 */

/** hosts the server must never fetch (invariant #1); the local agent / the extension only */
const TIER3_HOST_RE = /(^|\.)(ambitionbox\.com|glassdoor\.[a-z.]+|linkedin\.com|lnkd\.in|naukri\.com)$/i;

/** the lower-cased host of an http(s) URL, without `www.`; "" when it isn't one */
export function urlHost(url: string): string {
  try {
    const u = new URL(url.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return u.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  } catch {
    return "";
  }
}

/** true for an AmbitionBox / Glassdoor / LinkedIn / Naukri URL — never fetched server-side. */
export function isTier3Url(url: string): boolean {
  const host = urlHost(url);
  return !!host && TIER3_HOST_RE.test(host);
}

/** candidate write-up sites: someone's report, not the company's own page */
const REPORT_KINDS = new Set<InterviewSourceKind>(["ambitionbox", "glassdoor", "leetcode", "gfg", "reddit", "blind"]);

/**
 * Why this URL can't be read as a company hiring page, or null when it can. Syntax only — the
 * service's fetch adds the network checks (private addresses, size, redirects).
 */
export function hiringPageRefusal(url: string): string | null {
  const host = urlHost(url);
  if (!host) return "Give the page as a full http(s) link.";
  if (isTier3Url(url)) {
    return `${host} is a Tier-3 site: JobFlow never fetches it from the server. Open the page in your browser and use the extension's "Capture this interview", or paste it with \`interview note --reported\`.`;
  }
  const kind = sourceKindForUrl(url);
  if (REPORT_KINDS.has(kind)) {
    return `${host} hosts candidates' write-ups, not the company's own hiring page. Add it as someone else's experience (\`interview note --reported --url …\`) instead.`;
  }
  return null;
}

/**
 * Whether the page sits on the company's own site: its host names the company ("acme.com",
 * "careers.acme.io"), or shares the registrable domain of the company's careers URL. Only such
 * pages are stored as shared public data; any other host is the user's word and stays private.
 */
export function isCompanyOwnPage(url: string, companyName: string | null | undefined, careersUrl?: string | null): boolean {
  const host = urlHost(url);
  if (!host) return false;
  if (companyName && sourceKindForUrl(url, companyName) === "company_page") return true;
  const careersHost = careersUrl ? urlHost(careersUrl) : "";
  if (!careersHost) return false;
  const base = (h: string) => h.split(".").slice(-2).join(".");
  // a shared ATS host (boards.greenhouse.io …) is not the company's own domain
  if (/(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|myworkdayjobs\.com|smartrecruiters\.com|recruitee\.com|breezy\.hr|bamboohr\.com|keka\.com|zohorecruit\.com|freshteam\.com|teamtailor\.com|personio\.(de|com))$/i.test(careersHost)) return false;
  return base(host) === base(careersHost);
}

/**
 * The readable part of an HTML page: navigation, headers, footers and asides dropped (a site
 * menu that says "How we hire" isn't the process), `<main>` / `<article>` preferred when
 * present, then the same structure-keeping conversion the JD parser uses (`## ` headings,
 * `- ` list items). Plain text passes through.
 */
export function hiringPageText(htmlOrText: string): string {
  if (!/<[a-z][^>]*>/i.test(htmlOrText)) return htmlOrText;
  let html = htmlOrText
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<head\b[\s\S]*?<\/head>/i, " ");
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html)?.[1];
  if (main && main.replace(/<[^>]+>/g, "").trim().length > 200) html = main;
  return jdHtmlToText(html);
}

/** "## Recruiter call" lines that name rounds, in page order — hiring pages often give each step its own heading */
function headingSteps(text: string): string[] {
  const steps: string[] = [];
  for (const line of text.split("\n")) {
    const m = /^##\s+(.{2,120})$/.exec(line.trim());
    if (!m) continue;
    const head = m[1]!.trim();
    if (classifyRound(head) !== "other" || /^(step|stage|round|phase)\s*\d/i.test(head)) steps.push(head);
  }
  return steps.slice(0, 12);
}

/**
 * The process a company's hiring page describes, or null when it describes none credibly.
 * `parseInterviewProcess` reads it (a "How we hire" / "Interview process" section, an arrow
 * chain, step lists); a page that gives every step its own heading is read from those headings.
 * Labelled `first_party` with the page as its source — never `stated` (that's the JD's own word).
 */
export function hiringPageProcess(
  htmlOrText: string,
  opts: { url: string; companyName?: string | null; fetchedAt?: string | null },
): InterviewProcess | null {
  const text = hiringPageText(htmlOrText);
  let parsed = parseInterviewProcess(text, { companyName: opts.companyName ?? null, fetchedAt: opts.fetchedAt ?? null, url: opts.url });
  if (!parsed) {
    const steps = headingSteps(text);
    if (steps.length >= 2) {
      parsed = parseInterviewProcess(`How we hire:\n${steps.map((s) => `- ${s}`).join("\n")}`, {
        companyName: opts.companyName ?? null,
        fetchedAt: opts.fetchedAt ?? null,
        url: opts.url,
      });
    }
  }
  if (!parsed) return null;
  return {
    ...parsed,
    basis: "first_party",
    sources: [{ kind: "company_page", url: opts.url, fetchedAt: opts.fetchedAt ?? null, note: "the company's own hiring page" }],
  };
}
