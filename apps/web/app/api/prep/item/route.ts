import { NextResponse } from "next/server";
import { setPrepItemStatus } from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { guard } from "@/lib/auth";
import { badRequest, errorResponse } from "@/lib/interview";
import { ItemBody } from "@/lib/prep";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Tick one prep item: { postingId, itemId, status: todo | doing | done | skipped }. Private to the caller. */
export async function POST(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const parsed = ItemBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid item update.");
  const { postingId, itemId, status } = parsed.data;
  try {
    return NextResponse.json(await setPrepItemStatus(await getRepo(), auth.tenantId, postingId, itemId, status));
  } catch (e) {
    return errorResponse(e, "Couldn't update that item.");
  }
}
