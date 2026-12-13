# Changelog

All notable changes to JobFlow are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- **Interview research**: every job and company page has an Interview panel: the round
  timeline (type, length, difficulty, topics), the online assessment, past questions by round
  (paraphrased, with how often each was seen and a source link), and what's still unknown.
  Every process names its basis: stated in the JD, your own loop, reported by candidates,
  researched by your agent (sourced), the company's own page, or a labelled guess (the typical
  loop for this kind of company). Feed cards show a chip like `~4 rounds · OA → DSA → LLD → HM ·
  guess`. Research more with your own AI agent: over MCP (`research_interviews` prompt →
  `save_interview_research`), or copy the prompt and paste its JSON back. Or paste an
  interview experience. Anything without a source URL is rejected, with the reason. Your
  research stays private to you; JD-stated processes are shared. `jobflow interview <job |
  company>`, `interview prompt | import | note | rm`; MCP `get_interview_outlook`,
  `save_interview_research`, `add_interview_notes`. It never affects a score or a filter.
  Guide: [Interview research](docs/guides/interview-research.md).
- **Capture this interview** (browser extension 0.3.0): on an AmbitionBox, Glassdoor,
  GeeksforGeeks or LeetCode Discuss interview page, the popup offers to capture the experience
  you're viewing (select one if the page lists several). It runs only when you click, reads
  only that tab (`activeTab` + `scripting`, no new host permissions), and sends the text to
  your JobFlow app's notes route, which keeps only the structure, labelled "reported" with
  the page link and site, private to you. Tick "This is my own interview" for your own write-up.
- **A company's own hiring page**: `jobflow interview fetch <url> --company <name>`, or the
  company page's Interview → Research more, reads a public "how we hire" page and keeps the
  steps it lists, labelled "from the company's hiring page" with the page as the source.
  Shared when the page is on the company's own domain, private otherwise. AmbitionBox,
  Glassdoor, LinkedIn and Naukri are refused (also behind a redirect); candidate write-up
  sites point you to `interview note --reported`.
- **Your notes & research**: the Interview panel (job and company pages) lists your own
  reports and questions with a delete button; `jobflow interview <job|company>` lists them
  under "yours" with their ids. The outlook carries them as `own`.
- **Interview prep plans**: a job page's **Build prep plan →** (`/prep/<job>`), `jobflow prep
  <job> [--budget 15m|1h|4h|1d|3d|7d | --date YYYY-MM-DD] [--export md]` and the read-only MCP
  tool `get_prep_plan`. The plan is built deterministically and offline from the interview
  outlook, the job's skills and must-haves, the résumé that won the job, your Evidence Bank,
  knowledge base and résumé advice. For each round it gives:
  - what the round tests and who runs it;
  - topics ranked by what the job wants × the round × your gap, with skeleton concept cards;
  - practice questions with outlines, never answers, putting questions asked before first;
  - stories from your own material, or labelled suggested slots that are never presented as
    real;
  - likely résumé probes with a defence from your material;
  - questions to ask;
  - flashcards;
  - a schedule fitted to the budget, with due dates for an interview date.

  Tick items as you go; ticks survive a rebuild. Export the plan as a Markdown cram sheet.
  Stored per job (`prep_plan`, `prep_item`, migration 0027), private to you. It never affects
  a score. Guide: [Interview prep plans](docs/guides/interview-prep.md).
- **Knowledge base**: keep long-form notes about yourself (the full story behind each job,
  projects, research, an answer bank, positioning) and your wording rules. `jobflow kb import`
  takes Markdown files or folders (front matter: `title`, `tags`, `kind: rules`,
  `enabled: false`); re-importing a file updates it in place. Every draft (résumé LaTeX /
  Markdown / bullets, cover letter, answers, and the MCP `tailor_application` prompt) gets the
  chunks relevant to its job plus your wording rules, sent whole. `jobflow kb preview <job>`
  shows what a job's draft will get. `jobflow kb on|off|rules|rm` manages documents.
- **Tailoring can bring work in**: a tailored résumé may add a bullet or project from your
  knowledge base or Evidence Bank where it fits the role better, dropping weaker lines so the
  page doesn't grow. Only what your material states, numbers as written. Drafts made before
  this read as stale (prompt version 3).
- **Feed size**: Settings → Feed, or `jobflow config set feed.size 300`, sets how many
  top-ranked roles the Jobs page lists (10–500, default 80). Every posting is still scored.
- **Several résumés**: keep a résumé per angle (backend, startup, AI, infra…). Every job is
  scored against each one and ranked by the best; the card says which résumé fits best and
  whether to send it as it is, tailor it (the job wants things your other material shows), or
  treat it as a gap. Web Profile → Résumés, `jobflow resumes list|show|import --as|default|rm`,
  `jobflow resumes import-workspace` for a Resume Workspace export, `feed --resume/--advice`,
  `tailor --base`, and `bestResume` / `recommendedResume` in the MCP tools.
- **Close call** advice when two résumés score within 2 points; a must-have skill that none
  of your material shows is always a gap. Applications remember which résumé you applied
  with (web picker, `apply/track --resume`), and the apply plan and local agent attach that
  résumé's file or say why they can't — never a different one. Tailored drafts are kept per
  base résumé (migration 0025). Rename and edit résumés on the web. MCP `list_resumes`.
- **Knowledge base on the web**: Profile → Knowledge base (import, paste, edit, on/off,
  rules/notes) and "what will a draft for this job get?" on the job page. MCP `list_knowledge`.
- **Load more** on the feed (`offset` paging); "ranked" counts are true totals, not capped at 1000.
- Guides: several résumés, knowledge base, feed size and filters.
- **Résumé lint**: tailored drafts report one-page fit, over-long bullets and JD keyword
  coverage (web Tailor, `jobflow tailor`, MCP).
- **Feed filters**: minimum pay, pay currency, stated pay only, hide unpriced roles, by résumé,
  by advice, startup vs corporate; kept in the URL. The feed renders 40 cards at a time.
- **Salary lookups**: each card and job links to Google, Levels.fyi and AmbitionBox/Glassdoor
  searches for the role at your experience.
- **Startup or corporate** badge on cards and jobs.
- **Apply directly**: Apply opens the posting, and "mark applied" (key `a`) tracks it.
- **VC and startup boards**: Consider, Getro and YC (Work at a Startup) portfolios, wired into
  the india, us and global-remote presets; ATS links found on them are added as company boards.
- **Stated pay from the source**: about 20 adapters read structured salary fields
  (Greenhouse pay transparency, Lever, Ashby, Rippling, Zoho, JSON-LD, RSS `<salary>`…).

### Changed
- **Salary estimates**: employer pay tiers, confidence calibrated per scope, a euro-zone EU
  market, remote pricing, and Levels.fyi role pages; benchmarks refresh daily. The pay parse
  ignores "$500k ARR"-style figures and no longer scales hourly INR into lakhs
  (`SALARY_PARSE_VERSION` 2: syncs re-parse once).
- **Lighter reads**: counts use count queries, and match lists no longer carry embeddings.
  A sync's pay-estimate step reads the posting table once instead of up to five times, and
  id lookups and rechecks no longer load every posting.
- **Much less memory on large corpora**: syncs, ranking, pay estimates and the browse feed
  no longer load every posting with its description and embedding (about 280 MB at 18k
  postings, several times per sync). Passes that need the whole corpus hold a light summary
  of each posting. The rest read postings in batches (`iterateActivePostings`), and dedup
  fetches embeddings only for the few postings it compares. Results are unchanged.
- **`jobflow serve` runs the production server**: it builds the web app once, then runs
  `next start`. `--dev` keeps the old dev server, and `--rebuild` rebuilds after an update.
  The server's heap is capped (2048 MB by default; `--max-heap` or `JOBFLOW_MAX_HEAP_MB`,
  `0` for none).
- **Interview round names** come from one place (`ROUND_LABEL` / `ROUND_SHORT` /
  `BASIS_LABEL` in `@jobflow/core`), so the web, the CLI and MCP say the same thing: e.g. "DSA
  / coding" and "HLD" on cards everywhere. A company's hiring page no longer counts as a
  candidate report.

### Fixed
- **Next dev reloads** no longer lose the local database: the lock recognises its own process
  and the web app keeps one repository per process.

## [0.2.0] — 2026-11-19

### Added
- **Three appearance styles**: Settings → Appearance switches the whole web app between
  **Editorial** (the new default: warm paper, serif headings, big score numerals), **Classic**
  (the earlier neutral design: Inter type, an indigo accent) and **Spark** (bold and
  colourful, score rings, a "today" summary). Each comes in light and dark, is remembered per
  browser and applies before the page draws.
- **Sync progress you can see**: the web header shows when the last sync ran and the next one
  is due; while a sync runs it opens a panel with the phase, boards done of total, boards in
  flight, new / updated / gone postings, plain-language errors, time left and a cancel button.
  Sources shows how each source did on the last run and the recent runs. When a run ends,
  Jobs offers "N new matches" instead of reshuffling the list. `jobflow sync` draws the same
  progress in the terminal (Ctrl-C cancels cleanly; `--json` streams progress lines on
  stderr), the MCP `sync_sources` tool sends progress notifications, and runs are kept in a
  run history (worker and cron runs included).
- **Demo mode covers sync and search**: with `JOBFLOW_DEMO_DATA=1` a sync "fetches" the
  fictional demo boards with real progress, and a search asks them, so the whole app can be
  shown without touching the network (`JOBFLOW_DEMO_SYNC_PACE` sets the pace).
- **A logo and app icons**: the mark (a J and a full stop on a tile: JobFlow stops, you act)
  in the header of every style, a favicon (`/favicon.ico` no longer 404s), an SVG icon that
  follows light/dark, an Apple touch icon, a web manifest with PWA icons, extension icons, and
  an Open Graph image. The logo files, posters, share images and a brand sheet live in
  [`brand/`](brand/README.md) (artwork CC BY 4.0), built from scripts with fictional data only.
- **"Also posted for …"**: a role a company posts once per country (same title, level and
  JD, separate reqs) is one card — the sibling that scores best for you — listing where else
  it is posted, each one a click (or `jobflow show <id>`) away. Scores are unchanged and the
  folded count is reported in the web feed, `jobflow feed` and the MCP `list_jobs` result.
- **`data_analytics` role type** for analyst, BI and analytics-engineering roles ("Data
  Analyst", "Analytics Engineer", "BI Developer", "Product Analyst"), selectable in setup,
  the profile and `--roles data_analytics` (alias `analytics`). A profile targeting `data_ml`
  alone keeps covering analytics roles.
- **More skills recognised**: SQL, Excel, Tableau, Power BI, Looker, pandas, NumPy, dbt,
  statistics, A/B testing, R, SAS, Vue, Nuxt, Angular, Svelte, Next.js, CSS, HTML, Sass, Jest,
  Cypress, Playwright, webpack, Storybook, Figma, Swift, SwiftUI, Objective-C, Dart / Flutter
  and C — in JDs and in your imported résumé (only what the file names).
- **Salary units and currencies**: pay is read with its period (per year, month, week, day or
  hour — "LPA", "p.a.", "/mo", "pm", "monatlich", "/hr", "an hour", "day rate"…), its basis
  (base, OTE, total comp) and any equity on top, in 30+ currencies (₹/Rs/INR, lakh and crore,
  €, £, CHF, kr, zł, ¥, R$, MX$, AED, …). A bare "$" follows the posting's country (CA$, A$,
  NZ$, S$, HK$, MX$), and outside the US it is never trusted enough to hide a job. Cards show
  the posting's own figure first, then your currency: "₹30L–45L / yr (≈ $32k–48k)",
  "€5,500–6,500 / mo (≈ €66k–78k / yr)", "$50–70 / hr (≈ $104k–146k / yr, annualised from
  hourly)".
- **"Show pay in" setting**: web Settings → Pay display, or `jobflow config set
  display.currency USD` and `display.payPeriod month`. Defaults to your home country's
  currency, per year.
- **Exchange rates**: a dated table of ECB reference rates ships with JobFlow; syncs refresh it
  from the free ECB feed when reachable (`JOBFLOW_FX_REFRESH=0` turns that off). The salary
  floor, `--min-salary`, the salary score and the new `--sort pay` compare in one currency.
- **MCP server for AI agents**: `jobflow mcp` (new package `@jobflow/mcp`) serves JobFlow
  over the Model Context Protocol on stdio, for Claude Code, Claude Desktop or any MCP client.
  Tools: `jobflow_status`, `search_jobs`, `list_jobs`, `get_job`, saved searches,
  `track_application` / `list_applications`, `prepare_application` (a dry-run apply plan plus
  the `jobflow apply <id> --fill` command; nothing is filled or sent), `draft_document`
  (grounded generators) and `sync_sources`. Prompts: `tailor_application` (the HONEST_VOICE
  rules and your own material, for agents writing with their own model) and `triage_jobs`.
  Resources: `jobflow://profile`, `jobflow://job/{id}`. The local database is opened per call
  and released after 20 s idle, so the CLI and web app keep working. See
  `docs/guides/ai-agents-mcp.md`.
- **New job sources**: company boards on Recruitee, Personio, Teamtailor, BambooHR and
  Breezy (detected from a careers URL, each with a per-job liveness check), and the Remote OK
  and Jobicy remote boards (links go back to their listings, as their terms require).
- **`canada` discovery preset**: 43 employers hiring in Canada plus Canada-eligible remote
  roles and Canadian aggregators. Onboarding suggests it for a Canadian home country.
- **Remote OK and Jobicy in the presets**: `global-remote.remoteok`, and Jobicy by region in
  `global-remote`, `us`, `eu-uk` and `canada` (new feed ids; `india` is unchanged).
- **Optional `HIMALAYAS_API_KEY`**: Himalayas works without a key, but keyless callers share
  one allowance and busy servers get 429s. A free key gives your account 60/min, 10,000/day.
- **Liveness checks** for Ashby and Himalayas postings (a definitive 404/410 retires a role).

### Changed
- **Fonts are bundled**: the web app's five typefaces (OFL) ship in `apps/web/app/fonts/`
  instead of being fetched from Google at build time, so the web app builds offline.
- **CI runs the real-browser never-submits test**: Chromium is installed in CI, and the test
  fails rather than skips there when no browser can launch. CI also runs the video tests and
  a Node 20 leg; the minimum Node version is now 20.11.
- **Company level ladders** read conservatively: "Engineer 5", "Data Scientist II", L8+,
  "E5" / "IC4" beside a role noun, SMTS / LMTS / PMTS. A bare "Member of Technical Staff" no
  longer reads as a staff-level role. A level the source states wins over a code the title
  only implies. The mappings are in `docs/architecture.md`.
- **Preset tags (#india, #us, …) follow where a role is workable**: a US-only remote role
  found by an India feed, or an India-list employer's US office, no longer carries `#india`.
- **Stored postings re-read on the next sync** (normalize version 3): JDs saved with HTML
  markup or entities are cleaned, titles' entities decoded, and role type, level, skills and
  years asked re-derived — no re-poll needed.
- **Salary floor across currencies**: a posting stated in another currency is now compared
  after conversion. It is hidden or excluded only when it stays below the line after the
  rate's margin of error (3% plus 1% per month of rate age); hourly, daily and weekly rates
  never decide alone. Converted pay counts a little less in the score.
- **Estimates on cards**: a low-confidence or very wide estimate shows as one rough figure
  ("rough est. ~₹17L / yr") instead of a precise-looking range; a range whose ends are equal
  prints one value; a stated currency that doesn't match the job's location is flagged.
- **`--min-salary` and filters** accept the same amounts as postings ("40L INR", "$120k",
  "5000 EUR/mo").
- Stored salaries are re-parsed once on your next sync (no re-poll needed).
- **Bigger, verified presets.** Every non-India seed now carries a board URL checked live
  with at least one role in the preset's markets. Seeds: `us` 47 → 130, `eu-uk` 27 → 133,
  `global-remote` 24 → 31, `india` 230 → 239 (dead and India-less boards dropped, 18
  employers added). See `docs/internal/PRESET_COVERAGE.md`.
- Jobicy is polled at most once an hour per search, enforced by the adapter (its terms).
- Postings from staffing agencies are recognised by more names ("… Consultancy", hiring
  brands) and JD wording ("on behalf of our client", C2C, third-party payroll), and lose
  trust accordingly.
- **Sync polls every board that is due**, most overdue first (daily boards about once a
  day, weekly ones once a week), within a time budget (`JOBFLOW_SYNC_MINUTES`; 5 min, 10 in
  the worker). Before, a fixed 25 boards per sync left a 240-board registry re-polled only
  every 5–10 days. A new install's first sync still stops at 25 boards and the web app
  catches up every quarter-hour. `JOBFLOW_SYNC_MAX_BOARDS` / `jobflow sync --max-boards N`
  cap a run; `--full` now really polls every due board.
- **No single company fills the feed**: at most 3 of its jobs in any 20 cards, the rest
  further down. Scores are unchanged and nothing is hidden. Turn it off with
  `jobflow feed --no-diversify`, the web "score order only" chip, or MCP
  `list_jobs diversify:false`.
- **Salary confidence** is calibrated per market *and* role family, so higher confidence
  again means smaller error (backtest median error by band 39/20/15/10%, was 40/19/21/10%).
- **Match quality**: duplicate detection no longer merges different roles at the same
  company (hidden as duplicates 43–45% → 5–9%); skills match whole words; experience
  requirements ignore employer-age sentences; better title, location (+35 countries) and
  monthly salary parsing; a role's stack note says "direct match" only when you own its
  primary language. See `docs/internal/DISCOVERY_AUDIT.md`.
- **Locations with several places** ("Hybrid - Austin, TX; London, United Kingdom",
  Workday's joined locations) count in every country they name, for preset tags, market
  matching, search place filters and the visa discount. The impossible-location rule fires
  only when none of them is workable.
- **European places in local spellings** (München, Köln, Deutschland, Wien, Zürich, Genève,
  Bruxelles, Warszawa, Praha, Lisboa, København…) are recognised, ignoring accents.
- **Country-only remote**: "Remote - Canada" / "Remote (Brazil)" are a new `country_only`
  remote region, open when the country is your home or a market and down-weighted
  otherwise. New "one country only" filter chip; cards say "Remote · Canada only".
- Every source's postings get the staffing-agency flag at ingest (Naukri's own flag still
  wins); employers mentioning "our clients" or "manpower" are no longer misread as agencies.
- **More locations understood**: comma-separated place lists ("London, Berlin") count every
  country while "City, State" stays one place; European postings name their country
  ("Germany", not "Europe"); HR-system country codes, US state codes, "U.S." and "Home
  based" (remote) are read. Unplaced postings fell from 4.1% to 2.5%.
- Duplicate detection and salary estimates consider every country a posting names; a posting
  that states its pay currency is priced in that country.
- **Stored postings re-parse automatically** once after an upgrade (on the next sync), and
  `jobflow renormalize` runs it by hand.
- Cutshort's "hiring for a client" marks a posting as from a recruiter.
- **New design system**: tokens with one action colour and fixed semantic colours,
  light/dark/system themes at WCAG AA in every style, a shared navigation shell, responsive
  down to 375px with a filter drawer, and accessibility passes (skip link, focus rings,
  labels, live regions). Its first look ("calm ledger") is now the Classic style. See
  `docs/internal/DESIGN.md`.
- **Journeys rebuilt**: navigation is Jobs · Search · Applications · Profile · Sources ·
  Settings; a new **Job page** per role (fit, description, drafts, an apply checklist with a
  fix for each gap, open / pre-fill / mark applied); a get-started checklist; saved-search
  tabs; filters always report what they hid; keyboard shortcuts on Jobs; Profile split from
  Settings. `/searches` and `/discovery` redirect. See `docs/internal/UX_AUDIT.md`.
- **CLI**: `jobflow` with no arguments shows your status and next step; `init --yes`
  refuses an empty profile; `apply` marks a job ready only when nothing is missing; clearer
  help, hints and errors.
- **The web app saves by default**: it shares the CLI's durable store in `~/.jobflow`
  instead of an in-memory fallback, and keeps the feed synced on a schedule while open.

### Fixed
- **Role types**: an assistant, administrator, support or success role is no longer filed as
  platform or backend engineering because its title names a developer platform; "Developer
  Advocate" and similar are no longer in the software-engineer salary family.
- **Stack notes**: a domain ("fintech") is never listed as a skill "new to you"; iOS roles
  name Swift / Objective-C instead of "no languages we recognise"; a Next.js role is no
  longer read as plain React; skills typed before the dictionary knew them count.
- **Résumé import** found 1 skill in a fictional analyst's résumé and 4 in a frontend
  developer's; now 9 and 12 ("Next.js", "Vue.js" were read as JavaScript).
- **Locations**: multi-word cities are kept whole ("San Francisco Bay Area", not "San";
  "Remote (United States)" has no city "United"); a remote list of countries reaching beyond
  Europe is "those countries only", not "Europe only".
- **Feed cards read the same, plainly, everywhere**: one location line built once for the
  web, `jobflow feed`/`show` and the MCP tools — remote roles always say where they can be done
  from ("Remote · worldwide", "Remote · APAC", "Remote · Canada only"), onsite/hybrid roles
  name the real country ("Hybrid · München, Germany", not "München, Europe"), other offices are
  shown ("Onsite · Bengaluru, India + Singapore"; every place on the Job page), and no more
  "Canada, Canada", "Poland, Europe" or "GURGAON". Company names drop legal-form noise
  ("… Pvt. Ltd.", ", Inc.").
- **Fit notes name the right language**: the "main language" now comes from the title or the
  most-mentioned language in the posting, not the first one in the skill dictionary (a
  Go/Python role was "Primary language java"). Notes are plain ("Main language Go — you have
  it. You have Kafka; new to you: Kubernetes.") with no ramp-time guesses or internal ids;
  level notes too ("Senior role; you're mid-level — a common step up"). Must-haves you lack are
  one flag, skipping ones a close language covers. Declared skills the dictionary doesn't know
  ("SQL", "Tableau") count when a posting names them.
- **Ranking a skeptical user would trust**: role-type fit is directional (a frontend
  developer's data, ML and SRE roles no longer score like a backend developer's); data and
  analytics titles count for someone targeting data roles; a req open for months is
  down-weighted (soft, ×0.95–0.85 past 60 days, still flagged); unpaid/volunteer roles and
  freelance marketplaces are flagged; a staffing-agency post always says so on the card
  (badge in the web app and CLI, `agency` in MCP), however many other flags it has.
- **Company spread no longer buries strong jobs**: a company's 4th role at 87 used to land
  below a 42; held-back cards now come back as soon as the next card would score more than 12
  points less, and the company's last card says "+N more at … further down".
- **Job descriptions without markup**: Greenhouse's entity-escaped HTML and numeric entities
  ("C&#43;&#43;", "3&#43; years") are decoded, so the Job page shows text and the parsers see
  C++ and "3+ years". Amazon titles no longer repeat team names; Remote OK titles are decoded.
- **Region-neutral "workable"**: the India-only `indiaWorkable` card field is replaced by
  `workable` (your home country, markets and remote regions); `/api/postings?workable=1`
  (`?india=1` still accepted).
- **Staleness**: a board list cut at a page cap (Amazon, SmartRecruiters, Eightfold, Oracle,
  Jibe, TalentBrew) is marked partial, so a role past the cap is never retired as closed.
- **Eightfold** waits out 429 bursts instead of losing the whole list (Microsoft: 0 → ~200
  India roles per poll).
- **Workday** skips redacted list rows instead of failing the whole board (Mastercard, PwC,
  HPE, Citi: 0 → 160–400 India roles each), and a malformed answer can no longer throw.
- **Greenhouse** reads `offices[]` when a board gives a work mode ("Hybrid") as the
  location: Cloudflare's roles now count in their markets (US 0 → 278, UK/EU 1 → 88).
- **Duplicates**: Workable rows repeated per city fold into one posting with every city;
  Hirist and Qualcomm (Eightfold) no longer return the same job twice in one fetch.
- **HN "Who is hiring"**: job seekers' self-posts are no longer ingested as jobs.
- **Web**: the onboarding wizard and the Search preset chips list every preset (they showed
  only the original four), and a Canadian home country no longer defaults to `us`.
- Re-polling a posting refreshes its duplicate key; a duplicate pointer can be cleared.
- Worker one-shot commands (`salary`, `salary-backtest`, …) exit when done instead of
  hanging.
- Finishing onboarding during the first background sync no longer leaves the feed unranked.
- Search before onboarding no longer makes fit claims about an empty profile.
- `jobflow doctor` reports a reachable job board as "reachable" instead of the bare API
  root's 404; only a connection error fails the network check.
- `.env.example` no longer claims `JOBFLOW_PUBLIC_URL` sets links or the cookie scope: it is
  the share-image base URL, and an `https://` value marks the session cookie Secure.

### Security
- **Next.js 14.2.21 → 15.5.29** (and React 18 → 19), fixing every critical and high Next.js
  advisory, including the middleware authorization bypass and the image-optimizer remote code
  execution. The image optimizer is also switched off (the app never used `next/image`), and
  Next's bundled PostCSS is overridden to a patched 8.5.x.

### Docs
- Rewritten CONTRIBUTING.md and new contributor guides in `docs/contributing/`.
- Screenshots regenerated in the Editorial style (light is the main set, `*-dark.png` and
  `styles-*` / `classic-*` the variants), with CLI screenshots from fictional data.
- Launch videos (a narrated walkthrough, a trailer, two short guides and three vertical
  reels), all on fictional demo data, built reproducibly by `pnpm video`
  (`scripts/video/README.md`); transcripts with chapter times are in
  `docs/guides/video-walkthrough.md`.

## [0.1.0] — 2026-11-18

The first public release: a local-first job search engine with honest match cards, grounded
tailoring and an autofill that always stops at a human review gate.

### Finding jobs
- **ATS-first discovery**: Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Workday,
  Eightfold, Oracle HCM, Amazon, Jobvite, Rippling, Kula, Keka, Zoho Recruit, Freshteam and
  more, polled concurrently with per-host politeness; an ATS detector resolves company names
  and careers URLs to boards.
- **Discovery presets** — India, Global remote, United States, Europe & UK — switch on any
  combination; each preset's feeds can be turned off individually.
- **Your own sources** on top of the presets: companies, CSV company lists, RSS/Atom and JSON
  feeds (with field mapping), Telegram channels, HN "Who is hiring" threads. User-supplied
  URLs are SSRF-guarded.
- **Live search** (`jobflow search`, `/searches`): asks search-capable boards now and scores
  every result against your profile; `--remote`, `--loc`, `--seniority`, `--min-salary`,
  `--posted`, `--must`/`--nice`, `--preset` (preset tags) and more. Filters are views — they
  hide only known values, report what they hid, and never change a score.
- **Saved searches** that run on every sync and can be used as feed views.
- Freshness: idempotent upserts, earliest-seen publish dates, staleness only from complete
  board fetches, per-job liveness checks, feed TTLs.

### Honest recommendations
- Match cards: score, why it fits, stack distance with an honest ramp note, seniority and
  experience gap, stated pay vs. clearly marked estimates, source trust, red flags (e.g. a
  "remote" role that is US-only), preset tags.
- Only two hard exclusions (a confidently stated salary below your floor; an impossible
  location); everything else is a weighted signal. Region-neutral: home country and markets
  drive location scoring.
- Salary estimates with confidence from posted ranges, Adzuna and levels.fyi (attributed).

### Your profile
- **Résumé import** from PDF, DOCX, LaTeX, Markdown, text, JSON Resume and LinkedIn data
  exports. Extraction copies spans from your file; optional model-assisted extraction is
  filtered so nothing absent from the source survives. You review everything before it's
  saved.
- **Evidence Bank** of citeable claims; onboarding in the web app (`/onboarding`) or
  `jobflow init`; a fictional sample persona for trying it out.

### Applying
- **Grounded tailoring**: résumé variants, LaTeX/Markdown rewrites (preamble kept
  byte-for-byte) with PDF compile, cover letters and application answers — only from your
  résumé, evidence and declared skills. Without a model, documents fall back to labelled
  built-in templates and prose refuses.
- **Autofill to a review gate**: `jobflow apply --fill` / the local agent fill Greenhouse,
  Lever, Ashby, Workable and Workday forms (generic map elsewhere), attach your résumé, and
  stop. There is no submit option or code path; a real-browser test asserts zero submissions.
- Application tracker with statuses, next actions and a don't-double-apply guard.

### Interfaces
- **`jobflow` CLI** (local-first, zero setup): init, profile, evidence, config, search,
  searches, discovery, sync, rank, feed, show, tailor, apply, track, doctor, serve, demo.
  Durable storage in `~/.jobflow` (PGlite — Postgres in WASM).
- **Web app**: ranked feed, search, discovery settings, onboarding, tailoring editor with PDF
  preview, pipeline, company pages, settings.
- **Worker** for scheduled discover → poll → rank; **local agent** for logged-in (Tier-3)
  sites on your own machine; **MV3 browser extension** with an inline match panel.
- Optional multi-user hosting mode (`JOBFLOW_AUTH=password`): accounts, sessions, scoped API
  tokens, per-user data and LLM keys (encrypted at rest with `JOBFLOW_SECRET_KEY`).

### LLM providers
- Anthropic, OpenAI, xAI (Grok) or OpenAI-compatible gateways — all optional; offline `echo`
  by default. Keys are write-only in the UI and redacted from errors and logs.

### Project
- Licensed under the **GNU AGPL-3.0-only**; the web app links to its source (§13).
- Docs: getting started, CLI reference, guides, configuration, architecture, legal & ethics.
- CI: build, typecheck, ~650 offline tests, plus personal-data and tenant-isolation guards.

[Unreleased]: https://github.com/jagritvats/jobflow/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/jagritvats/jobflow/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/jagritvats/jobflow/releases/tag/v0.1.0
