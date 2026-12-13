# Use JobFlow from Claude Code and other AI agents (MCP)

`jobflow mcp` runs JobFlow as a [Model Context Protocol](https://modelcontextprotocol.io)
server. Claude Code, Claude Desktop or any other MCP client can then search jobs, read your
ranked feed, look at one role in full, track applications, plan an application and draft
grounded documents through JobFlow, on the same local data as the CLI and the web app.

## Why

Plenty of tools now "score jobs and tailor a résumé" inside an AI agent, usually by having the
agent scrape job boards and improvise. JobFlow's value is the data layer underneath:

- **ATS-first discovery.** Roles come straight from employers' Greenhouse / Lever / Ashby /
  Workable … boards and public feeds, with India coverage built in, not from scraped search
  pages.
- **Freshness.** Re-polling bumps `lastSeen`. Roles a board stops listing are retired, and so
  are links that are definitely gone. The earliest posting date is kept, so a reposted role
  doesn't look new.
- **Honest scores.** Each role gets a 0–100 fit against your profile with flags: stack fit,
  level, red flags, and stated pay vs a labelled estimate. Only two things are hard filters.
  A query is a view, and what it hides is counted.
- **Grounded writing.** Drafts rest on your base résumé, Evidence Bank and declared skills.
  They are rephrased, reordered and trimmed, never extended.

Over MCP an agent queries that layer instead of scraping the web. You still review every
application and submit it yourself.

## Set it up

You need a working checkout (`pnpm install && pnpm -r build`) and, ideally, a profile
(`pnpm jobflow init`, or `pnpm jobflow init --sample` to try the fictional demo persona).
Without a profile everything still works, but jobs come back unscored.

### Claude Code

```bash
claude mcp add --transport stdio jobflow -- node /path/to/jobflow/apps/cli/bin/jobflow.mjs mcp
```

Claude Code's own options go **before** the server name; everything after `--` is the server
command, passed through unchanged. For example, to make it available in every project and use
a different data directory:

```bash
claude mcp add --transport stdio --scope user --env JOBFLOW_DATA_DIR=/path/to/data jobflow \
  -- node /path/to/jobflow/apps/cli/bin/jobflow.mjs mcp
```

(`--scope` is `local` by default, `user` for all your projects, or `project` to share it through
a checked-in `.mcp.json`. Keep another option between `--env` and the name — the CLI otherwise
reads the name as a second `KEY=value`.) If `pnpm` works from any directory on your machine,
`-- pnpm -s --dir /path/to/jobflow jobflow mcp` works too, but the `node …/jobflow.mjs` form is
the most robust: it doesn't depend on the directory the client starts it from, and under
Corepack `pnpm` can refuse to run outside the repo (`ERR_PNPM_BAD_PM_VERSION`) because the repo
pins its pnpm version.

Check it with `claude mcp list`, or `/mcp` inside Claude Code. To share it with a project
instead, add it to `.mcp.json` at the project root (same shape as the Desktop config below).

### Claude Desktop and other MCP clients

Add a server entry to the client's MCP config. For Claude Desktop that is
`claude_desktop_config.json` — open it from **Settings → Developer → Edit Config** (it's
created if missing), or edit it directly:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "jobflow": {
      "command": "node",
      "args": ["/path/to/jobflow/apps/cli/bin/jobflow.mjs", "mcp"],
      "env": { "JOBFLOW_DATA_DIR": "/home/you/.jobflow" }
    }
  }
}
```

Then quit Claude Desktop completely and reopen it. Use absolute paths — clients often start
servers from `/` and don't inherit your shell's `PATH`, so if `node` isn't found, use its full
path (`which node`; nvm installs are a common cause). On Windows, escape backslashes
(`"C:\\Users\\you\\…"`). Server logs: macOS `~/Library/Logs/Claude/mcp-server-jobflow.log`,
Windows `%APPDATA%\Claude\logs\`.

The global flags work in `args` too: `[".../jobflow.mjs", "--data-dir", "/path", "mcp"]`, and
`--store memory` gives you a throwaway session. Your model key is read from the usual places:
`jobflow config set llm.*`, the repo's `.env`, or the data directory's `.env`. It is never
returned by any tool.

### Options

| | |
|---|---|
| `--idle <seconds>` | Release the local database after this many idle seconds (default 20). |
| `--data-dir`, `--store`, `DATABASE_URL` | The same as for every `jobflow` command. |

## The single-writer database

Locally, JobFlow stores data in PGlite, which allows **one writer at a time**. An MCP client
keeps its server process running for as long as the chat is open, so `jobflow mcp` does
**not** hold the database for its whole lifetime:

- the database is opened on the first tool call, calls run one at a time, and it is released
  after 20 s idle. While the agent sits idle you can run `jobflow sync`, `jobflow feed` and so on
  as normal;
- if another process holds the data, typically `jobflow serve` (the web app), the tool
  returns a plain-language error instead of crashing: stop the web app, or wait for the other
  command to finish, then ask again;
- to run the web app and an agent **at the same time**, use Postgres. Set `DATABASE_URL` for
  both (see [self-hosting](self-hosting.md)). Postgres handles concurrent use.

`sync_sources` holds the database for its whole run, a minute or two. Other JobFlow tools wait
for it to finish.

## Reference

### Tools

Every tool returns structured content (with an output schema) plus a short text summary.
Errors come back as tool errors with a hint, never as a crash.

| Tool | What it does | Annotations |
|---|---|---|
| `jobflow_status` | Setup progress (profile? first sync? saved searches? tracked applications? model?) and the one next step. Call it first. | read-only |
| `search_jobs` | Searches live job sources (public ATS boards and feeds, Tier 1–2 only) and scores each result against your profile. `query` accepts the CLI's flag syntax (`"backend engineer" --remote --posted 7d --min-salary "40L INR"`), or use the structured fields (`keywords`, `titles`, `remote`, `locations`, `seniority`, `minSalary`, `postedWithinDays`, `mustSkills`, `presets`, `sources`, `limit`, `ingest`). Returns hidden counts per reason and how many results were hard-excluded. Results not yet in your feed are *transient*: `get_job` can read them, and acting on one saves it. | network |
| `list_jobs` | Your ranked feed: `limit`, `minScore`, `presets` (tags), `savedSearch` (as a view, with hidden counts), `includeApplied` and `diversify`. Before onboarding it is an unscored browse feed. With several base résumés each job carries `bestResume`: the winner, every résumé's score, and the advice `action` (`use_as_is`, `tailor`, `gap` or `close_call`, with the `runnerUp` when two are within 2 points). | read-only |
| `get_job` | One role in full, by id or unique prefix: the description (truncated, and flagged when it is), must-haves, the fit breakdown and notes, red flags, pay (stated vs estimate), freshness, tracker status, drafts, and the apply checklist with a fix for each gap. | read-only |
| `list_saved_searches` | Your saved searches. | read-only |
| `save_search` | Saves a search, or replaces one by `name`, using the same `query` syntax. It then runs on every sync and becomes a feed view. | writes |
| `run_saved_search` | Fetches a saved search's sources into your corpus now, then re-ranks. | writes, network |
| `track_application` | Starts tracking a role or updates it: `status` (saved, drafting, ready, applied, screening, interviewing, offer, rejected, withdrawn, ghosted), `note`, `nextAction` + `due` (YYYY-MM-DD). Only set "applied" when you've sent the application yourself. | writes |
| `list_applications` | Everything you're tracking, with due follow-ups first. | read-only |
| `prepare_application` | The apply plan as a **dry run**: the form URL, which of your stored values would go into which field, the résumé file it would attach (by default the job's winning base résumé), saved answers, and what's missing with the fix. `resume` (a slug from `list_resumes`) picks another base résumé and saves that choice on the application, so `jobflow apply --fill` attaches the same file. When nothing can be attached, `resume.reason` says why. Also returns the command **you** run to pre-fill: `jobflow apply <id> --fill`. Nothing is opened, filled or sent. | writes only when it saves a search result or a `resume` choice |
| `draft_document` | JobFlow's own grounded generators with your configured model. `kind`: `resume` (3 bullet variants + ATS keyword coverage), `resume_md`, `resume_latex`, `cover_letter`, `why_here`, `interesting_problem`, `about_blurb`, `answer` (+ `question`); `base_resume` (a slug) tailors from a given base résumé. Drafts rest on your base résumé, Evidence Bank, knowledge base and declared skills. Without a model, résumés come back as labelled `builtin` templates, and prose kinds return an error saying a model is needed. | writes, model API |
| `list_resumes` | Your base résumés: label, slug, category, whether it's the default, whether it has a file the form-filler can attach, skills count, words and page fit. No résumé text (that's in `jobflow://profile`). | read-only |
| `list_knowledge` | What grounding exists beyond the résumé and Evidence Bank: your [knowledge-base](knowledge-base.md) documents with title, kind (`notes` or `rules`), on/off, tags and size. **No bodies.** With `id` (a job in your corpus), also which rules and note sections a draft for that job would get. | read-only |
| `get_interview_outlook` | The hiring process for a job (`job`) or a company (`company`, plus optional `role`, `level`, `country`): the round sequence with its **basis** (`stated`, `user`, `reported`, `agent`, `first_party` or `guess`) and its sources, other accounts, the online assessment, past questions by round (paraphrased), and what is still unknown. A `guess` is labelled as one in `basisLabel`. Never changes a score. See [Interview research](interview-research.md). | read-only |
| `save_interview_research` | Stores research the agent did with its own browsing (`submission`, optionally `job`). **Every claim needs a source URL**, questions are paraphrased (300 characters at most), write-ups and answers are never copied, and what wasn't found goes under `unknowns` instead of a guess. Returns `kept`, `rejected` (each with a reason) and `unknowns`. Kept items are private to you and labelled "researched (sourced)". It hands research to JobFlow. It sends nothing to an employer. | writes |
| `add_interview_notes` | An interview experience you give the agent: your own loop, or a write-up you're reading (`reported: true` with its `url`). JobFlow keeps the structure (rounds, lengths, short questions), not the text. Uses your model when one is set. | writes, model API |
| `get_prep_plan` | A deterministic prep plan for a job (`job`; optional `budget` 15m–7d or an interview `date` with `hoursPerDay`): per round what it tests, ranked topics with your gaps, practice questions with **outlines, never answers**, stories from your Evidence Bank and notes (unmatched themes are labelled `suggested` slots, never real), likely résumé probes, questions to ask and a schedule. Returns your saved plan and ticks, or a preview it does not save. `markdown: true` gives the full cram sheet. Never changes a score. See [Interview prep plans](interview-prep.md). | read-only |
| `sync_sources` | Discovers + polls your discovery plan, expires what's gone, and re-ranks. It is bounded like `jobflow sync`; `full: true` runs the slow sweep. Sends progress notifications (percent done out of 100, with the step, boards `n/N`, jobs fetched/new and time left); cancelling the request cancels the sync cleanly. Reports `status`, `newPostings` and `newMatches` (score 60+). | writes, network |

### Prompts

| Prompt | Arguments | What it gives the agent |
|---|---|---|
| `tailor_application` | `jobId`, `kind` (default `resume_md`), `question`, `base_resume` | For when the agent writes **with its own model**: JobFlow's `HONEST_VOICE` rules word for word, your candidate material (the base résumé, skills, contact, about), your Evidence Bank, the knowledge-base rules and note sections relevant to the role, the role's description, must-haves, the scorer's fit notes and the résumé advice. The task is to rephrase, reorder and trim your material (never extend it; knowledge-base or evidence work may replace a weaker line), then list the gaps and the source of each line. |
| `triage_jobs` | `count` (default 10), `savedSearch`, `preset` | Your top jobs with their flags, and instructions to explain each fit honestly, recommend which to apply to and why, and stay within what the cards say. |
| `research_interviews` | `company` or `job`, `role`, `level`, `country` | The research brief JobFlow also gives you to copy on the web and in the CLI: find the hiring process, the OA's platform and format, the round sequence, question patterns and past questions, difficulty and timeline, with a URL for every claim, questions paraphrased, nothing copied, and unknowns listed rather than guessed. It ends by asking the agent to call `save_interview_research` and to tell you how solid the findings are. |

### Resources

| URI | What it is |
|---|---|
| `jobflow://profile` | Your profile and Evidence Bank as JSON. It is **sensitive** (contact details, résumé text, salary floor) and its description says so. |
| `jobflow://job/{id}` | One posting, with the same content as `get_job`. The list shows your top 20. |

## Example conversations

**"Find remote backend roles I'd actually get, and explain the gaps."**
The agent calls `search_jobs` with `{"query": "backend engineer --remote --posted 14d"}` and
gets scored results with flags. Some are not in your feed yet. It reads the top few with
`get_job` and explains each one from the card. For example: "The main language is Java,
which you have. It asks for 5+ years and you have 3, so that's a stretch. Pay is JobFlow's estimate, not stated." It
also tells you what the query hid.

**"Tailor my résumé for the Acme Pay role."**
With a model configured, the agent calls `draft_document` with `{"id": "…", "kind":
"resume_md"}` and shows you the draft. Without one, it gets the labelled `builtin` template.
It can then write its own version through the `tailor_application` prompt, under the same
grounding rules, and must list any gaps instead of inventing experience.

**"Which résumé should I send for this one?"**
The agent calls `get_job` and reads `bestResume`: for example `close_call` between `ai`
(81) and `backend` (79), so either is a fair pick. It checks `list_resumes` to see which of
them has a file to attach, and `list_knowledge {"id": "…"}` to see which of your notes a
draft would draw on. If you choose `backend`, it calls `prepare_application` with
`{"id": "…", "resume": "backend"}`, which records the choice and shows the file that will be
attached (or why none can be).

**"What's the interview like at Acme Pay for this backend role?"**
The agent calls `get_interview_outlook` with `{"job": "…"}`. If the answer is a `guess`, it
says so ("typical for product startups, not Acme Pay's own data"). It then follows the
`research_interviews` prompt, reads public pages with its own tools, and calls
`save_interview_research`. The reply lists what was kept and what was rejected (for
example, a question with no source link). The agent tells you what it found, how many sources
back it and how recent they are, and what is still unknown.

**"Track it and remind me to follow up in a week."**
The agent calls `track_application` with `{"id": "…", "nextAction": "follow up", "due":
"2026-12-01"}`. Next time, `jobflow_status` or `list_applications` shows the follow-up as due.
Once you've sent the application, tell the agent and it sets `status: "applied"`.

**"Is it ready to apply?"**
`prepare_application` shows what would be filled and what's missing, such as a PDF résumé.
When you're ready, run `jobflow apply <id> --fill`. It pre-fills the form in a local browser
and stops at the review screen, and you send it yourself.

## Safety

- **JobFlow never submits.** No tool clicks, fills or sends a form. `prepare_application` is a
  dry run, and you run the form-filler yourself (`jobflow apply <id> --fill`), which stops at the
  review screen. A test lists every tool and fails if any name, description or schema
  mentions submitting outside "never submits" wording.
- **Writing is grounded.** `draft_document` uses JobFlow's generators (`HONEST_VOICE`, your
  material, nothing invented). The `tailor_application` prompt gives an agent writing with its
  own model the same rules. Review every line before you use it. `list_knowledge` returns
  titles and sizes only, never the text of your notes.
- **Your data stays local.** The server reads your local store and talks to job boards (and to
  your model provider, if you set one). Your profile and drafts go to whichever model **your
  MCP client** uses, because that is how the agent reads them. Treat `jobflow://profile` as
  personal data. LLM keys and tokens never appear in any output.
- **Interview research is sourced and private.** `save_interview_research` rejects anything
  without a source URL and keeps structure only (no copied write-ups or answers). What it keeps
  is visible only to you, and it never affects a score.
- **Public sources only.** Search and sync reach Tier 1–2 sources only. Logged-in sites
  (LinkedIn, Naukri, Glassdoor) stay with the optional [local agent](local-agent.md).
- **One person.** The server runs as the local default tenant, like the CLI, and never returns
  another tenant's data.

## Roadmap

- **Hosted MCP over HTTP**: the streamable HTTP transport on the multi-user web app, with
  per-user API tokens (like the extension's) and the caller's tenant on every call.
- Tool-level elicitation (for example, confirming before `sync_sources` runs a full sweep), and
  resource subscriptions for "new matches since …".

See also: [CLI reference](../cli.md#jobflow-mcp) · [Applying](apply.md) ·
[LLM providers](llm-providers.md) · [Troubleshooting](troubleshooting.md)
