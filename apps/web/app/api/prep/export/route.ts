import { exportPrepPlanMarkdown } from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { guard } from "@/lib/auth";
import { badRequest, errorResponse } from "@/lib/interview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The job's prep plan as a Markdown cram sheet (a download), with the caller's ticks. GET ?postingId= */
export async function GET(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const postingId = new URL(req.url).searchParams.get("postingId")?.trim() ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(postingId)) return badRequest("Give a postingId.");
  try {
    const { filename, markdown } = await exportPrepPlanMarkdown(await getRepo(), auth.tenantId, postingId);
    return new Response(markdown, {
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="${filename.replace(/[^\w.-]/g, "_")}"`,
        "cache-control": "no-store",
      },
    });
  } catch (e) {
    return errorResponse(e, "Couldn't export the prep plan.");
  }
}
