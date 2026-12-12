import { NextResponse } from "next/server";
import { z } from "zod";
import { deleteInterviewItem } from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { guard } from "@/lib/auth";
import { badRequest } from "@/lib/interview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Params = z.object({ kind: z.enum(["report", "question"]), id: z.string().uuid() });

/**
 * Delete one of your own interview items (a report or a question you or your agent added).
 * Tenant-scoped and idempotent: shared JD-stated data and other tenants' rows are untouched.
 */
export async function DELETE(req: Request, ctx: { params: Promise<{ kind: string; id: string }> }) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const p = Params.safeParse(await ctx.params);
  if (!p.success) return badRequest("Not found.", 404);
  const repo = await getRepo();
  await deleteInterviewItem(repo, auth.tenantId, p.data.kind, p.data.id);
  return NextResponse.json({ deleted: true });
}
