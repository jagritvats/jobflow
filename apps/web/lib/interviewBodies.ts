import { z } from "zod";

/**
 * Request bodies of the interview POST routes, kept free of server-only imports so they are
 * unit-testable (test/interviewBodies.test.ts). The research logic lives in @jobflow/service.
 */

const optionalUrl = z
  .string()
  .trim()
  .url("The link must be a full URL (https://…).")
  .optional()
  .or(z.literal("").transform(() => undefined));

/** site kinds a pasted or captured page may name (never our own provenance words) */
export const CaptureSourceKind = z.enum(["ambitionbox", "glassdoor", "leetcode", "gfg", "reddit", "blind", "company_page", "web"]);

/** POST /api/interview/notes — a pasted experience, or the extension's "Capture this interview" */
export const NotesBody = z
  .object({
    postingId: z.string().uuid().optional(),
    companyId: z.string().uuid().optional(),
    company: z.string().trim().min(1).max(200).optional(),
    role: z.string().trim().max(120).optional(),
    text: z.string().trim().min(20, "Paste a bit more: what the rounds were, and what was asked.").max(30_000, "That's too long. Paste one interview experience at a time."),
    url: optionalUrl,
    /** user = your own loop; reported = someone else's write-up you're pasting or capturing */
    basis: z.enum(["user", "reported"]).default("user"),
    /** the extension: which site the page is (the URL's own host wins when it's a known site) */
    sourceKind: CaptureSourceKind.optional(),
    /** the extension: the text is one selected experience out of a page that holds several */
    excerpt: z.boolean().optional(),
  })
  .refine((b) => b.postingId || b.companyId || b.company, "Say which job or company this was for.")
  .refine((b) => !b.sourceKind || b.url, { message: "A captured page needs its URL.", path: ["url"] });
export type NotesBody = z.infer<typeof NotesBody>;

/** POST /api/interview/hiring-page — a company's public "how we hire" page */
export const HiringPageBody = z
  .object({
    url: z.string().trim().url("Give the page as a full link (https://…)."),
    postingId: z.string().uuid().optional(),
    companyId: z.string().uuid().optional(),
    company: z.string().trim().min(1).max(200).optional(),
  })
  .refine((b) => b.postingId || b.companyId || b.company, "Say which company this page is for.");
export type HiringPageBody = z.infer<typeof HiringPageBody>;
