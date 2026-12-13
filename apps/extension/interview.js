// "Capture this interview" helpers (ES module, imported by the popup). Pure except
// `extractInterviewText`, which the popup injects into the page you're viewing — only when
// you click Capture (activeTab + scripting: no host permission for these sites is needed).
// Nothing here crawls, schedules or reads any page but the one in front of you.

/** the interview-experience sites the capture is offered on, by host + path */
const SITES = [
  { kind: "ambitionbox", name: "AmbitionBox", host: /(^|\.)ambitionbox\.com$/i, path: /interview/i },
  { kind: "glassdoor", name: "Glassdoor", host: /(^|\.)glassdoor\.[a-z.]+$/i, path: /interview/i },
  { kind: "gfg", name: "GeeksforGeeks", host: /(^|\.)geeksforgeeks\.org$/i, path: /interview/i },
  { kind: "leetcode", name: "LeetCode Discuss", host: /(^|\.)leetcode\.(com|cn)$/i, path: /^\/discuss\//i },
];

/** { kind, name } for an interview-experience page, else null */
export function interviewSite(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const site = SITES.find((s) => s.host.test(u.hostname) && s.path.test(u.pathname));
  return site ? { kind: site.kind, name: site.name } : null;
}

const words = (slug) =>
  decodeURIComponent(slug)
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b[a-z]/g, (c) => c.toUpperCase());

/**
 * Best-effort company / role from the page's URL and title, to prefill the popup (you can
 * edit both before capturing). Empty strings when unsure — never a made-up name.
 */
export function guessCompanyRole(url, title, kind) {
  const t = String(title ?? "").replace(/\s+/g, " ").trim();
  let path = "";
  try {
    path = new URL(url).pathname;
  } catch {
    /* no path */
  }
  if (kind === "ambitionbox") {
    // /interviews/<company>-interview-questions[/<role>]
    const m = /\/interviews\/([a-z0-9-]+?)-interview-questions(?:\/([a-z0-9-]+))?/i.exec(path);
    if (m) return { company: words(m[1]), role: m[2] ? words(m[2]) : "" };
  }
  if (kind === "glassdoor") {
    // /Interview/<Name>-Interview-Questions-EI_IE<id>.<a>,<b>[_KO<c>,<d>].htm — the numbers are char ranges of <Name>
    const m = /\/Interview\/(.+?)-Interview-Questions-EI_IE\d+\.(\d+),(\d+)(?:_KO(\d+),(\d+))?/i.exec(path);
    if (m) {
      const name = m[1];
      const company = words(name.slice(Number(m[2]), Number(m[3])));
      const role = m[4] != null ? words(name.slice(Number(m[4]), Number(m[5]))) : "";
      if (company) return { company, role };
    }
  }
  const clean = t.replace(/\s*[-|–]\s*(GeeksforGeeks|LeetCode( Discuss)?|Glassdoor|AmbitionBox)\s*$/i, "").trim();
  if (kind === "gfg") {
    // "Acme Interview Experience for SDE-1 (On-Campus)"
    const m = /^(.+?)\s+Interview Experiences?(?:\s+(?:for|\|)\s+(.+?))?(?:\s*[([|].*)?$/i.exec(clean);
    if (m) return { company: m[1].trim().slice(0, 200), role: (m[2] ?? "").trim().slice(0, 120) };
  }
  if (kind === "leetcode") {
    // "Acme | SDE 2 | Bangalore | Offer"
    const parts = clean.split("|").map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) return { company: parts[0].slice(0, 200), role: parts[1].slice(0, 120) };
  }
  return { company: "", role: "" };
}

/**
 * Runs IN THE PAGE (chrome.scripting.executeScript), so it must be self-contained. Returns the
 * visible interview-experience text, trimmed and capped: the user's selection when there is a
 * real one (one experience out of a page that lists many), else the page's main content
 * (`innerText`: what's rendered, not hidden markup).
 */
export function extractInterviewText(maxChars) {
  const clean = (s) =>
    String(s ?? "")
      .replace(/ /g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  const h1 = clean(document.querySelector("h1")?.innerText ?? "").slice(0, 200);
  const selection = clean(window.getSelection ? String(window.getSelection()) : "");
  if (selection.length >= 80) return { text: selection.slice(0, maxChars), excerpt: true, h1, title: document.title };
  const containers = [
    "[class*='interview-experience' i]",
    "[data-testid*='interview' i]",
    "[class*='InterviewReview' i]",
    "[class*='discuss-topic' i]",
    "article",
    "main",
    "[role='main']",
  ];
  let root = null;
  for (const sel of containers) {
    const el = document.querySelector(sel);
    if (el && clean(el.innerText).length > 200) {
      root = el;
      break;
    }
  }
  const text = clean((root ?? document.body).innerText);
  return { text: text.slice(0, maxChars), excerpt: false, h1, title: document.title };
}
