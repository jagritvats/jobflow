import { NextResponse } from "next/server";
import { z } from "zod";
import { ResumeCategory, RoleArchetype } from "@jobflow/core";
import {
  deleteResumeVariant,
  listResumes,
  rankTenant,
  resolveResumeVariant,
  saveResumeVariant,
  setDefaultResumeVariant,
  summarizeResume,
} from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { guard } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PatchBody = z.object({
  slug: z.string().max(80).optional(),
  name: z.string().min(1).max(160).optional(),
  category: ResumeCategory.optional(),
  tags: z.array(z.string().max(60)).optional(),
  targetArchetypes: z.array(RoleArchetype).optional(),
  skills: z.array(z.string().max(80)).optional(),
  resumeText: z.string().max(200_000).optional(),
  resumeLatex: z.string().max(300_000).optional(),
  isDefault: z.boolean().optional(),
  rerank: z.boolean().optional(),
});

/** One base résumé with its full text and LaTeX source (the manager's editor loads these on demand). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const { id } = await ctx.params;
  const repo = await getRepo();
  const resume = await resolveResumeVariant(repo, auth.tenantId, id);
  if (!resume) return NextResponse.json({ error: "Résumé not found." }, { status: 404 });
  return NextResponse.json({ resume: summarizeResume(resume), resumeText: resume.resumeText, resumeLatex: resume.resumeLatex });
}

/** Update a base résumé's metadata/content, or mark it as default. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const { id } = await ctx.params;
  const repo = await getRepo();

  const existing = await resolveResumeVariant(repo, auth.tenantId, id);
  if (!existing) return NextResponse.json({ error: "Résumé not found." }, { status: 404 });

  const parsed = PatchBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid update payload." }, { status: 400 });
  }
  const body = parsed.data;

  try {
    const hasFieldUpdates =
      body.slug !== undefined ||
      body.name !== undefined ||
      body.category !== undefined ||
      body.tags !== undefined ||
      body.targetArchetypes !== undefined ||
      body.skills !== undefined ||
      body.resumeText !== undefined ||
      body.resumeLatex !== undefined;

    let updated = existing;
    if (hasFieldUpdates) {
      updated = await saveResumeVariant(repo, auth.tenantId, {
        id: existing.id,
        slug: body.slug ?? existing.slug,
        name: body.name ?? existing.name,
        category: body.category,
        tags: body.tags,
        targetArchetypes: body.targetArchetypes,
        skills: body.skills,
        resumeText: body.resumeText,
        resumeLatex: body.resumeLatex,
      });
    }
    if (body.isDefault === true) {
      updated = await setDefaultResumeVariant(repo, auth.tenantId, updated.id);
    }
    if (body.rerank === true) {
      await rankTenant(repo, auth.tenantId);
    }
    const resumes = (await listResumes(repo, auth.tenantId)).map(summarizeResume);
    return NextResponse.json({ resume: summarizeResume(updated), resumes });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Could not update résumé.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

/** Delete a base résumé by id or slug. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const { id } = await ctx.params;
  const repo = await getRepo();

  const deleted = await deleteResumeVariant(repo, auth.tenantId, id);
  if (!deleted) return NextResponse.json({ error: "Résumé not found." }, { status: 404 });

  const rerank = new URL(req.url).searchParams.get("rerank") === "1";
  if (rerank) await rankTenant(repo, auth.tenantId);

  const resumes = (await listResumes(repo, auth.tenantId)).map(summarizeResume);
  return NextResponse.json({ deleted: true, resumes });
}
