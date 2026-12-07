import { NextResponse } from "next/server";
import { z } from "zod";
import { importKnowledgeDocs, listKnowledgeDocs } from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { guard } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The knowledge base: the candidate's own long-form material (project write-ups, wording
 * rules) that every draft may draw on — rephrased, never extended (invariant #3).
 */
export async function GET(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const repo = await getRepo();
  return NextResponse.json({ docs: await listKnowledgeDocs(repo, auth.tenantId) });
}

const ImportBody = z.object({
  /** each file (or the paste box, as a named note) is parsed server-side by `parseKnowledgeMarkdown`:
   *  front matter (title / tags / kind / enabled), else the first `# heading`, else the file name */
  files: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        text: z.string().max(500_000),
      }),
    )
    .min(1, "Choose at least one file, or paste some text.")
    .max(50, "Import at most 50 files at a time."),
  /** import as wording rules instead of notes */
  rules: z.boolean().optional(),
  /** import switched off (kept in the base, not used by drafts) */
  off: z.boolean().optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
});

/** Import Markdown / text files (re-importing a file of the same name updates it in place). */
export async function POST(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const parsed = ImportBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid import." }, { status: 400 });
  }
  const { files, rules, off, tags } = parsed.data;
  const usable = files.filter((f) => f.text.trim().length > 0);
  if (usable.length === 0) return NextResponse.json({ error: "Those files are empty." }, { status: 400 });
  const repo = await getRepo();
  try {
    const imported = await importKnowledgeDocs(repo, auth.tenantId, usable, {
      ...(rules !== undefined ? { rules } : {}),
      ...(off !== undefined ? { off } : {}),
      ...(tags?.length ? { tags } : {}),
    });
    const docs = await listKnowledgeDocs(repo, auth.tenantId);
    return NextResponse.json({ imported, skipped: files.length - usable.length, docs }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Couldn't import those files." }, { status: 400 });
  }
}
