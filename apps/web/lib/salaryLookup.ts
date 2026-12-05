import type { FeedCard } from "@jobflow/service";

export interface SalaryLookupLinks {
  query: string;
  googleUrl: string;
  levelsUrl: string;
  altLabel: "AmbitionBox" | "Glassdoor";
  altUrl: string;
}

const LEVELS_LOCATIONS: Readonly<Record<string, string>> = {
  india: "india",
  "united states": "united-states",
  usa: "united-states",
  us: "united-states",
  "united kingdom": "united-kingdom",
  uk: "united-kingdom",
  "great britain": "united-kingdom",
  canada: "canada",
  germany: "germany",
  singapore: "singapore",
  australia: "australia",
};

const PAREN_NOISE_RE = /\s*\([^)]*\)\s*$/g;
const BRACKET_NOISE_RE = /\s*\[[^\]]*\]\s*$/g;
const TRAILING_SEP_RE = /\s*(?:[-–—|/,]|•)\s*([^–—|/]+)$/;
const REQ_OR_LOC_TAIL_RE =
  /^(?:req\.?\s*#?\w+|r\d{3,}|jr-?\d+|#?\d{4,}|remote|hybrid|onsite|on-site|wfh|work from home|india|usa?|uk|eu|emea|apac|worldwide|global|pan[\s-]india|bengaluru|bangalore|mumbai|delhi|ncr|gurgaon|gurugram|noida|hyderabad|pune|chennai|kolkata|new york|nyc|san francisco|sf|seattle|austin|boston|london|berlin|munich|münchen|singapore|toronto|sydney|dublin|amsterdam)$/i;

/** Strip trailing req IDs, parentheticals, and location suffixes from a job title. */
export function cleanRoleTitle(rawTitle: string): string {
  let s = rawTitle.trim();
  // Remove trailing parentheticals / brackets like "(R0156)", "(Bengaluru)", "[Remote]"
  let prev = "";
  while (s !== prev) {
    prev = s;
    s = s.replace(PAREN_NOISE_RE, "").replace(BRACKET_NOISE_RE, "").trim();
  }
  // Strip trailing "- Bengaluru", "| Remote", "- India", "- R12345" (repeatedly if chained)
  prev = "";
  while (s !== prev) {
    prev = s;
    const m = s.match(TRAILING_SEP_RE);
    if (!m) break;
    const tail = (m[1] ?? "").trim();
    // Also strip comma-separated city + country tails like "Bengaluru, India"
    const tailParts = tail.split(",").map((p) => p.trim()).filter(Boolean);
    if (tailParts.length > 0 && tailParts.every((p) => REQ_OR_LOC_TAIL_RE.test(p))) {
      s = s.slice(0, m.index).trim();
    }
  }
  // Remove inline req tokens like "#12345" or "R0156" left at the end
  s = s.replace(/\s+(?:#\d{3,}|r\d{4,}|jr-?\d+)$/i, "").trim();
  return s.replace(/\s+/g, " ") || rawTitle.trim();
}

const COMPANY_SUFFIX_RE =
  /\b(?:private\s+limited|pvt\.?\s*ltd\.?|global\s+tech(?:nolog(?:y|ies))?|technologies|technology|india|inc\.?|llc|l\.l\.c\.?|ltd\.?|corp\.?|corporation|gmbh|limited)\b/gi;

/** Normalize a company name into a Levels.fyi URL slug. */
export function levelsCompanySlug(company: string): string {
  let s = company.replace(/\([^)]*\)/g, " ").replace(/\[[^\]]*\]/g, " ");
  // Strip corporate / regional suffixes only if something meaningful remains
  const stripped = s.replace(COMPANY_SUFFIX_RE, " ").replace(/\s+/g, " ").trim();
  if (stripped.length >= 2) s = stripped;
  return s
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function levelsRoleSlug(archetype: string): string {
  if (archetype === "data_ml") return "data-scientist";
  if (archetype === "data_analytics") return "data-analyst";
  return "software-engineer";
}

function resolveCountry(card: Pick<FeedCard, "location" | "payCurrency">): string | null {
  const cur = card.payCurrency?.trim().toUpperCase() ?? null;
  const country = card.location.country?.trim() || null;
  if (cur === "INR" || country?.toLowerCase() === "india") return "India";
  if (country) return country;
  if (cur === "USD" && card.location.remoteGeo === "us_only") return "United States";
  return null;
}

/**
 * Build external salary verification links (Google, Levels.fyi, AmbitionBox/Glassdoor)
 * for an estimated pay badge so a user can double-check modeled comp in one click.
 */
export function buildSalaryLookupLinks(
  card: Pick<FeedCard, "company" | "title" | "archetype" | "location" | "comp" | "payCurrency">,
  userYoe?: number | null,
): SalaryLookupLinks {
  const company = card.company.trim();
  const cleanRole = cleanRoleTitle(card.title);
  const country = resolveCountry(card);
  const isIndia =
    card.payCurrency?.trim().toUpperCase() === "INR" ||
    country?.toLowerCase() === "india";

  let yoePart = "";
  if (userYoe != null && Number.isFinite(userYoe) && userYoe > 0) {
    const rounded = Number.isInteger(userYoe) ? userYoe : Math.round(userYoe * 10) / 10;
    yoePart = `${rounded} ${rounded === 1 ? "year" : "years"} experience`;
  }

  const query = [company, "average", cleanRole, "salary", yoePart, country ?? ""].filter(Boolean).join(" ");
  const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;

  const slug = levelsCompanySlug(company);
  const roleSlug = levelsRoleSlug(card.archetype);
  const locKey = country ? LEVELS_LOCATIONS[country.toLowerCase()] : undefined;
  const locPath = locKey ? `/locations/${locKey}` : "";
  const levelsUrl = `https://www.levels.fyi/companies/${slug}/salaries/${roleSlug}${locPath}`;

  const altLabel: "AmbitionBox" | "Glassdoor" = isIndia ? "AmbitionBox" : "Glassdoor";
  const altSite = isIndia ? "ambitionbox.com" : "glassdoor.com";
  const altQuery = `site:${altSite} ${company} ${cleanRole} salary`;
  const altUrl = `https://www.google.com/search?q=${encodeURIComponent(altQuery)}`;

  return { query, googleUrl, levelsUrl, altLabel, altUrl };
}
