import { NextResponse } from "next/server";
import { z } from "zod";
import { markdownToLatex } from "@jobflow/llm";
import { attachTailoredPdf } from "@jobflow/service";
import { getRepo, ensureTenant } from "@/lib/repo";
import { generateTailored } from "@/lib/tailor";
import { compileLatex } from "@/lib/latex";
import { guard } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const Body = z.object({
  postingId: z.string().uuid(),
  latex: z.string().max(200_000).optional(), // the (possibly user-edited) .tex to compile
  markdown: z.string().max(200_000).optional(), // or a Markdown résumé → typeset via the built-in template
  save: z.boolean().optional(), // also store the PDF + point this application's attachment at it
  force: z.boolean().optional(),
  // the base résumé this PDF was tailored from — remembered on the application with it
  baseResumeId: z.string().uuid().nullable().optional(),
});

/**
 * Compile a tailored résumé to PDF on this machine and stream it back (the tailor page
 * previews it inline). The source is, in order: the posted `latex`, the posted `markdown`
 * (converted on the built-in template), or the cached/generated LaTeX draft. On compile
 * failure (or no engine) we return JSON with the log + the .tex so the UI can offer a
 * .tex download (Overleaf). `save:true` persists the PDF as this application's attachment.
 */
export async function POST(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: parsed.error.message }, { status: 400 });
  const { postingId, save, force, baseResumeId } = parsed.data;

  let latex = parsed.data.latex ?? (parsed.data.markdown !== undefined ? markdownToLatex(parsed.data.markdown) : undefined);
  if (!latex) {
    try {
      latex = (await generateTailored(auth.tenantId, { postingId, kind: "resume_latex", force })).text;
    } catch (e) {
      const pe = e as Error & { userMessage?: string; detail?: string };
      return NextResponse.json({ error: pe.userMessage ?? pe.message, detail: pe.detail }, { status: 400 });
    }
  }

  const result = await compileLatex(latex);
  if (!result.pdf) {
    return NextResponse.json(
      { ok: false, error: result.error, log: result.log, noEngine: result.noEngine, latex },
      { status: result.noEngine ? 501 : 422 },
    );
  }

  let saved = "";
  if (save) {
    try {
      const repo = await getRepo();
      await ensureTenant(repo, auth.tenantId);
      // the caller's own dir under the data dir, a plain file name (the ATS shows it to the
      // recruiter), attached to THIS application so tailoring role B never clobbers role A's —
      // and the base résumé it was tailored from is remembered with it
      saved = await attachTailoredPdf(repo, auth.tenantId, postingId, result.pdf, baseResumeId !== undefined ? { baseResumeId } : {});
    } catch {
      /* best-effort; the PDF still streams back, and the header says it wasn't attached */
    }
  }

  return new NextResponse(new Uint8Array(result.pdf), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="resume.pdf"`,
      "x-latex-engine": result.engine ?? "",
      "x-saved": saved ? "1" : "",
    },
  });
}
