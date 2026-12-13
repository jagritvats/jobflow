// Reflects the server's automation flags (GET /api/config via the service worker).
// Tolerates failure: the rows stay "—" and the reason is shown. Text only, never HTML.
//
// On an interview-experience page (AmbitionBox, Glassdoor, GeeksforGeeks, LeetCode Discuss)
// it also offers "Capture this interview": on YOUR click it reads the visible experience from
// the page you're viewing (activeTab + scripting) and sends it to your JobFlow app's notes
// route, which keeps only the structure (rounds, timings, short questions), private to you.
import { getSettings } from "./settings.js";
import { extractInterviewText, guessCompanyRole, interviewSite } from "./interview.js";

const $ = (id) => document.getElementById(id);

/** the app reads at most 30,000 characters of one experience; keep well under it */
const CAPTURE_MAX_CHARS = 20_000;

function set(id, on, text) {
  const el = $(id);
  if (!el) return;
  el.textContent = String(text);
  el.className = on ? "on" : "off";
}

async function flags() {
  const res = await chrome.runtime.sendMessage({ type: "config" }).catch(() => null);
  const f = res?.ok ? res.data?.automationFlags : null;
  if (!f) {
    const err = $("err");
    err.textContent = res?.error ?? "Could not read flags from the server.";
    err.hidden = false;
    return;
  }
  const sources = Array.isArray(f.tier3Sources) ? f.tier3Sources.map(String) : [];
  set("f-browser", f.browser === "on", f.browser === "on" ? "on" : "off");
  set("f-mode", f.mode === "fill", f.mode === "fill" ? "fill" : "capture");
  set("f-t3", sources.length > 0, sources.join(", ") || "none");
}

function ivStatus(text, ok) {
  const el = $("iv-status");
  el.textContent = text; // textContent: never HTML
  el.className = ok ? "ok" : "err";
}

const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

async function interviewCapture() {
  // opening the popup is the user's gesture: activeTab lets us see this tab's URL and title
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  const site = tab?.url ? interviewSite(tab.url) : null;
  if (!site || tab.id == null) return;
  $("iv").hidden = false;
  const guess = guessCompanyRole(tab.url, tab.title, site.kind);
  $("iv-company").value = guess.company;
  $("iv-role").value = guess.role;

  $("iv-capture").addEventListener("click", async () => {
    const btn = $("iv-capture");
    btn.disabled = true;
    ivStatus("Reading the page…", true);
    try {
      let page;
      try {
        const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractInterviewText, args: [CAPTURE_MAX_CHARS] });
        page = res?.result;
      } catch (e) {
        return ivStatus(`Couldn't read this page: ${e?.message ?? e}`, false);
      }
      if (!page?.text || page.text.length < 40) return ivStatus("Found no interview text on this page. Select the experience and try again.", false);
      let company = $("iv-company").value.trim();
      let role = $("iv-role").value.trim();
      if (!company) {
        const again = guessCompanyRole(tab.url, page.h1 || page.title, site.kind);
        company = again.company;
        role ||= again.role;
        $("iv-company").value = company;
        $("iv-role").value = role;
      }
      if (!company) return ivStatus("Add the company name, then capture.", false);

      ivStatus("Sending to JobFlow…", true);
      const own = $("iv-own").checked;
      const res = await chrome.runtime
        .sendMessage({
          type: "interviewNote",
          body: {
            company,
            ...(role ? { role } : {}),
            text: page.text,
            url: tab.url,
            sourceKind: site.kind,
            excerpt: !!page.excerpt,
            // someone else's experience on this site is "reported"; your own write-up is "user"
            basis: own ? "user" : "reported",
          },
        })
        .catch(() => null);
      if (!res?.ok) return ivStatus(res?.error ?? "Could not reach JobFlow. Is it running?", false);
      const kept = res.data?.kept ?? {};
      const reports = Number(kept.reports) || 0;
      const questions = Number(kept.questions) || 0;
      if (!reports && !questions) {
        const why = res.data?.rejected?.[0]?.reason;
        return ivStatus(`Nothing was kept${why ? `: ${why}` : "."}`, false);
      }
      ivStatus(
        `Kept ${[reports ? plural(reports, "report") : null, questions ? plural(questions, "question") : null].filter(Boolean).join(", ")} for ${company} — private to you.${page.excerpt ? "" : " (Whole page read: select one experience for a cleaner capture.)"}`,
        true,
      );
    } finally {
      btn.disabled = false;
    }
  });
}

async function main() {
  const { serverUrl } = await getSettings(); // normalised http(s) only
  $("app-link").href = serverUrl;
  $("options-link").addEventListener("click", () => chrome.runtime.openOptionsPage());
  await Promise.all([flags(), interviewCapture()]);
}

main();
