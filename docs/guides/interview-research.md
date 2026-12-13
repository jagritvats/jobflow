# Interview research

Before an interview you want to know what the loop looks like: how many rounds, whether there's
an online assessment (OA) and on which platform, what each round tests, and which questions
come up. JobFlow keeps that next to the job, says where every piece of it comes from, and
shows what it doesn't know.

Interview research is prep information. It **never changes a job's score and never hides a
job**.

## Where you see it

- **Feed cards** carry a short chip when a process is known, for example
  `~4 rounds · OA → DSA → LLD → HM · guess`. The last word is always the basis (see below). A
  `~` means the count is approximate. Without a `~`, the count comes from the job description
  or your own loop.
- **The job page** has an **Interview** panel. It loads after the rest of the page, so the
  page never waits for it. It shows:
  - the **round timeline**: each round's type, its own label from the source, format,
    length, difficulty, topics, and, for a JD or a company page, the short quote that names
    the round;
  - a **basis badge**, the **sources** (linked) and how recently they were read;
  - an **online assessment** card (platform, length, number of questions, topics) when one of
    the rounds is an OA;
  - **past questions**, grouped by round: the question (paraphrased), its level and format,
    how many reports mention it (`seen ×3`) and a link to the source;
  - **other accounts**: weaker or differently scoped processes we also hold;
  - **still unknown**: what nobody has found yet, in plain words;
  - **Your notes & research**: your own reports and questions (pasted notes, captures, your
    agent's research), each with a **delete** button;
  - **Research more**: the ways to add to it (below).
- **The company page** has the same panel, company-wide.
- **The CLI** has `jobflow interview <job | company>`, and **MCP** has
  `get_interview_outlook`.

## Bases: how JobFlow labels what it knows

Every process and every question carries a basis. When several exist, the strongest one is
shown first and the others are listed under "Other accounts".

| Basis | Badge | What it means |
|---|---|---|
| `stated` | Stated in the JD | The job description itself lists the steps. |
| `user` | Your loop | Your own interviews with this company. |
| `reported` | Reported by N candidates | Other candidates' accounts. Processes change, so check the dates. |
| `agent` | Researched (sourced) | Found by your AI agent. Every claim has a source link. |
| `first_party` | Company's own page | The company's own "how we hire" page. |
| `guess` | Guess — typical for product startups (for example) | **Not company data.** The usual loop for this kind of company and role. |

Every job gets at least a guess, so the panel is never empty. A guess always says it's a guess
and uses the dashed "estimate" style that estimated pay also uses. Research anything that
matters to you, then replace the guess with something sourced.

## Ways to research more

### 1. Your AI agent, over MCP

If you use JobFlow from Claude Code, Claude Desktop or another MCP client
([setup](ai-agents-mcp.md)), ask the agent:

> Research the interview process at Acme Pay for a backend role in India.

The agent uses the `research_interviews` prompt, browses with its own tools, and sends what it
found to `save_interview_research`. JobFlow keeps only what carries a source link and replies
with what it kept and what it rejected, and why. The agent can fix a rejected item and send
it again.

### 2. Copy the prompt, paste the JSON back

This works with any chatbot that can browse.

1. On the job (or company) page, open **Interview → Research more** and press **Copy prompt
   for your AI agent**. Or, in a terminal:
   `jobflow interview prompt 3 | pbcopy` (on Windows: `| clip`).
2. Paste it into the chatbot. It answers with one JSON object.
3. Paste the reply into **Paste the agent's JSON** and press **Import**, or save it and run
   `jobflow interview import reply.json` (`-` reads stdin). A ```` ```json ```` fence or a line
   of prose around the JSON is fine.

The import uses the same checks as the MCP tool, and the result lists every rejected item
with its reason.

### 3. Paste an interview experience

After your own interview, or while reading someone's write-up, paste it into **Paste an
interview experience** (optionally with its link), or:

```bash
jobflow interview note 3 --file my-loop.md                 # your own loop
jobflow interview note "Acme Pay" --text "…" --url https://example.com/acme-pay-loop --reported
```

JobFlow reads the structure from it (rounds, lengths, short paraphrased questions) and keeps
**that**, not the text. With a model configured ([LLM providers](llm-providers.md)) the model
reads it. Without one, a built-in reader does. Your own loop is labelled "Your loop". Someone
else's write-up is labelled "reported".

### 4. Capture it from the page you're reading (browser extension)

On an interview-experience page on **AmbitionBox, Glassdoor, GeeksforGeeks or LeetCode
Discuss**, open the JobFlow extension's popup. It shows **Capture this interview**, with the
company and role filled in from the page when it can tell (edit them if they're wrong).

1. If the page lists several experiences, **select the one you want** first. Otherwise the
   whole visible page is read as one.
2. Press **Capture this interview**.

The extension reads the visible text of that one tab, trims it and caps it at 20,000
characters, and sends it, with the page link, the site and the company and role, to your
JobFlow app (the same notes route as option 3). The app keeps only the structure, labelled
**reported** (someone else's experience) with the page as its source, private to you. Tick
**This is my own interview** when it's your own write-up, and it's labelled "Your loop"
instead.

It runs only when you click, and only on the page in front of you: the extension uses
`activeTab` + `scripting`, so it needs no standing permission for these sites, and it never
crawls, schedules or opens pages on its own. Set the app's address (and an API token, when
login is on) in the extension's options.

### 5. The company's own hiring page

Many companies publish a "how we hire" page. Give JobFlow its link: on the **company page**,
**Interview → Research more → The company's own hiring page**, or:

```bash
jobflow interview fetch https://acme.example/careers/how-we-hire --company "Acme Pay"
```

JobFlow fetches the page once (through its guarded fetcher: no private addresses, a size cap,
a timeout), reads the steps it lists the same way it reads a job description's process, and
keeps them labelled **from the company's hiring page**, with the page as the source. If the
page doesn't describe its steps clearly, nothing is kept and it says so.

- A page on the **company's own domain** is public data, so it's **shared** like a JD-stated
  process. A page anywhere else rests on your word and stays **private** to you.
- **AmbitionBox, Glassdoor, LinkedIn and Naukri are refused**, before any request and also
  behind a redirect: JobFlow never fetches those sites from the server. Capture them with the
  extension instead (option 4).
- Candidate write-up sites (GeeksforGeeks, LeetCode, Reddit, Blind) aren't the company's page:
  add those as someone else's experience (option 3 with `--reported`, or option 4).

## The research rules

These rules are written into the prompt and enforced on import (MCP, web and CLI alike):

- **Every claim needs a source URL.** A round, report or question without one is rejected.
- **Paraphrase questions** in your own words, at most 300 characters.
- **Never copy** write-ups, reviews or anyone's answers. Only the structure is kept: round
  types, lengths, OA platform, topics, dates and short questions.
- **List unknowns instead of guessing.** They show up under "Still unknown".
- Date what you can: when a report's loop happened and when each source was read.

## The JSON shape

The prompt carries the exact shape (`INTERVIEW_RESEARCH_JSON_SHAPE` in `@jobflow/core`), so
you never have to write it by hand. A short, fictional example:

```json
{
  "company": "Acme Pay",
  "role": "Backend Engineer",
  "level": "mid",
  "country": "IN",
  "summary": "An online test, two technical rounds and a hiring-manager chat, over about three weeks.",
  "process": {
    "rounds": [
      { "type": "online_assessment", "durationMin": 90, "platform": "HackerRank", "questionCount": 3 },
      { "type": "dsa", "durationMin": 60 },
      { "type": "lld", "durationMin": 60 },
      { "type": "hiring_manager", "durationMin": 45 }
    ],
    "timelineWeeks": 3,
    "sources": [{ "kind": "web", "url": "https://example.com/acme-pay-backend-interview", "fetchedAt": "2026-11-30" }]
  },
  "questions": [
    {
      "roundType": "dsa",
      "text": "Merge overlapping time intervals and return the merged list.",
      "format": "coding",
      "level": "core",
      "sources": [{ "kind": "web", "url": "https://example.com/acme-pay-backend-interview" }]
    }
  ],
  "unknowns": ["the OA's passing score", "whether there is a bar-raiser round"]
}
```

Round types: `recruiter_screen`, `resume_walkthrough`, `online_assessment`, `dsa`,
`machine_coding`, `lld`, `system_design`, `ai_system_design`, `ai_assisted_coding`,
`take_home`, `pair_programming`, `domain_deep_dive`, `project_deep_dive`, `behavioral`,
`hiring_manager`, `founder_cto`, `bar_raiser`, `hr_offer`, `presentation`,
`reference_check`, `other`.

## Privacy

- **Your research stays private to you**: your own loops, your agent's research and anything
  you paste. On a shared JobFlow instance no other user sees it.
- **Processes stated in a job description are shared**, like the postings themselves. They are
  public information. So is a company's hiring page on its own domain.
- **Delete your own items** from **Your notes & research** in the Interview panel, with the
  **delete** button next to a question, the **Undo** after an import, or
  `jobflow interview rm question|report <id>` (the CLI lists your items and their ids under
  "yours"). Shared data can't be deleted this way.
- **Tier-3 sites aren't scraped.** JobFlow never fetches AmbitionBox, Glassdoor, LinkedIn or
  Naukri from the server and doesn't crawl them on a schedule. The only way their interview
  pages reach JobFlow is you capturing a page you're viewing with the extension, and then only
  its structure is kept. Your agent may read them with its own tools, under the rules above.
  JobFlow's own collection stays within the [tier boundary](../legal-and-ethics.md).

## CLI

```bash
jobflow interview 3                                  # the outlook for row 3 of the last listing
jobflow interview "Acme Pay" --role backend --country IN
jobflow interview 3 --json                           # the whole outlook as JSON (ids included)
jobflow interview prompt 3                           # the research prompt, raw, for piping
jobflow interview import reply.json [--job 3]        # or: … | jobflow interview import -
jobflow interview note 3 --file my-loop.md [--reported --url …]
jobflow interview fetch https://acme.example/how-we-hire --company "Acme Pay"
jobflow interview rm question 0b5c…                  # a full id (listed under "yours")
```

A job reference is a row number, an id or an id prefix, as for every command. Anything else is
read as a company name. See the [CLI reference](../cli.md#jobflow-interview).

See also: [AI agents (MCP)](ai-agents-mcp.md) · [Applying](apply.md) ·
[Legal & ethics](../legal-and-ethics.md)
