import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { GetPromptResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { projectProfileForResume, type Resume } from "@jobflow/core";
import { HONEST_VOICE, candidateBlock, evidenceBlock, jdBlock, knowledgeBlock } from "@jobflow/llm";
import { isOnboarded, loadProfile } from "@jobflow/pipeline";
import { draftKnowledge, findSearch, getFeed, interviewResearchPromptFor, listResumes, resolveResumeVariant } from "@jobflow/service";
import { jobLines, summarize } from "./dto.js";
import { ToolError, findPosting, type TransientResults } from "./refs.js";
import type { JobflowMcpContext } from "./server.js";

/**
 * MCP prompts. `tailor_application` is how invariant #3 reaches an agent that writes with
 * ITS OWN model: the prompt carries JobFlow's HONEST_VOICE rules verbatim, the candidate's
 * own material (base résumé, declared skills, Evidence Bank) and the role's requirements,
 * so the client model rephrases / reorders / trims the candidate's material and never
 * extends it — the same contract JobFlow's own generators run under.
 */

export const TAILOR_KINDS = ["resume_md", "resume_latex", "resume", "cover_letter", "why_here", "interesting_problem", "about_blurb", "answer"] as const;
type TailorKind = (typeof TAILOR_KINDS)[number];

const TASK: Record<TailorKind, string> = {
  resume_md:
    "Write a one-page Markdown résumé for this role. Reorder sections and bullets so the most relevant material comes first; trim what doesn't help this role. Keep every employer, title, date and number exactly as given.",
  resume_latex:
    "Rewrite ONLY the body of the candidate's LaTeX résumé (between \\begin{document} and \\end{document}) for this role — reorder, rephrase and trim; keep the preamble byte-for-byte and keep it compiling. If there is no LaTeX source below, write Markdown instead and say so.",
  resume:
    "Write three variants of 3–5 résumé bullets each — Startup (ownership, speed, shipped impact), Enterprise (scale, reliability, rigor), Product (users, outcomes) — then list which of the role's keywords the material does NOT cover.",
  cover_letter:
    "Write a short cover letter (under 250 words): why this role, and the two or three most relevant things the candidate has actually done. No flattery of the company beyond what the candidate's own note or material says.",
  why_here: 'Answer "Why do you want to work here?" in 80–150 words, from what the candidate\'s material and the job description actually support.',
  interesting_problem: "Describe one interesting problem the candidate solved, and how — chosen from their material for relevance to this role. 120–200 words.",
  about_blurb: 'Write a short "about me" (60–100 words) for this application.',
  answer: "Answer the application question below in the candidate's voice, 60–200 words.",
};

const LABEL: Record<TailorKind, string> = {
  resume_md: "Markdown résumé",
  resume_latex: "LaTeX résumé",
  resume: "résumé bullet variants",
  cover_letter: "cover letter",
  why_here: '"why here" answer',
  interesting_problem: '"interesting problem" answer',
  about_blurb: '"about me"',
  answer: "application answer",
};

export function registerPrompts(server: McpServer, ctx: JobflowMcpContext, transient: TransientResults): void {
  server.registerPrompt(
    "tailor_application",
    {
      title: "Tailor an application (grounded)",
      description:
        "Write a résumé / cover letter / answer for one job with YOUR model, under JobFlow's grounding rules: the HONEST_VOICE rules, the candidate's own material (base résumé, skills, Evidence Bank, knowledge base) and the role's requirements. Rephrase, reorder and trim the candidate's material — never extend it.",
      argsSchema: {
        jobId: z.string().describe("posting id (or unique prefix) from list_jobs / search_jobs"),
        kind: z.string().optional().describe(`one of: ${TAILOR_KINDS.join(", ")} (default resume_md)`),
        base_resume: z.string().optional().describe("optional base résumé slug or id (defaults to the job's winning résumé, else default résumé)"),
        question: z.string().optional().describe("for kind=answer: the application question"),
      },
    },
    async (args): Promise<GetPromptResult> => {
      const kind = (args.kind?.trim().toLowerCase().replace(/-/g, "_") || "resume_md") as TailorKind;
      if (!TAILOR_KINDS.includes(kind)) throw new ToolError(`unknown kind "${args.kind}" — use one of: ${TAILOR_KINDS.join(", ")}`);
      if (kind === "answer" && !args.question?.trim()) throw new ToolError('kind "answer" needs the question argument.');
      return ctx.withRepo(async (repo) => {
        const profile = await loadProfile(repo, ctx.tenantId);
        if (!isOnboarded(profile)) throw new ToolError("The user's profile isn't set up — there is no material to ground anything in. They run `jobflow init` first.");
        const { posting } = await findPosting(repo, ctx.tenantId, transient, args.jobId);
        const [evidence, allKnowledge, matchList, resumes] = await Promise.all([
          repo.listEvidence(ctx.tenantId),
          repo.listKnowledge(ctx.tenantId),
          repo.listMatchesForPostings(ctx.tenantId, [posting.id]).catch(() => []),
          listResumes(repo, ctx.tenantId),
        ]);
        const knowledge = draftKnowledge(allKnowledge, posting, kind === "answer" ? (args.question ?? "") : "");
        const match = matchList[0] ?? null;
        let baseResume: Resume | null = null;
        if (args.base_resume?.trim()) {
          baseResume = await resolveResumeVariant(repo, ctx.tenantId, args.base_resume);
          if (!baseResume) throw new ToolError(`No base résumé matches "${args.base_resume}".`, "See the user's base résumés with list_resumes.");
        } else if (resumes.length) {
          baseResume =
            (match?.resumeId ? resumes.find((r) => r.id === match.resumeId) : undefined) ??
            resumes.find((r) => r.isDefault) ??
            resumes[0] ??
            null;
        }
        const effectiveProfile = baseResume ? projectProfileForResume(profile, baseResume) : profile;
        const must = posting.requirements.filter((r) => r.strength === "must_have").map((r) => r.skill);
        const nice = posting.requirements.filter((r) => r.strength !== "must_have").map((r) => r.skill);
        const notes = [
          match?.resumeAdvice?.summary ? `- résumé advice: ${match.resumeAdvice.summary}` : null,
          match?.resumeAdvice?.addableSkills.length ? `- skills you can pull in from other résumés/evidence/KB: ${match.resumeAdvice.addableSkills.join(", ")}` : null,
          match?.resumeAdvice?.missingSkills.length ? `- genuine gaps (not in candidate's material — do not claim): ${match.resumeAdvice.missingSkills.join(", ")}` : null,
          match?.stackNote ? `- stack fit: ${match.stackNote}` : null,
          match?.levelNote ? `- level: ${match.levelNote}` : null,
          ...(match?.redFlags ?? []).map((f) => `- watch: ${f}`),
        ].filter(Boolean);
        const latex = kind === "resume_latex" && effectiveProfile.resumeLatex.trim() ? `\nTHE CANDIDATE'S LATEX RÉSUMÉ (rewrite only its body):\n${effectiveProfile.resumeLatex.slice(0, 20_000)}\n` : "";

        const text = [
          `You are drafting a ${LABEL[kind]} for the candidate below, for the role below. Write it yourself, but follow JobFlow's grounding rules exactly — they are the same rules JobFlow's own generators run under.`,
          "",
          "RULES (apply to every line you write):",
          HONEST_VOICE,
          "- Your job is to rephrase, reorder and trim the candidate's own material — never to extend it. You may bring in work from their KNOWLEDGE BASE or EVIDENCE BANK that fits the role better, under the job or project it belongs to, dropping weaker lines so the length doesn't grow. If the role asks for something the material doesn't show, do not claim it: list it under \"Gaps\" after the draft.",
          "- Use only the material below. Don't add anything you know or assume about the candidate or the company from elsewhere.",
          "",
          baseResume ? `BASE RÉSUMÉ SELECTED: ${baseResume.name} (slug: ${baseResume.slug}, category: ${baseResume.category})` : "",
          candidateBlock(effectiveProfile) || "CANDIDATE MATERIAL: (none — say so instead of writing anything)",
          "",
          "EVIDENCE BANK (extra project detail — citeable as [E1], [E2], …):",
          evidenceBlock(evidence),
          knowledgeBlock(knowledge),
          latex,
          jdBlock(posting),
          must.length ? `MUST-HAVES: ${must.join(", ")}` : "",
          nice.length ? `NICE-TO-HAVES: ${nice.join(", ")}` : "",
          notes.length ? `JOBFLOW'S FIT NOTES (from its scorer — use them to decide emphasis and to name gaps honestly):\n${notes.join("\n")}` : "",
          "",
          `TASK: ${TASK[kind]}`,
          kind === "answer" ? `QUESTION: ${args.question!.trim()}` : "",
          "",
          "After the draft, add two short lists: (1) Gaps — requirements the material does not support (don't paper over them); (2) Sources — for each section or bullet, the material it rests on ([E#], \"base résumé\" or \"declared skills\").",
          "The candidate reviews every line before using it. JobFlow never submits applications; when they're ready, they run `jobflow apply " + posting.id + " --fill`, review the form and send it themselves.",
        ]
          .filter((l) => l !== "")
          .join("\n");
        return {
          description: `Grounded ${LABEL[kind]} for ${posting.title} · ${posting.companyName}`,
          messages: [{ role: "user", content: { type: "text", text } }],
        };
      });
    },
  );

  server.registerPrompt(
    "triage_jobs",
    {
      title: "Triage my top jobs",
      description:
        "Walk the user's top N jobs (optionally through a saved search or preset tag): explain each fit honestly from JobFlow's own flags, and recommend which to apply to first and why.",
      argsSchema: {
        count: z.string().optional().describe("how many jobs (default 10, max 30)"),
        savedSearch: z.string().optional().describe("view the feed through this saved search"),
        preset: z.string().optional().describe("only roles tagged with this preset (india, us, eu-uk, global-remote)"),
      },
    },
    async (args): Promise<GetPromptResult> => {
      const n = Math.max(1, Math.min(30, Number(args.count) || 10));
      return ctx.withRepo(async (repo) => {
        const presets = args.preset ? [args.preset.trim().toLowerCase()] : [];
        let view: unknown = null;
        if (args.savedSearch) {
          const s = await findSearch(repo, ctx.tenantId, args.savedSearch);
          if (!s) throw new ToolError(`No saved search "${args.savedSearch}".`);
          view = presets.length ? { ...s.query, presets } : s.id;
        } else if (presets.length) view = { presets };
        const data = await getFeed(repo, ctx.tenantId, { limit: Math.max(n * 3, 60), view: view as never, bootstrap: false });
        const scored = data.stats.mode === "ranked";
        const jobs = data.cards.filter((c) => !c.archived && !c.applied).slice(0, n).map((c) => summarize(c, scored));
        const listing = jobs.length ? jobs.map((j, i) => jobLines(j, i + 1)).join("\n\n") : "(no jobs — the corpus is empty or the view hid everything)";
        const hidden = data.stats.hiddenTotal ? `\nThe view hid ${data.stats.hiddenTotal} role(s): ${Object.entries(data.stats.hidden ?? {}).filter(([, k]) => k > 0).map(([k, v]) => `${k} ${v}`).join(", ")}.` : "";
        const text = [
          `Help me triage my top ${jobs.length} job(s) from JobFlow${args.savedSearch ? ` (saved search "${args.savedSearch}")` : ""}${presets.length ? ` (#${presets[0]})` : ""}.`,
          scored ? "Scores are 0–100 fit against my profile." : "These are NOT scored — my profile isn't set up yet, so don't guess at fit; say that it can't be judged yet.",
          "",
          listing,
          hidden,
          "",
          "For each job: explain the fit honestly in two or three sentences, citing JobFlow's own notes (fit / level / watch lines) — don't hide a red flag or an experience gap, and call estimated pay an estimate.",
          "Then recommend which ones to apply to first and why, and which to skip and why. Use get_job for a closer look before recommending (the description and must-haves), and stay within what the cards and descriptions say — don't invent facts about the companies.",
          "Finish with next steps: draft_document or the tailor_application prompt for the ones worth it, track_application to save them, and prepare_application to check what's missing. JobFlow never submits — I review and send every application myself.",
        ].join("\n");
        return { description: `Triage of ${jobs.length} job(s)`, messages: [{ role: "user", content: { type: "text", text } }] };
      });
    },
  );

  server.registerPrompt(
    "research_interviews",
    {
      title: "Research a company's interviews (sourced)",
      description:
        "Research the hiring process for a company (or one job) with YOUR browsing tools: rounds, the online assessment, question patterns and past questions, difficulty, timeline. Every claim needs a source URL, questions are paraphrased, unknowns are listed instead of guessed. Then submit it with save_interview_research.",
      argsSchema: {
        company: z.string().optional().describe("the company name (or give job)"),
        job: z.string().optional().describe("a posting id or unique prefix — researches that job's company and role"),
        role: z.string().optional().describe('e.g. "Backend engineer"'),
        level: z.string().optional().describe("seniority, e.g. junior, mid, senior"),
        country: z.string().optional().describe("ISO-2 office / market, e.g. IN"),
      },
    },
    async (args): Promise<GetPromptResult> => {
      if (!args.job?.trim() && !args.company?.trim()) throw new ToolError("Give a company name (company) or a job (job).");
      return ctx.withRepo(async (repo) => {
        let postingId: string | null = null;
        let label = args.company?.trim() ?? "";
        if (args.job?.trim()) {
          const { posting, transient: isTransient } = await findPosting(repo, ctx.tenantId, transient, args.job);
          if (isTransient) throw new ToolError("That is a search result, not in the corpus yet.", `Save it first (track_application), or pass company: "${posting.companyName}".`);
          postingId = posting.id;
          label = `${posting.title} · ${posting.companyName}`;
        }
        const country = args.country?.trim().toUpperCase();
        const { prompt } = await interviewResearchPromptFor(repo, ctx.tenantId, {
          ...(postingId ? { postingId } : { company: args.company!.trim() }),
          ...(args.role?.trim() ? { role: args.role.trim() } : {}),
          ...(args.level?.trim() ? { level: args.level.trim().toLowerCase() } : {}),
          ...(country && /^[A-Z]{2}$/.test(country) ? { country } : {}),
        });
        const submit = postingId ? `{ "submission": <your JSON>, "job": "${postingId}" }` : `{ "submission": <your JSON> }`;
        const text = [
          prompt.trim(),
          "",
          `When you're done, call the save_interview_research tool with ${submit}. It keeps what is sourced and tells you what it rejected and why — fix those items if you can source them, and resubmit. Don't fill gaps with guesses: put them in "unknowns".`,
          "Then tell the user, in a few lines, what you found and how solid it is (how many sources, how recent), and what is still unknown.",
        ].join("\n");
        return { description: `Interview research for ${label}`, messages: [{ role: "user", content: { type: "text", text } }] };
      });
    },
  );
}
