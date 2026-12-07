# The knowledge base

A one-page résumé leaves most of your work out. The **knowledge base** holds the rest, in
your own words: the full story of each job, side projects, research, talks, an answer bank,
and the wording rules you want every draft to follow. When JobFlow drafts a résumé, a cover
letter or an answer, it gives the model the parts of your knowledge base that bear on that
job, alongside your base résumé and Evidence Bank.

- [What goes in it](#what-goes-in-it)
- [Importing: the file format](#importing-the-file-format)
- [Notes vs rules](#notes-vs-rules)
- [On and off, and the other commands](#on-and-off-and-the-other-commands)
- [Preview: what a job's drafts get](#preview-what-a-jobs-drafts-get)
- [How drafts use it, and the grounding rule](#how-drafts-use-it-and-the-grounding-rule)

## What goes in it

Anything true about you that you'd want a draft to be able to draw on. For example
(fictional):

- `experience.md`: each role in full, with the projects, numbers and context that didn't fit
  on the page;
- `projects.md`: side projects and open-source work;
- `answers.md`: answers you've written before ("a hard bug you fixed", "why this field");
- `voice.md`: your wording rules ("plain verbs, no superlatives, metric first").

Keep each topic under its own `## heading`: drafts get the relevant **sections**, not whole
files.

## Importing: the file format

Plain Markdown (`.md`, `.markdown`) or text (`.txt`). Import files, or a folder of them:

```bash
pnpm jobflow kb import ./notes                  # every .md / .txt in the folder
pnpm jobflow kb import ./experience.md ./projects.md
pnpm jobflow kb import ./voice.md --rules       # wording rules
pnpm jobflow kb import ./drafts --off --tags wip  # keep them, but not in drafts yet
```

`kb add` is the same command. Re-importing a file with the same name **updates** that
document in place instead of adding a copy, so you can edit your notes in your own editor
and import again.

A file may start with optional front matter:

```markdown
---
title: Example Corp — payments platform (2022–2025)
tags: backend, payments
kind: notes
enabled: true
---

## Ledger rewrite
Moved the ledger from nightly batch jobs to an event stream on Kafka and PostgreSQL.
Idempotent writes keyed on the payment id; reconciliation dropped from hours to minutes.

## On-call
Led the incident review rotation for a team of six. Wrote the runbook template we still use.
```

| Key | Meaning | Default |
|---|---|---|
| `title` | The document's title. | The first `# heading` (which then leaves the body), else the file name. |
| `tags` | Comma-separated (or `[a, b]`). `--tags` on the command line adds more. | none |
| `kind` | `notes` or `rules`. `--rules` on the command line sets `rules`. | `notes` |
| `enabled` | `false` / `no` / `off` / `0` keeps it out of drafts. `--off` does the same. | `true` |

The same parser reads files in the CLI, the web app (Profile → **Knowledge base**) and any
other import, so a file means the same thing everywhere.

## Notes vs rules

- **Notes** are material. Each draft gets the note sections most relevant to its job (see
  below). A draft may draw on them, in your words.
- **Rules** are how to write, not what to say: "never use 'passionate'", "British spelling",
  "lead with the result". Every draft gets every enabled rules document **whole**, follows
  them, and never quotes them. Rules have a budget of about 6,000 characters in all; a rules
  document that doesn't fit is left out whole (half a rulebook reads as the whole one) and
  `kb preview` warns you, so shorten or merge them.

```bash
pnpm jobflow kb rules 3          # make document 3 a rules document
pnpm jobflow kb rules 3 --notes  # back to notes
```

## On and off, and the other commands

```bash
pnpm jobflow kb                 # list: title, rules / off, size, id; and how many are used in drafts
pnpm jobflow kb show 2          # print one (by its number in the list, or an id prefix)
pnpm jobflow kb off 2           # keep it, but stop using it in drafts
pnpm jobflow kb on 2            # use it again
pnpm jobflow kb rm 2            # delete it
```

`off` is for material you want to keep but not use yet: a private note, a draft you're
still checking, an old role you'd rather not bring up.

Changing the knowledge base makes earlier drafts read as **stale**; regenerate one with
`jobflow tailor <job> --force`.

## Preview: what a job's drafts get

```bash
pnpm jobflow kb preview 3
```

prints the rules a draft for job 3 would follow, and the note sections it would get (each
with its document, heading and the opening words), plus any rules left out for size. The web
app shows the same thing on the Job page, and AI agents get it from the MCP
`list_knowledge` tool with a job id.

How sections are picked: every enabled note is split into heading-scoped sections of about
900 characters (a paragraph is never split). A section scores 3 for each skill the job asks
for that it names, and 1 for each word of the job title it uses. The best sections go in,
up to about 6,000 characters, in the order they appear in your notes. The selection is
deterministic: the same notes and the same job always give the same sections.

## How drafts use it, and the grounding rule

JobFlow's one hard rule for writing is that everything rests on **your own material**: your
base résumé, your Evidence Bank, your knowledge base and your declared skills. A draft may
rephrase, reorder and trim that material. It may not extend it.

The knowledge base widens what "your material" covers. A tailored résumé may **swap in**
work from your knowledge base or Evidence Bank for a weaker line on the base résumé: if the
job is about event streaming and your notes describe the Kafka ledger rewrite, that project
can replace a less relevant bullet. What a tailor may **never** do is invent: no skill,
employer, number or project that isn't in your material, and no name-dropping of tools or
people you don't mention. A skill the job wants that appears nowhere in your material is a
gap, and the résumé advice says so (`gap`) instead of papering over it.

This applies to every path: JobFlow's own drafts (`jobflow tailor`, the web app's Tailor,
MCP `draft_document`) and the MCP `tailor_application` prompt for an agent writing with its
own model. Review every line before you use it.

See also: [Several résumés](several-resumes.md) · [Your résumé & profile](resume-and-profile.md) ·
[Applying](apply.md) · [CLI reference](../cli.md#jobflow-kb)
