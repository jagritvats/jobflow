import { NextResponse } from "next/server";
import { getPrepPlan } from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { guard } from "@/lib/auth";
import { badRequest, errorResponse } from "@/lib/interview";
import { BUDGET_HELP, PlanBody, readBudget } from "@/lib/prep";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A job's prep plan (docs/guides/interview-prep.md): GET ?postingId= returns the stored plan,
 * rebuilt when an input changed; POST { postingId, budget | date (+ hoursPerDay), track?,
 * rebuild? } changes the budget or forces a rebuild. Deterministic and offline; ticks survive
 * a rebuild for every item that's still in the plan. Prep information only (invariant #4).
 */
export async function GET(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const postingId = new URL(req.url).searchParams.get("postingId")?.trim() ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(postingId)) return badRequest("Give a postingId.");
  try {
    return NextResponse.json(await getPrepPlan(await getRepo(), auth.tenantId, postingId));
  } catch (e) {
    return errorResponse(e, "Couldn't build the prep plan.");
  }
}

export async function POST(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const parsed = PlanBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid prep request.");
  const { postingId, track, rebuild } = parsed.data;
  const budget = readBudget(parsed.data);
  if (budget === null) return badRequest(BUDGET_HELP);
  try {
    const view = await getPrepPlan(await getRepo(), auth.tenantId, postingId, {
      ...(budget ? { budget } : {}),
      ...(track ? { track } : {}),
      ...(rebuild ? { rebuild: true } : {}),
    });
    return NextResponse.json(view);
  } catch (e) {
    return errorResponse(e, "Couldn't build the prep plan.");
  }
}
