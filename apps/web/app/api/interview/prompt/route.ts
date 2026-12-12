import { NextResponse } from "next/server";
import { interviewResearchPromptFor } from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { guard } from "@/lib/auth";
import { badRequest, errorResponse, readScope } from "@/lib/interview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The research prompt for the person's own AI agent / chatbot: find this company's (and
 * role's) hiring process with a source URL for every claim, paraphrase questions, list
 * unknowns instead of guessing, and answer in the JSON shape /api/interview/import reads.
 * Same params as GET /api/interview. Nothing is fetched or generated here.
 */
export async function GET(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const q = readScope(req);
  if (!q.success) return badRequest(q.error.issues[0]?.message ?? "Give a postingId or a companyId.");
  const repo = await getRepo();
  try {
    let company: string | undefined;
    if (!q.data.postingId && q.data.companyId) {
      // tenant-agnostic shared registry row: only its name goes into the prompt
      const c = await repo.getCompany(q.data.companyId);
      if (!c) return badRequest("Company not found.", 404);
      company = c.name;
    }
    const out = await interviewResearchPromptFor(repo, auth.tenantId, {
      ...(q.data.postingId ? { postingId: q.data.postingId } : {}),
      ...(company ? { company } : {}),
      ...(q.data.role ? { role: q.data.role } : q.data.archetype ? { role: q.data.archetype.replace(/_/g, " ") } : {}),
      ...(q.data.level ? { level: q.data.level } : {}),
      ...(q.data.country ? { country: q.data.country } : {}),
    });
    return NextResponse.json(out);
  } catch (e) {
    return errorResponse(e, "Couldn't build the research prompt.");
  }
}
