import { NextResponse } from "next/server";
import { importHiringPage } from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { guard } from "@/lib/auth";
import { rateLimited } from "@/lib/auth/ratelimit";
import { badRequest, errorResponse } from "@/lib/interview";
import { HiringPageBody } from "@/lib/interviewBodies";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// one polite fetch of a public page (20 s timeout per hop)
export const maxDuration = 60;

/**
 * Import a company's public "how we hire" page (Tier 1): the server fetches it through the
 * SSRF-guarded `safeFetchText`, reads the process with `parseInterviewProcess`, and stores it
 * labelled `first_party` with the page as its source — shared when the page is on the
 * company's own domain, private to the caller otherwise. AmbitionBox, Glassdoor, LinkedIn and
 * Naukri are refused before any request (invariant #1).
 */
export async function POST(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const parsed = HiringPageBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Give the hiring page's link.");
  // the server fetches what the caller typed: a few a minute is plenty
  if (rateLimited(`hiring-page:${auth.tenantId}`, 6)) return badRequest("Too many page imports at once. Try again in a minute.", 429);
  const repo = await getRepo();
  try {
    const result = await importHiringPage(repo, auth.tenantId, {
      url: parsed.data.url,
      ...(parsed.data.postingId ? { postingId: parsed.data.postingId } : {}),
      ...(parsed.data.companyId ? { companyId: parsed.data.companyId } : {}),
      ...(parsed.data.company ? { company: parsed.data.company } : {}),
    });
    return NextResponse.json(result, { status: result.kept ? 201 : 200 });
  } catch (e) {
    return errorResponse(e, "Couldn't import that page.");
  }
}
