# Feed size and filters

Your feed is every posting in your corpus, scored against your profile and listed best
first. Two separate things decide what you see: the **feed size** (how many cards one page
loads) and **filters** (which of those cards are shown). Neither changes a score, and
neither stops a posting from being scored.

- [Feed size](#feed-size)
- [Filters in the web app](#filters-in-the-web-app)
- [Filters in the CLI](#filters-in-the-cli)
- [Filters for AI agents](#filters-for-ai-agents)
- [What is never a filter](#what-is-never-a-filter)

## Feed size

The web app's Jobs page loads your top **80** cards by default. Change it to anything from
10 to 500:

```bash
pnpm jobflow config set feed.size 150
pnpm jobflow config get feed.size
pnpm jobflow config unset feed.size      # back to 80
```

or in the web app under Settings → **Feed**.

- It is a page size, not a cut-off: **every** posting in your corpus is still scored and
  ranked; the feed size only decides how many of the best are loaded at once.
- The page renders progressively (40 cards at a time as you scroll), so a large size stays
  quick to open.
- The web filters work on the cards that were loaded. If a narrow filter (one résumé, a high
  minimum pay) leaves too few, raise the feed size.
- `jobflow feed` takes its own count (`-n`, default 20, up to 500), and MCP `list_jobs` its
  own `limit`; the setting is for the web page.

The company spread still applies at any size: no single company takes more than 3 of any 20
cards in a row (the rest follow further down, scores unchanged). "Score order only" under
Filters → order (`--no-diversify` in the CLI) turns it off.

## Filters in the web app

The Jobs page's **Filters** rail. Each group only offers the choices that would hide
something in *your* jobs, and shows a count per choice.

| Group | What it keeps |
|---|---|
| min score | Jobs scoring at least this. |
| best résumé | Jobs a given base résumé won (see [Several résumés](several-resumes.md)). |
| apply readiness | By résumé advice: `use as is`, `tailor`, `gap`, `close call`. |
| min pay | Jobs whose pay reaches this annual minimum (the currency button switches the slider between your currencies). Unpriced jobs stay shown unless you hide them. |
| stated pay only / hide unpriced | Only jobs whose posting **states** pay (hides estimates and unpriced jobs) / hide jobs with neither stated pay nor an estimate. |
| pay currency | USD, INR or other. |
| company type | Startup or corporate. |
| preset | Discovery-preset tags: `#india`, `#us`, `#eu-uk`, `#global-remote`. |
| role type, work mode, remote from | Role archetype; remote / hybrid / onsite; the regions a remote role may be done from. |
| hide | Not workable for you, "remote" that is really US-only, staffing agencies, IT-services employers. |
| source trust | A minimum trust level for the source. |
| order | "score order only" turns off the company spread. |

The pay, currency, stated-only, résumé, advice and company-type filters live in the page
address (`?minPay=…&payCur=USD&stated=1&priced=1&cur=USD,INR&res=ai&act=close_call&co=startup`),
so a filtered view can be bookmarked or shared with yourself. Saved searches work as tabs
above the list; what a saved search hides is counted per reason.

Pay comparisons go through one rule everywhere: a job passes a minimum when its **upper**
band reaches it, converted at a dated exchange rate, and estimates are labelled as estimates.

## Filters in the CLI

```bash
pnpm jobflow feed -n 50                    # how many (default 20)
pnpm jobflow feed --min-score 70
pnpm jobflow feed --preset india           # or --tag; several: us,eu-uk
pnpm jobflow feed --resume ai              # jobs the "ai" base résumé won
pnpm jobflow feed --advice close_call      # use_as_is | tailor | gap | close_call
pnpm jobflow feed --search go-remote       # through a saved search (hidden counts printed)
pnpm jobflow feed --no-diversify           # strictly by score
pnpm jobflow feed --format table
```

The company spread runs on what the filters leave, so "at most 3 per 20" holds for the page
you're shown.

## Filters for AI agents

MCP `list_jobs` takes `limit` (up to 100), `minScore`, `presets`, `savedSearch` (as a view,
with hidden counts), `includeApplied` and `diversify`. Every job it returns carries
`bestResume` with the per-résumé scores and the advice, so an agent can narrow by résumé or
advice itself. See [AI agents (MCP)](ai-agents-mcp.md).

## What is never a filter

Almost nothing hides a job on its own. Stack, seniority and location are weighted parts of
the score with honest flags on the card, not gates. The only two exclusions JobFlow applies
by itself are pay stated clearly below your salary floor and a location you can't work from
(onsite abroad with no sponsorship and relocation off, or a remote role explicitly limited to
a region outside yours). Everything on this page is a view you chose: clear it and the jobs
are back, with the same scores.

See also: [Daily workflow](daily-workflow.md) · [Search & discovery](search-and-discovery.md) ·
[Several résumés](several-resumes.md) · [CLI reference](../cli.md#jobflow-feed--jobflow-show)
