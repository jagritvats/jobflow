# JobFlow documentation

**Start here:** [Getting started](getting-started.md). It covers cloning, `jobflow init`,
your first sync and search, and the web app.

![The Jobs page](screenshots/jobs.png)

## Guides

| Guide | What it covers |
|---|---|
| [Web app tour](guides/web-app-tour.md) | Every page, with screenshots: Jobs (filters, saved-search tabs, the checklist), the Job page, Tailor, Search, Applications, Profile, Sources, Settings, onboarding; light/dark; mobile |
| [Daily workflow](guides/daily-workflow.md) | The loop end to end in the CLI and the web app: sync → triage → open → tailor → apply → follow up; saved searches; how freshness works |
| [Your résumé & profile](guides/resume-and-profile.md) | Importing a résumé (and what extraction does and doesn't do), the Evidence Bank, preferences, contact details |
| [Several résumés](guides/several-resumes.md) | Base résumés per track (backend, ai, platform…): scoring by the best one, the advice (use as is / tailor / gap / close call), `add` / `import-workspace` / default, tailoring from a base, which file gets attached |
| [Knowledge base](guides/knowledge-base.md) | Long-form notes and wording rules: the import format and front matter, rules vs notes, on/off, preview, how drafts use it and the grounding rule |
| [Interview research](guides/interview-research.md) | The Interview panel on jobs and companies: rounds, the OA, past questions, honest basis labels (stated, your loop, reported, researched, company page, guess); researching with your AI agent (MCP, or copy the prompt and paste the JSON), pasting an experience; the research rules; privacy |
| [Interview prep plans](guides/interview-prep.md) | A deterministic prep plan for a job: per round what it tests, topics ranked by the job × the round × your gaps, practice outlines (never answers), stories from your own material or labelled suggested slots, likely résumé probes, questions to ask, flashcards, and a schedule for your budget or interview date; ticks, Markdown export, CLI and MCP |
| [Feed size & filters](guides/feed-size-and-filters.md) | How many cards a feed page loads (every posting is still scored), the web filters (résumé, advice, pay, currency, company type…), the CLI and MCP equivalents |
| [Search & discovery](guides/search-and-discovery.md) | Live search and its flags, saved searches, discovery presets and preset tags, your own sources, JSON feed mapping, freshness |
| [Applying](guides/apply.md) | Tailoring, the Apply checklist, the form-filler's review gate, tracking, the local agent, the browser extension |
| [The local agent](guides/local-agent.md) | Optional: pre-fill from the web app, and read logged-in sites (Tier 3) in your own browser; setup and caveats |
| [AI agents (MCP)](guides/ai-agents-mcp.md) | Use JobFlow from Claude Code, Claude Desktop or any MCP client: setup, the single-writer note, the tools / prompts / resources, examples, safety |
| [Keyboard shortcuts](guides/keyboard-shortcuts.md) | `j`/`k`/`o`/`t`/`a`/`s`/`x`/`/`/`?` on Jobs, and the keys elsewhere |
| [LLM providers](guides/llm-providers.md) | Optional models, keys, default models, cost control, honesty rules |
| [Videos: transcripts](guides/video-walkthrough.md) | The walkthrough, the trailer, the two video guides (getting started, MCP) and the reels: their narration with chapter times, as a text alternative to the videos |
| [Troubleshooting](guides/troubleshooting.md) | A locked data directory, empty syncs and proxies, working without a model, PDFs that won't parse, Chromium, LaTeX, ports, resetting your data, logs |

## Reference

- [CLI reference](cli.md): every `jobflow` command, flag and exit code
- [Configuration reference](configuration.md): every environment variable
- [Architecture](architecture.md): packages, data flow, the tier boundary

## Running it for others

- [Self-hosting for several people](guides/self-hosting.md): accounts, tokens, hardening, licence obligations

## Project

- [Legal & ethics](legal-and-ethics.md): scraping tiers, terms of service, data
- [Contributor guides](contributing/): adding a job source, presets & discovery, the web UI and design system, CLI conventions, data & migrations, testing, releasing
- [Contributing](../CONTRIBUTING.md) · [Security](../SECURITY.md) · [Code of conduct](../CODE_OF_CONDUCT.md) · [Changelog](../CHANGELOG.md)
- [Internal notes](internal/): product plan, original vision and roadmap, UX audit, publishing checklist
- Screenshots: [`screenshots/`](screenshots/). Regenerate them with `pnpm screenshots` (an offline, fictional demo corpus).
