import { NextResponse } from "next/server";
import { z } from "zod";
import { isOfflineProvider } from "@jobflow/llm";
import { addInterviewNotes, tenantProvider } from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { guard } from "@/lib/auth";
import { badRequest, errorResponse } from "@/lib/interview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// reading a pasted experience may call the configured model
export const maxDuration = 120;

const Body = z
  .object({
    postingId: z.string().uuid().optional(),
    companyId: z.string().uuid().optional(),
    company: z.string().trim().min(1).max(200).optional(),
    role: z.string().trim().max(120).optional(),
    text: z.string().trim().min(20, "Paste a bit more: what the rounds were, and what was asked.").max(30_000, "That's too long. Paste one interview experience at a time."),
    url: z.string().trim().url("The link must be a full URL (https://…).").optional().or(z.literal("").transform(() => undefined)),
    /** user = your own loop; reported = someone else's write-up you're pasting */
    basis: z.enum(["user", "reported"]).default("user"),
  })
  .refine((b) => b.postingId || b.companyId || b.company, "Say which job or company this was for.");

/**
 * Paste an interview experience — your own loop, or a write-up you're reading — with an
 * optional link. The service extracts STRUCTURE only (rounds, durations, short paraphrased
 * questions); the pasted prose itself isn't kept. Private to this tenant.
 */
export async function POST(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message ?? "Invalid interview notes.");
  const { postingId, companyId, role, text, url, basis } = parsed.data;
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
      },
      isOfflineProvider(llm) ? undefined : llm,
    );
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return errorResponse(e, "Couldn't read those notes.");
  }
}
