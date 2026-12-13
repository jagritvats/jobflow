import { NextResponse } from "next/server";
import { isOfflineProvider } from "@jobflow/llm";
import { addInterviewNotes, tenantProvider } from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { guard } from "@/lib/auth";
import { badRequest, errorResponse } from "@/lib/interview";
import { NotesBody } from "@/lib/interviewBodies";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// reading a pasted experience may call the configured model
export const maxDuration = 120;

/**
 * Paste an interview experience — your own loop, or a write-up you're reading — with an
 * optional link. The service extracts STRUCTURE only (rounds, durations, short paraphrased
 * questions); the pasted prose itself isn't kept. Private to this tenant.
 *
 * The browser extension's "Capture this interview" posts here too, with `{ url, sourceKind,
 * excerpt }` and basis `reported` (someone else's experience on the page the user is viewing),
 * so the stored report's source carries the page link and the site it came from.
 */
export async function POST(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const parsed = NotesBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid interview notes.");
  const { postingId, companyId, role, text, url, basis, sourceKind, excerpt } = parsed.data;
  const repo = await getRepo();
  try {
    let company = parsed.data.company;
    if (!postingId && !company && companyId) {
      const c = await repo.getCompany(companyId);
      if (!c) return badRequest("Company not found.", 404);
      company = c.name;
    }
    // the tenant's own model, when one is set; offline, the service's heuristic reads it
    const llm = tenantProvider(await repo.getConfig(auth.tenantId));
    const result = await addInterviewNotes(
      repo,
      auth.tenantId,
      {
        ...(postingId ? { postingId } : {}),
        ...(company ? { company } : {}),
        ...(role ? { role } : {}),
        text,
        ...(url ? { url } : {}),
        basis,
        ...(sourceKind ? { sourceKind } : {}),
        ...(excerpt ? { excerpt } : {}),
      },
      isOfflineProvider(llm) ? undefined : llm,
    );
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return errorResponse(e, "Couldn't read those notes.");
  }
}
