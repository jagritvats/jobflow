import type { AtsType, SourceKind } from "../schema/enums.js";
import { normCompany } from "../normalize/titles.js";

/**
 * Deterministic startup vs corporate tagging of companies / postings.
 *
 * Job-finding insight: a candidate often wants to browse early/growth VC startups
 * separately from large enterprises / MNCs / public tech firms. Every signal here is
 * explicit and inspectable (company tags, known enterprise/MNC directory, structured
 * VC board metadata like YC batch / Consider staff count & stage / Getro stage,
 * enterprise vs startup ATSes, and clear JD/title cues). When there is no reliable
 * signal, returns `{ type: null, reason: null }` rather than guessing.
 */

export type CompanyType = "startup" | "corporate";

export interface CompanyClassification {
  type: CompanyType | null;
  reason: string | null;
}

export interface CompanyTypeInput {
  companyName: string;
  companyTags?: readonly string[] | null;
  source?: SourceKind | string | null;
  atsType?: AtsType | string | null;
  title?: string | null;
  jdText?: string | null;
  raw?: Record<string, unknown> | null;
}

const ENTERPRISE_ATS = new Set<string>(["workday", "eightfold", "oracle", "jibe", "talentbrew", "amazon"]);
const STARTUP_SOURCES = new Set<string>(["yc", "wellfound", "peerlist", "hn_whoishiring", "cutshort", "consider", "getro"]);
const STARTUP_ATS = new Set<string>(["ashby", "kula", "freshteam"]);

const STARTUP_CUES_RE =
  /\b(founding engineer|0[- ]to[- ]1|seed[- ]stage|pre[- ]seed|series\s+[a-c]\b|yc[- ]backed|y combinator|early[- ]stage startup|fast[- ]growing startup|stealth startup)\b/i;

const CORPORATE_CUES_RE =
  /\b(fortune\s+(?:100|500|1000)|nyse:|nasdaq:|publicly traded|multinational corporation|global enterprise|(?:10|20|50|100),000\+\s+employees)\b/i;

/**
 * Well-known large public tech companies, global MNCs, major banks, and IT-services
 * firms (normalized via `normCompany`). Checked before generic VC/ATS heuristics so a
 * giant public company that happens to appear on a VC legacy portfolio or Greenhouse
 * board isn't mislabelled as a startup.
 */
const KNOWN_CORPORATES = new Set<string>([
  // Global big tech & enterprise software
  "google", "alphabet", "microsoft", "amazon", "meta", "facebook", "apple", "netflix",
  "nvidia", "adobe", "salesforce", "oracle", "sap", "ibm", "cisco", "intel", "qualcomm",
  "amd", "broadcom", "vmware", "uber", "airbnb", "paypal", "ebay", "intuit", "servicenow",
  "workday", "atlassian", "linkedin", "booking", "expedia", "shopify", "spotify", "snap",
  "pinterest", "dropbox", "box", "twilio", "okta", "datadog", "snowflake", "cloudflare",
  "crowdstrike", "palo alto networks", "fortinet", "zscaler", "splunk", "elastic", "mongodb",
  "confluent", "hashicorp", "gitlab", "github", "stripe", "block", "square", "doordash",
  "instacart", "coinbase", "robinhood", "affirm", "plaid", "toast", "hubspot", "zendesk",
  "docusign", "zoom", "zoom video communications", "autodesk", "cadence", "synopsys",
  "arista networks", "juniper networks", "dell", "hp", "hewlett packard enterprise", "hpe",
  "lenovo", "samsung", "sony", "ericsson", "nokia", "siemens", "bosch", "honeywell",
  "general electric", "ge", "ge vernova", "ge healthcare", "ge aerospace", "philips",
  "schneider electric", "abb", "rockwell automation", "caterpillar", "boeing", "lockheed martin",
  "tesla", "ford", "general motors", "toyota", "mercedes benz", "bmw", "volkswagen",
  // Retail, media, telecom
  "walmart", "walmart global tech", "target", "costco", "home depot", "lowes", "nike",
  "disney", "comcast", "verizon", "at t", "t mobile", "vodafone", "airtel", "bharti airtel",
  "jio", "reliance", "reliance industries", "reliance jio",
  // Finance & consulting
  "jpmorgan", "jpmorgan chase", "jp morgan", "goldman sachs", "morgan stanley", "citi",
  "citibank", "citigroup", "bank of america", "wells fargo", "barclays", "hsbc",
  "deutsche bank", "ubs", "credit suisse", "standard chartered", "bnp paribas",
  "american express", "amex", "visa", "mastercard", "capital one", "discover",
  "fidelity", "fidelity investments", "blackrock", "vanguard", "charles schwab",
  "state street", "bny mellon", "s p global", "moodys", "bloomberg", "factset",
  "mckinsey", "bcg", "boston consulting group", "bain", "accenture", "deloitte",
  "pwc", "ey", "ernst young", "kpmg", "capgemini", "cognizant", "dxc technology",
  // Indian IT services & large public conglomerates / mature giants
  "tcs", "tata consultancy services", "infosys", "wipro", "hcl", "hcltech",
  "hcl technologies", "tech mahindra", "ltimindtree", "l t infotech", "mphasis",
  "persistent", "persistent systems", "coforge", "hexaware", "mindtree", "zensar",
  "cyient", "birlasoft", "sonata software", "kpit", "tata elxsi", "tata digital",
  "flipkart", "myntra", "phonepe", "paytm", "swiggy", "zomato", "eternal", "ola",
  "makemytrip", "naukri", "info edge", "nykaa", "freshworks", "zoho", "browserstack",
  "razorpay", "dream11", "meesho", "cred", "groww", "zerodha", "nykaa", "policybazaar",
  "icici", "hdfc", "axis bank", "kotak", "sbi",
]);

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function classifyFromRaw(raw: Record<string, unknown> | null | undefined, source?: string | null): CompanyClassification | null {
  if (!raw || typeof raw !== "object") return null;

  // YC batch metadata (e.g. "W23", "S24", "F25")
  const ycBatch = str(raw.companyBatchName);
  if (ycBatch) {
    return { type: "startup", reason: `Y Combinator (${ycBatch})` };
  }

  // Consider metadata: companyStaffCount + stages
  const staff = typeof raw.companyStaffCount === "number" && Number.isFinite(raw.companyStaffCount) ? raw.companyStaffCount : null;
  const rawStages = Array.isArray(raw.stages)
    ? raw.stages.map((s) => (typeof s === "string" ? s : str((s as Record<string, unknown>)?.label ?? (s as Record<string, unknown>)?.value))).filter(Boolean)
    : [];
  const stageJoined = rawStages.join(" ").toLowerCase();
  if (staff != null && staff >= 1000) {
    return { type: "corporate", reason: `Large company (~${staff.toLocaleString("en-US")} employees)` };
  }
  if (/\b(1000\+|public|ipo|acquired|enterprise)\b/.test(stageJoined)) {
    return { type: "corporate", reason: rawStages[0] ? `${rawStages[0]} company` : "Large / public company" };
  }
  if (/\b(pre[- ]?seed|seed|series\s*[a-c]|early)\b/.test(stageJoined)) {
    const label = rawStages.find((s) => /seed|series|early/i.test(s)) ?? rawStages[0]!;
    return { type: "startup", reason: `${label} startup` };
  }
  if (staff != null && staff > 0 && staff < 500) {
    return { type: "startup", reason: `Startup (~${staff} employees)` };
  }

  // Getro metadata: organization.stage + organization.head_count (1..6 buckets)
  const org = raw.organization && typeof raw.organization === "object" ? (raw.organization as Record<string, unknown>) : null;
  if (org) {
    const stage = str(org.stage).toLowerCase();
    const hc = typeof org.head_count === "number" && Number.isFinite(org.head_count) ? org.head_count : null;
    if (hc != null && hc >= 6) {
      return { type: "corporate", reason: "Large company (1,000+ employees)" };
    }
    if (/seed|series_[a-c]|early/.test(stage)) {
      return { type: "startup", reason: `${stage.replace(/_/g, " ")} startup` };
    }
    if (hc != null && hc >= 1 && hc <= 4) {
      return { type: "startup", reason: "VC-backed startup" };
    }
  }

  if (source === "yc") return { type: "startup", reason: "Y Combinator startup" };
  return null;
}

/** Classify a company / posting as `"startup"`, `"corporate"`, or `null` (unknown). */
export function classifyCompanyType(input: CompanyTypeInput): CompanyClassification {
  const tags = new Set((input.companyTags ?? []).map((t) => t.toLowerCase().trim()));
  if (tags.has("services")) return { type: "corporate", reason: "IT services / consulting employer" };
  if (tags.has("corporate") || tags.has("enterprise") || tags.has("mnc") || tags.has("bigtech") || tags.has("faang")) {
    return { type: "corporate", reason: "Enterprise / corporate employer" };
  }
  if (tags.has("startup") || tags.has("yc")) {
    return { type: "startup", reason: "Tagged startup" };
  }

  const norm = normCompany(input.companyName ?? "");
  if (norm && KNOWN_CORPORATES.has(norm)) {
    return { type: "corporate", reason: "Established tech / enterprise company" };
  }

  const fromRaw = classifyFromRaw(input.raw, input.source);
  if (fromRaw) return fromRaw;

  const ats = (input.atsType ?? "").toLowerCase();
  const src = (input.source ?? "").toLowerCase();
  if (ENTERPRISE_ATS.has(ats) || ENTERPRISE_ATS.has(src)) {
    return { type: "corporate", reason: `Enterprise career portal (${ats || src})` };
  }

  const text = `${input.title ?? ""}\n${(input.jdText ?? "").slice(0, 3000)}`;
  // Structured header lines emitted by Consider / Getro / YC adapters
  const ycHdr = text.match(/\(YC\s+([WSFX]\d{2})\)/i);
  if (ycHdr?.[1]) {
    return { type: "startup", reason: `Y Combinator (${ycHdr[1].toUpperCase()})` };
  }
  const sizeHdr = text.match(/Company size:\s*~?([\d,]+)\s+employees/i);
  if (sizeHdr?.[1]) {
    const n = Number(sizeHdr[1].replace(/,/g, ""));
    if (Number.isFinite(n) && n >= 1000) {
      return { type: "corporate", reason: `Large company (~${n.toLocaleString("en-US")} employees)` };
    }
    if (Number.isFinite(n) && n > 0 && n < 500) {
      return { type: "startup", reason: `Startup (~${n} employees)` };
    }
  }
  const stageHdr = text.match(/^Stage:\s*(.+)$/m);
  if (stageHdr?.[1]) {
    const st = stageHdr[1].trim();
    if (/\b(1000\+|public|ipo|acquired|enterprise)\b/i.test(st)) {
      return { type: "corporate", reason: `${st} company` };
    }
    if (/\b(pre[- ]?seed|seed|series\s*[a-c]|early)\b/i.test(st)) {
      return { type: "startup", reason: `${st} startup` };
    }
  }
  if (CORPORATE_CUES_RE.test(text)) {
    return { type: "corporate", reason: "Public / enterprise company signals" };
  }
  if (STARTUP_CUES_RE.test(text)) {
    return { type: "startup", reason: "Early-stage / startup role signals" };
  }

  if (STARTUP_SOURCES.has(src)) {
    const label =
      src === "yc" ? "Y Combinator" :
      src === "consider" || src === "getro" ? "VC portfolio board" :
      src === "hn_whoishiring" ? "HN Who's Hiring" :
      src;
    return { type: "startup", reason: `Startup board (${label})` };
  }
  if (STARTUP_ATS.has(ats)) {
    return { type: "startup", reason: `Startup ATS (${ats})` };
  }

  return { type: null, reason: null };
}
