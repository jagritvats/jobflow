import { NextResponse } from "next/server";
import { z } from "zod";
import { importInterviewResearch } from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { guard } from "@/lib/auth";
import { badRequest, errorResponse, parseLooseJson } from "@/lib/interview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z
  .object({
    /** the agent's JSON, already parsed */
    submission: z.record(z.unknown()).optional(),
    /** or the raw reply pasted from a chatbot (fences and surrounding prose are fine) */
    json: z.string().max(400_000, "That's too long to be one research reply.").optional(),
    /** tie what's kept to this job's scope */
    postingId: z.string().uuid().optional(),
  })
  .refine((b) => b.submission || b.json?.trim(), "Paste the agent's JSON.");

/**
 * Import research from the person's own AI agent / chatbot (the copy-prompt path). The
 * service validates it with the same rules as MCP `save_interview_research`: anything
 * without a source URL, over-long or copied is rejected with a reason; what's kept is
 * private to this tenant with basis `agent`.
 */
export async function POST(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Paste the agent's JSON.");
  const submission = parsed.data.submission ?? parseLooseJson(parsed.data.json ?? "");
  if (submission === undefined) {
    return badRequest("That isn't JSON we can read. Paste the agent's reply as it came: one JSON object, with or without a ```json fence.");
  }
  const repo = await getRepo();
  try {
    const result = await importInterviewResearch(repo, auth.tenantId, submission, {
      basis: "agent",
      ...(parsed.data.postingId ? { postingId: parsed.data.postingId } : {}),
    });
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return errorResponse(e, "Couldn't import that research.");
  }
}
