# Interview prep plans

[Interview research](interview-research.md) tells you what a job's loop looks like. A **prep
plan** turns that into what to do with the time you have: for each round, what it tests, who
runs it, which topics matter most for *you*, what to practise, which of your stories to have
ready, which résumé claims will be probed, and a schedule that fits your budget.

The plan is built **deterministically and offline** from data you already have. It uses no
model, makes no network calls and costs nothing. Rebuilding it with the same inputs gives the
same plan.

Prep is information only. It **never changes a job's score and never hides a job**.

## Where you see it

- **Web:** on a job page, under the Interview panel, click **Build prep plan →**. The page is
  `/prep/<job id>`.
- **CLI:** `jobflow prep <job>`. See [below](#cli).
- **AI agents:** the read-only MCP tool `get_prep_plan`. See [AI agents (MCP)](ai-agents-mcp.md).

## What goes into it

| Input | Where it comes from |
| --- | --- |
| The loop | The job's [interview outlook](interview-research.md): the best-supported process (stated, your loop, reported, researched, company page, or a labelled guess) and past questions by round |
| What the job wants | The posting's skills and its must-haves |
| What you have | The résumé that scored best for this job (with several résumés), else your default; your Evidence Bank; your [knowledge base](knowledge-base.md); your declared skills |
| Your gaps | The job's résumé advice: skills it wants that your résumé doesn't show |
| Your time | A budget: `15m`, `1h`, `4h` (the default), `1d`, `3d`, `7d`, or an interview date |
| The track | `trad`, `startup` or `ai`, chosen from the company type and the role. It shifts emphasis slightly, e.g. towards machine coding and ownership at startups. |

## What's in a plan

**Per round:**

- **What it tests and who runs it.** For example, a hiring-manager round looks at ownership,
  judgement and how you work with people, and the lens says what that interviewer listens for.
- **Topics, ranked.** Each topic is scored as *how much the job wants it* × *how squarely
  this round tests it* × *your gap*:
  - **gap**: the job asks for it and your material doesn't show it;
  - **thin**: you mention it, but lightly;
  - **refresher**: you clearly have it;
  - **practise**: no signal either way.

  Must-haves you lack always land in the first tier. Each topic opens a **concept card**: a
  one-line summary, the terms to know, common pitfalls and a way to practise. The cards are
  skeletons with no links. Read them, then go to your own material.
- **Practice.** Questions asked before (from the outlook's question bank) come first, marked
  `asked before` or `asked 3×`. Generic drills fill the rest. Every card has an **outline**: the
  steps to work through, such as clarifying the requirements and stating the complexity. It
  never gives a model answer.
- **Stories** for the behavioural themes this round probes (conflict, failure, ownership,
  ambiguity, impact, why this role…):
  - **from your material**: matched from your Evidence Bank or a knowledge-base note, laid out
    as STAR, with what to check before telling it;
  - **suggested slot**: nothing in your material matched. The plan gives you a prompt to find
    a real story. **A suggested slot is never presented as something that happened.**

**For the whole loop:**

- **Likely probes on your résumé:**
  - metrics an interviewer will ask you to back up;
  - "I led / I owned" claims;
  - short finished tenures;
  - skills the job wants that your résumé only mentions lightly.

  Each comes with the probe, the risk and a defence drawn from your own material. It never
  supplies facts you haven't given.
- **Questions to ask**, one set for each kind of interviewer in the loop.
- **Flashcards**: concept one-liners and pitfalls, plus drills on the red flags.

## The schedule

The plan lists every item. The schedule picks what fits the budget:

| Budget | What you get |
| --- | --- |
| `15m`, `1h` | One session, at **skim** depth: tier-1 items only, in short versions |
| `4h` | One session, tier 1 and 2 |
| `1d`, `3d`, `7d` | A day-by-day plan: learning on the early days, review on the last day (flashcards, red flags, your stories, your questions) |
| Interview date | A day for each day from today until the day before the interview, at 2 hours a day unless you change it. If the interview is today, you get one short skim session. |

Each round gets time in proportion to its weight in the loop. Anything that doesn't fit is
listed under **If time allows**. With a date budget, each item gets a due date.

## Ticking items off

On the web page, each scheduled item has a checkbox. In the CLI, use `--done`, `--skip` or
`--todo` with the item ids shown next to each item, for example `concept:hld.caching`. Your ticks
are private to you.

The plan **rebuilds itself** when one of its inputs changes. That can be new interview research,
a new Evidence Bank item, an edited résumé, a different budget, or a new version of the plan
builder. **Ticks survive a rebuild** for every item that is still in the plan, so changing your
budget never loses your progress.

## Markdown export

**Download Markdown** on the web, or `jobflow prep <job> --export md`, writes the whole plan as
one cram sheet: the schedule as a checklist (your ticks included), each round, the résumé
probes, the concept cards, questions to ask and the flashcards. It's handy to print or carry
into a notes app.

## CLI

```bash
pnpm jobflow prep 3                          # the plan for row 3 of the last listing (4 hours by default)
pnpm jobflow prep 3 --budget 1h              # just the essentials
pnpm jobflow prep 3 --date 2026-12-20        # day by day until the interview (--hours 3 for 3 h/day)
pnpm jobflow prep 3 --export md -o prep.md   # the full cram sheet
pnpm jobflow prep 3 --done concept:hld.caching question:gen:dsa.dp
pnpm jobflow --json prep 3                   # the full plan as JSON
```

The budget you pick is remembered for later runs. Add `--rebuild` to rebuild even if nothing
changed.

## Honesty rules

- **Outlines, not answers.** Practice cards say how to work a problem, never what to say.
- **Grounded.** Stories and defences come only from your résumé, Evidence Bank and knowledge
  base. When nothing fits, you get a clearly marked **suggested slot**, never an invented story.
- **The basis is shown.** If the loop is a guess (the typical loop for this kind of company),
  the plan says so at the top. A guessed loop makes a less precise plan, so add [interview
  research](interview-research.md) to sharpen it.
- **No effect on scores.** Prep never touches a job's score or the feed.
