import { NextResponse } from "next/server";
import { getCompanyInterviewOutlook, getInterviewOutlook } from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { guard } from "@/lib/auth";
import { badRequest, errorResponse, readScope } from "@/lib/interview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The interview outlook: the best-supported process for a job (?postingId=) or a company
 * (?companyId=&archetype=&level=&country=), the other accounts we hold, the online
 * assessment, past questions by round and what's still unknown. Loaded by the job and
 * company pages after they render, so neither page waits on it. Prep information only —
 * it never touches a score or a filter (invariant #4).
 */
export async function GET(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const q = readScope(req);
  if (!q.success) return badRequest(q.error.issues[0]?.message ?? "Give a postingId or a companyId.");
  const repo = await getRepo();
  try {
    const outlook = q.data.postingId
      ? await getInterviewOutlook(repo, auth.tenantId, q.data.postingId)
      : await getCompanyInterviewOutlook(repo, auth.tenantId, {
          companyId: q.data.companyId,
          ...(q.data.archetype ? { archetype: q.data.archetype } : {}),
          ...(q.data.level ? { level: q.data.level } : {}),
          ...(q.data.country ? { country: q.data.country } : {}),
        });
    return NextResponse.json(outlook);
  } catch (e) {
    return errorResponse(e, "Couldn't load the interview outlook.");
  }
}
