# Several résumés

If you apply across more than one track (say backend roles, applied-AI roles and platform
roles), one résumé that tries to cover all of them reads as a muddy average. JobFlow lets you
keep several **base résumés**, scores every job against each one, and tells you which to
send, whether to tailor it, and when two are about equal.

You don't need this to use JobFlow. With no base résumés, jobs are scored against your
profile's résumé exactly as before.

- [Adding base résumés](#adding-base-résumés)
- [How scoring by the best résumé works](#how-scoring-by-the-best-résumé-works)
- [The advice: use as is, tailor, gap, close call](#the-advice-use-as-is-tailor-gap-close-call)
- [Tailoring from a base résumé](#tailoring-from-a-base-résumé)
- [Which file gets attached](#which-file-gets-attached)
- [In the web app and for AI agents](#in-the-web-app-and-for-ai-agents)

## Adding base résumés

Each base résumé has a short **slug** (`backend`, `ai`, `platform`), a display name, a
category, and optionally the role types it targets.

```bash
pnpm jobflow resumes add ./cv-backend.pdf --as backend --name "Backend Systems" --default
pnpm jobflow resumes add ./cv-ai.pdf --as ai --name "Applied AI" --category ai --roles data_ml,backend
pnpm jobflow resumes add ./cv-platform.docx --as platform --rerank
```

`add` and `import` are the same command. It reads PDF, DOCX, LaTeX (`.tex`), Markdown and
plain text, extracts the text and skills, and keeps the file itself (that's what gets
attached to a form later). Options: `--as <slug>`, `--name`, `--category`
(`backend ai startup platform frontend fullstack data mobile custom`), `--roles <csv>`,
`--default`, and `--rerank` to re-score your feed straight away (otherwise run
`jobflow rank`).

If you keep your résumés in a Resume Workspace, import its `seed.json` export in one go:

```bash
pnpm jobflow resumes import-workspace ./seed.json --rerank            # base résumés only
pnpm jobflow resumes import-workspace ./seed.json --include-company   # also company-specific ones
```

A workspace import brings in the text (and LaTeX source), not a PDF, so those résumés have no
file to attach until you make one (see [Which file gets attached](#which-file-gets-attached)).

Manage them:

```bash
pnpm jobflow resumes                 # list: slug, name, category, default, words / page fit, skills, source
pnpm jobflow resumes show ai         # metadata, skills, the one-page lint, a text preview
pnpm jobflow resumes default ai      # make "ai" the default
pnpm jobflow resumes rm platform     # delete (another one becomes the default if needed)
```

**The default** is the one used when nothing else decides: tailoring when a job has no
winning résumé, and the file to attach when no résumé was chosen or recommended.

## How scoring by the best résumé works

For every job, JobFlow runs the normal scorer once per base résumé. Each run uses **that
résumé's** skills, target role types and text (its embedding). Your global preferences stay
the same for all of them: salary floor, home country and markets, remote regions,
relocation, seniority.

- The job's score is the **best** résumé's score, and that résumé is the job's winner (the
  card says `best: ai`). Your feed is ranked by that score.
- Every résumé's own score is kept, so you can see how close the others came:
  `jobflow show 3` prints `Best: ai · 81 (backend 78, platform 64)`.
- When two résumés are within 2 points, a small tie-break may decide between them using the
  role itself (an LLM/ML title leans to an `ai` résumé, an infrastructure title to
  `platform`, a startup board to `startup`). It only ever breaks a near-tie; it never
  overrides a real difference.

Adding résumés never hides a job and never lowers one: it can only find a better fit.

## The advice: use as is, tailor, gap, close call

Each scored job also gets one line of advice about the winning résumé. The values, in the
order JobFlow checks them:

| Advice | What it means | What to do |
|---|---|---|
| `gap` | The job asks for must-have skills that appear **nowhere** in your material (no résumé, Evidence Bank entry, knowledge-base note or declared skill). | Decide whether to apply anyway. Tailoring won't add them: nothing is invented. The summary still names what tailoring *could* add. |
| `tailor` | The winning résumé leaves out skills the job asks for that you **do** show elsewhere: another résumé, your Evidence Bank or your knowledge base. | Tailor from the winner: `jobflow tailor 3 --kind resume-md`. It can pull that work in, in your own words. |
| `close_call` | The runner-up résumé scores within 2 points of the winner. | Either is a fair pick. The card says `close call: ai or backend`; send the one that reads closer to the role. |
| `use_as_is` | The winner already covers the job's core skills. | Apply with it as it is. |

The advice is only advice: it never changes a score or hides a job. Filter by it:

```bash
pnpm jobflow feed --advice use_as_is      # ready to send now
pnpm jobflow feed --advice close_call     # two résumés about equal
pnpm jobflow feed --resume ai             # only jobs the "ai" résumé won
```

`jobflow show <job>` prints the winner, every résumé's score, the advice, what tailoring can
pull in (`pull in`) and what's missing from all your material (`missing`).

## Tailoring from a base résumé

Tailoring starts from the job's winning résumé (else your default). Pick another with
`--base`:

```bash
pnpm jobflow tailor 3 --kind resume-md               # from the winner
pnpm jobflow tailor 3 --kind resume-latex --base ai  # from "ai", LaTeX in, LaTeX out
```

A tailored draft is grounded in that base résumé plus your Evidence Bank, your
[knowledge base](knowledge-base.md) and your declared skills. It may rephrase, reorder and
trim, and swap in your own knowledge-base or evidence work for weaker lines; it never adds
anything you haven't done. Drafts are cached per base résumé, so a `backend` draft and an
`ai` draft for the same job don't overwrite each other. Each résumé draft comes with a lint
readout: word count and one-page fit, long bullets, and the job's keyword coverage.

## Which file gets attached

`jobflow apply`, the form-filler and the local agent all use one rule to pick the file, so
the dry run shows exactly what `--fill` will attach:

1. this application's **tailored PDF** (from `jobflow tailor <job> --pdf`), if there is one;
2. otherwise the **chosen** base résumé: the one you picked for this application
   (`--resume`), else the job's winning résumé;
3. if nothing was chosen or recommended: your default résumé's file, then your profile's
   résumé path or upload.

If a chosen résumé (or the tailored PDF) has **no file**, JobFlow attaches nothing and says
why, for example that a workspace-imported résumé has text but no file. It never quietly
swaps in a different résumé's PDF: a backend PDF sent to an AI role is worse than an empty
upload field you fill yourself at review.

Choose the résumé for one application:

```bash
pnpm jobflow apply 3 --resume backend      # dry run with backend's file; remembered for this application
pnpm jobflow track add 3 --resume backend  # or record it when you start tracking
```

The choice is saved on the application, so a later `jobflow apply 3 --fill` (or the web
app's Apply checklist) attaches the same file. Forms want a PDF or Word file; a `.tex`,
`.md` or `.txt` file is flagged before filling, with the fix.

## In the web app and for AI agents

- **Web app**: Profile → **Base résumés** adds, imports, sets the default and removes them.
  The Jobs filters have a **best résumé** group and an **apply readiness** group (the advice
  values), and the Job page shows every résumé's score. See
  [Feed size and filters](feed-size-and-filters.md).
- **MCP**: `list_resumes` lists them (label, slug, default, has a file, skills count),
  `list_jobs` / `get_job` return `bestResume` with the advice (including `close_call` and the
  runner-up), and `prepare_application` takes `resume` (a slug). See
  [AI agents (MCP)](ai-agents-mcp.md).

See also: [Your résumé & profile](resume-and-profile.md) · [Knowledge base](knowledge-base.md) ·
[Applying](apply.md) · [CLI reference](../cli.md#jobflow-resumes)
