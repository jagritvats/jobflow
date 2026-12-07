import { NextResponse } from "next/server";
import { z } from "zod";
import { ApplicationStatus } from "@jobflow/core";
import { trackApplication } from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { guard } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** CRM list — applications joined with their posting, ordered by next action. */
export async function GET(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const repo = await getRepo();
  const apps = await repo.listApplicationsWithPosting(auth.tenantId);
  return NextResponse.json({
    applications: apps.map((a) => ({
      id: a.id,
      postingId: a.postingId,
      status: a.status,
      nextAction: a.nextAction,
      nextActionAt: a.nextActionAt,
      outcome: a.outcome,
      baseResumeId: a.baseResumeId ?? null,
      title: a.posting?.title ?? "(posting removed)",
      company: a.posting?.companyName ?? "",
      companyId: a.posting?.companyId ?? null,
      applyUrl: a.posting?.applyUrl ?? null,
      location: a.posting ? `${a.posting.location.mode}` : "",
    })),
  });
}

/** the base résumé this application goes out with; omitted = the service's default (the job's recommended résumé) */
const BaseResumeId = z.string().uuid().nullable().optional();

const PostBody = z.object({
  postingId: z.string().uuid(),
  status: ApplicationStatus.optional(),
  baseResumeId: BaseResumeId,
});

/** Track a posting (create or fetch its application). Default status 'saved'. */
export async function POST(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const parsed = PostBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "postingId required" }, { status: 400 });
  const { postingId, status, baseResumeId } = parsed.data;
  const repo = await getRepo();
  const saved = await trackApplication(repo, auth.tenantId, postingId, {
    ...(status ? { status } : {}),
    ...(baseResumeId !== undefined ? { baseResumeId } : {}),
  });
  return NextResponse.json(saved);
}

const PatchBody = z.object({
  id: z.string().optional(),
  postingId: z.string().uuid().optional(),
  status: ApplicationStatus.optional(),
  nextAction: z.string().max(500).nullable().optional(),
  nextActionAt: z.string().nullable().optional(),
  outcome: z.string().max(2000).nullable().optional(),
  // tailored drafts → the application; answers shallow-merge so partial saves accrue
  answers: z.record(z.string()).optional(),
  resumeVariant: z.string().max(80).nullable().optional(),
  baseResumeId: BaseResumeId,
});

/** Update status / next action / outcome / the résumé it goes out with, from the CRM board or the Job page. */
export async function PATCH(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const parsed = PatchBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid update." }, { status: 400 });
  const body = parsed.data;
  const repo = await getRepo();
  const current = body.postingId
    ? await repo.getApplicationByPosting(auth.tenantId, body.postingId)
    : (await repo.listApplications(auth.tenantId)).find((a) => a.id === body.id);
  if (!current) return NextResponse.json({ error: "not found" }, { status: 404 });

  let saved = await trackApplication(repo, auth.tenantId, current.postingId, {
    ...(body.status ? { status: body.status } : {}),
    ...(body.nextAction !== undefined ? { nextAction: body.nextAction } : {}),
    ...(body.nextActionAt !== undefined ? { nextActionAt: body.nextActionAt } : {}),
    ...(body.outcome !== undefined ? { outcome: body.outcome } : {}),
    ...(body.answers ? { answers: body.answers } : {}),
    ...(body.baseResumeId !== undefined ? { baseResumeId: body.baseResumeId } : {}),
  });
  // the tailor page's chosen variant isn't part of the tracker patch; store it alongside
  if (body.resumeVariant !== undefined && body.resumeVariant !== saved.resumeVariant) {
    saved = await repo.upsertApplication({ ...saved, resumeVariant: body.resumeVariant });
  }
  return NextResponse.json(saved);
}
