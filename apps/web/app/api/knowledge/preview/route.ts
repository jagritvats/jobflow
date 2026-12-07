import { NextResponse } from "next/server";
import { z } from "zod";
import { previewKnowledge } from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { guard } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Query = z.object({ postingId: z.string().uuid("postingId must be a job id.") });

/**
 * "What will a draft for this job get?" — the wording rules and the knowledge-base chunks
 * the tailor would pass for this posting (the same selection generation uses), so the
 * person can see what their drafts rest on before generating one.
 */
export async function GET(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const parsed = Query.safeParse({ postingId: new URL(req.url).searchParams.get("postingId") ?? undefined });
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "postingId required" }, { status: 400 });
  const repo = await getRepo();
  try {
    return NextResponse.json(await previewKnowledge(repo, auth.tenantId, parsed.data.postingId));
  } catch (e) {
    const status = (e as { status?: number }).status === 404 ? 404 : 400;
    return NextResponse.json({ error: e instanceof Error ? e.message : "Couldn't build the preview." }, { status });
  }
}
