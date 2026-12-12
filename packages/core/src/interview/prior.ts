import type { ParsedLocation } from "../schema/entities.js";
import { LevelBandOrder, type LevelBand, type RoleArchetype } from "../schema/enums.js";
import { classifyCompanyType, type CompanyType, type CompanyTypeInput } from "../match/companyType.js";
import { normCompany } from "../normalize/titles.js";
import { locationCountryCodes } from "../normalize/location.js";
import type { CompanySegment, InterviewProcess, InterviewRound, InterviewScope, RoundType } from "./schema.js";
import { topicsForRound } from "./topics.js";
import { INTERVIEW_PARSE_VERSION } from "./version.js";

/**
 * The segment prior (plan §2): what a loop TYPICALLY looks like for this kind of company and
 * role, when nothing about the company itself is known. Always basis `guess`, confidence
 * ≤ 0.35, and a source note that says "not company data" — it exists so every job shows
 * something to prepare for, never to pass a pattern off as a fact (invariant #3's spirit).
 */

// ── company segment ──

/** Global big tech: DSA-heavy loops with a separate design round, often a calibrated "bar". */
const BIG_TECH = new Set<string>([
  "google", "alphabet", "amazon", "amazon web services", "aws", "microsoft", "meta", "facebook", "apple", "netflix",
  "uber", "linkedin", "adobe", "salesforce", "oracle", "nvidia", "atlassian", "airbnb", "stripe", "intuit",
  "servicenow", "workday", "paypal", "ebay", "booking", "expedia", "spotify", "snap", "pinterest", "dropbox",
  "databricks", "snowflake", "cloudflare", "datadog", "twilio", "shopify", "doordash", "coinbase", "qualcomm",
  "intel", "cisco", "vmware", "broadcom", "samsung", "sap", "walmart global tech", "flipkart",
]);

/** Indian + global IT services / consulting: aptitude + coding OA → technical → HR. */
const IT_SERVICES = new Set<string>([
  "tcs", "tata consultancy services", "infosys", "wipro", "hcl", "hcltech", "tech mahindra", "cognizant",
  "accenture", "capgemini", "ltimindtree", "lti", "l t infotech", "mindtree", "mphasis", "persistent",
  "persistent systems", "coforge", "hexaware", "zensar", "birlasoft", "cyient", "sonata", "dxc", "dxc technology",
  "ntt data", "virtusa", "ust", "ust global", "l t technology services", "ltts", "genpact", "ibm", "deloitte",
  "kpmg", "ey", "ernst young", "pwc", "nagarro", "globallogic", "epam", "thoughtworks", "infogain", "mastek",
  "kpit", "tata elxsi", "happiest minds", "quess", "sasken", "igate", "syntel",
]);

/** Banks, payment networks, asset managers, exchanges. */
const BANK_FINANCE = new Set<string>([
  "jpmorgan", "jpmorgan chase", "jp morgan", "jpmorgan chase co", "goldman sachs", "morgan stanley", "citi", "citibank",
  "citigroup", "bank of america", "wells fargo", "barclays", "hsbc", "deutsche bank", "ubs", "credit suisse",
  "standard chartered", "bnp paribas", "american express", "amex", "visa", "mastercard", "capital one",
  "fidelity", "fidelity investments", "blackrock", "vanguard", "charles schwab", "state street", "bny mellon",
  "nomura", "societe generale", "natwest", "lloyds", "ing", "rabobank", "icici", "icici bank", "hdfc", "hdfc bank",
  "axis bank", "kotak", "kotak mahindra bank", "sbi", "state bank of india", "yes bank", "indusind bank",
  "nasdaq", "nyse", "london stock exchange group", "lseg", "s p global", "moodys", "bloomberg", "tower research",
  "de shaw", "d e shaw", "optiver", "jane street", "citadel", "two sigma", "millennium",
]);

/** a global firm's India engineering / capability centre ("… India Development Center", "Technology Centre") */
const GCC_CUES_RE =
  /\b(india (development|technology|engineering|innovation) cent(er|re)|global (capability|technology|tech|delivery|business services|in-?house) cent(er|re)s?|technology cent(er|re)|innovation cent(er|re)|development cent(er|re)|\bgcc\b|captive (unit|cent(er|re)))\b/i;

export const SEGMENT_LABEL: Record<CompanySegment, string> = {
  big_tech: "big tech companies",
  product_company: "established product companies",
  product_startup: "product startups",
  it_services: "IT services firms",
  bank_finance: "banks and financial firms",
  global_capability_center: "global capability centres (a global firm's India tech centre)",
  unknown: "tech employers in general",
};

/**
 * Which kind of employer a company is, for the prior table: curated names and tags first
 * (an IT-services firm or a bank interviews its own way whatever else is true), then GCC cues
 * in the name / JD, then the startup-vs-corporate classifier (startup → product startup,
 * corporate → established product company). `companyType` lets a caller that already ran
 * `classifyCompanyType` (the feed card) skip re-running it.
 */
export function companySegment(
  input: CompanyTypeInput & { country?: string | null; companyType?: CompanyType | null },
): CompanySegment {
  const tags = new Set((input.companyTags ?? []).map((t) => t.toLowerCase().trim()));
  const norm = normCompany(input.companyName ?? "");
  if (tags.has("services") || IT_SERVICES.has(norm)) return "it_services";
  if (tags.has("gcc")) return "global_capability_center";
  if (tags.has("bigtech") || tags.has("faang") || BIG_TECH.has(norm)) return "big_tech";
  if (tags.has("bank") || tags.has("finance") || BANK_FINANCE.has(norm)) return "bank_finance";
  if (GCC_CUES_RE.test(input.companyName ?? "") || GCC_CUES_RE.test((input.jdText ?? "").slice(0, 3000))) return "global_capability_center";
  const type = input.companyType !== undefined ? input.companyType : classifyCompanyType(input).type;
  if (type === "startup") return "product_startup";
  if (type === "corporate") return "product_company";
  return "unknown";
}

/**
 * The interview scope of a posting: its company, role, level, primary country and segment.
 * Pure and cheap (the feed computes it per card); `companyType` as for `companySegment`.
 */
export function postingInterviewScope(
  p: {
    companyId: string;
    companyName: string;
    roleArchetype: RoleArchetype;
    levelBand: LevelBand | null;
    location: Pick<ParsedLocation, "country"> & { countries?: readonly string[] | undefined };
    title?: string | null;
    jdText?: string | null;
    source?: string | null;
    atsType?: string | null;
  },
  opts: { companyTags?: readonly string[] | null; companyType?: CompanyType | null } = {},
): InterviewScope {
  const country = locationCountryCodes(p.location)[0] ?? null;
  return {
    companyId: p.companyId || null,
    companyName: p.companyName || null,
    archetype: p.roleArchetype ?? null,
    level: p.levelBand ?? null,
    country: country && /^[A-Z]{2}$/.test(country) ? country : null,
    segment: companySegment({
      companyName: p.companyName,
      companyTags: opts.companyTags ?? null,
      source: p.source ?? null,
      atsType: p.atsType ?? null,
      title: p.title ?? null,
      jdText: p.jdText ?? null,
      country,
      ...(opts.companyType !== undefined ? { companyType: opts.companyType } : {}),
    }),
  };
}

// ── the prior table ──

interface PriorStep {
  type: RoundType;
  label: string;
  durationMin: number | null;
  format?: InterviewRound["format"];
  notes?: string;
}

const step = (type: RoundType, label: string, durationMin: number | null, extra: Partial<PriorStep> = {}): PriorStep => ({ type, label, durationMin, ...extra });

/**
 * Typical mid-level engineering loops per segment. Research basis (plan inputs, 2026-12):
 * published processes (Atlassian's and GitLab's public hiring pages: screen → technical /
 * values interviews → offer), AmbitionBox / GfG-style Indian product-company loops
 * (OA → DSA → LLD / machine coding → HLD → hiring manager → HR), Indian IT services (aptitude +
 * coding OA → technical → HR), big-tech loops (recruiter screen → OA / phone screen → 2× DSA +
 * design + behavioural "onsite"), and startups (screen → practical take-home or machine coding
 * → deep dive on past work → founder). Durations are the commonly reported ones. A guess, kept
 * as data so it is easy to correct.
 */
const PRIOR_TABLE: Record<CompanySegment, { confidence: number; timelineWeeks: number | null; steps: PriorStep[] }> = {
  big_tech: {
    confidence: 0.35,
    timelineWeeks: 6,
    steps: [
      step("recruiter_screen", "Recruiter screen", 30, { format: "phone" }),
      step("online_assessment", "Online assessment or technical phone screen", 90, { format: "online" }),
      step("dsa", "Coding (data structures & algorithms)", 45, { format: "video" }),
      step("dsa", "Coding (data structures & algorithms)", 45, { format: "video" }),
      step("system_design", "System design", 60, { format: "video" }),
      step("behavioral", "Behavioural / values", 45, { format: "video" }),
      step("hr_offer", "Team match & offer", 30),
    ],
  },
  product_company: {
    confidence: 0.3,
    timelineWeeks: 4,
    steps: [
      step("online_assessment", "Online assessment (2–3 coding problems)", 90, { format: "online" }),
      step("dsa", "Problem solving / DSA", 60),
      step("machine_coding", "Machine coding or low-level design", 90),
      step("system_design", "High-level design", 60),
      step("hiring_manager", "Hiring manager", 45),
      step("hr_offer", "HR / offer discussion", 30),
    ],
  },
  product_startup: {
    confidence: 0.25,
    timelineWeeks: 3,
    steps: [
      step("recruiter_screen", "Intro call", 30, { format: "video" }),
      step("machine_coding", "Practical round (take-home or live machine coding)", 90, { notes: "Startups split between a take-home assignment and a live build — ask which." }),
      step("project_deep_dive", "Deep dive on your past work", 60),
      step("founder_cto", "Founder / CTO conversation", 45),
    ],
  },
  it_services: {
    confidence: 0.3,
    timelineWeeks: 3,
    steps: [
      step("online_assessment", "Aptitude + coding assessment", 90, { format: "online" }),
      step("dsa", "Technical interview (coding, CS fundamentals, projects)", 45),
      step("hr_offer", "HR interview", 30),
    ],
  },
  bank_finance: {
    confidence: 0.25,
    timelineWeeks: 5,
    steps: [
      step("online_assessment", "Online assessment", 90, { format: "online" }),
      step("dsa", "Coding / problem solving", 60),
      step("domain_deep_dive", "Technical deep dive (language, databases, projects)", 60),
      step("system_design", "Design round", 60),
      step("hiring_manager", "Hiring manager", 45),
      step("hr_offer", "HR / offer discussion", 30),
    ],
  },
  global_capability_center: {
    confidence: 0.25,
    timelineWeeks: 4,
    steps: [
      step("online_assessment", "Online assessment", 75, { format: "online" }),
      step("dsa", "Coding / problem solving", 60),
      step("project_deep_dive", "Technical discussion on your projects", 60),
      step("system_design", "Design round", 60),
      step("hiring_manager", "Hiring manager", 45),
      step("hr_offer", "HR / offer discussion", 30),
    ],
  },
  unknown: {
    confidence: 0.15,
    timelineWeeks: null,
    steps: [
      step("recruiter_screen", "Screening call", 30),
      step("dsa", "Technical interview (coding)", 60),
      step("system_design", "Technical interview (design)", 60),
      step("hiring_manager", "Hiring manager / behavioural", 45),
      step("hr_offer", "Offer discussion", 30),
    ],
  },
};

const ARCHETYPE_LABEL: Record<RoleArchetype, string> = {
  backend: "backend",
  platform: "platform",
  fullstack: "full-stack",
  infra_devops: "infrastructure / DevOps",
  data_ml: "data / ML",
  frontend: "frontend",
  mobile: "mobile",
  sre: "SRE",
  other: "engineering",
  data_analytics: "data analytics",
};

/** the role's flavour of each step (a frontend machine-coding round builds UI; ops roles get a Linux deep dive) */
function adjustForArchetype(steps: PriorStep[], arch: RoleArchetype | null): PriorStep[] {
  switch (arch) {
    case "frontend":
      return steps.map((s) =>
        s.type === "machine_coding" ? { ...s, label: "UI machine coding (build a component / small app)" }
        : s.type === "system_design" ? { ...s, label: "Frontend system design" }
        : s,
      );
    case "mobile":
      return steps.map((s) => (s.type === "machine_coding" ? { ...s, label: "Mobile machine coding" } : s));
    case "infra_devops":
    case "sre":
      return steps.map((s) =>
        s.type === "machine_coding" || s.type === "lld" ? step("domain_deep_dive", "Linux, networking & cloud troubleshooting", 60)
        : s.type === "project_deep_dive" ? { ...s, label: "Deep dive on infrastructure you've run" }
        : s,
      );
    case "data_ml":
      return steps.map((s) =>
        s.type === "machine_coding" ? step("domain_deep_dive", "ML / data fundamentals (and ML coding)", 60)
        : s.type === "system_design" ? { ...s, label: "ML / data system design" }
        : s,
      );
    case "data_analytics":
      return steps
        .map((s) =>
          s.type === "online_assessment" ? { ...s, label: "SQL / analytics assessment" }
          : s.type === "dsa" ? step("domain_deep_dive", "SQL + analytics case", 60)
          : s.type === "machine_coding" ? step("take_home", "Analysis take-home or case study", null, { format: "async" })
          : s,
        )
        .filter((s) => s.type !== "system_design");
    default:
      return steps;
  }
}

/** level adjustments: juniors skip design; senior+ always get one (staff+ two, plus a manager round) */
function adjustForLevel(steps: PriorStep[], level: LevelBand | null, segment: CompanySegment, arch: RoleArchetype | null): PriorStep[] {
  if (!level) return steps;
  const rank = LevelBandOrder[level];
  if (rank <= LevelBandOrder.junior) {
    return steps.filter((s) => s.type !== "system_design" && s.type !== "ai_system_design");
  }
  let out = [...steps];
  if (rank >= LevelBandOrder.senior && arch !== "data_analytics") {
    const designAt = out.findIndex((s) => s.type === "system_design");
    const before = out.findIndex((s) => ["behavioral", "hiring_manager", "founder_cto", "hr_offer"].includes(s.type));
    const at = before >= 0 ? before : out.length;
    if (designAt < 0) out.splice(at, 0, step("system_design", "System design", 60));
    if (rank >= LevelBandOrder.staff) {
      const label = arch === "data_ml" ? "Second design round (ML / data)" : "Second design / architecture round";
      out.splice(out.findIndex((s) => s.type === "system_design") + 1, 0, step("system_design", label, 60));
      if (!out.some((s) => s.type === "hiring_manager" || s.type === "founder_cto")) {
        const hrAt = out.findIndex((s) => s.type === "hr_offer");
        out.splice(hrAt >= 0 ? hrAt : out.length, 0, step("hiring_manager", "Hiring manager / leadership", 45));
      }
    }
    if (segment === "it_services") {
      const hrAt = out.findIndex((s) => s.type === "hr_offer");
      out.splice(hrAt >= 0 ? hrAt : out.length, 0, step("hiring_manager", "Managerial round", 45));
    }
  }
  out = out.slice(0, 10);
  return out;
}

/**
 * The typical process for a scope (segment × role × level), labelled a guess. Never company
 * data: `basis: "guess"`, confidence ≤ 0.35, and a `prior` source whose note says what it's
 * typical for. A company-specific quirk we know publicly (Amazon's bar raiser) is still a guess.
 */
export function priorProcess(scope: InterviewScope): InterviewProcess {
  const segment = scope.segment ?? "unknown";
  const entry = PRIOR_TABLE[segment] ?? PRIOR_TABLE.unknown;
  let steps = adjustForLevel(adjustForArchetype(entry.steps, scope.archetype), scope.level, segment, scope.archetype);
  const norm = normCompany(scope.companyName ?? "");
  if ((norm === "amazon" || norm === "aws" || norm === "amazon web services") && !steps.some((s) => s.type === "bar_raiser")) {
    const at = steps.findIndex((s) => s.type === "hr_offer");
    steps = [...steps];
    steps.splice(at >= 0 ? at : steps.length, 0, step("bar_raiser", "Bar raiser (leadership principles)", 60));
  }
  const rounds: InterviewRound[] = steps.map((s) => ({
    type: s.type,
    label: s.label,
    format: s.format ?? null,
    durationMin: s.durationMin,
    difficulty: null,
    topics: topicsForRound(s.type, scope.archetype),
    platform: null,
    questionCount: null,
    quote: null,
    notes: s.notes ?? null,
  }));
  const role = [scope.level ? `${scope.level}` : null, ARCHETYPE_LABEL[scope.archetype ?? "other"]].filter(Boolean).join(" ");
  return {
    rounds,
    totalRounds: rounds.length,
    timelineWeeks: entry.timelineWeeks,
    basis: "guess",
    sources: [{ kind: "prior", url: null, fetchedAt: null, note: `typical for ${SEGMENT_LABEL[segment]}, ${role} roles — not company data` }],
    reportCount: 0,
    observedFrom: null,
    observedTo: null,
    confidence: Math.min(0.35, entry.confidence),
    scope: { ...scope, segment },
    parseVersion: INTERVIEW_PARSE_VERSION,
  };
}
