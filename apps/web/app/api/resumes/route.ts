import { NextResponse } from "next/server";
import { z } from "zod";
import { ResumeCategory, RoleArchetype } from "@jobflow/core";
import {
  importResumeVariant,
  importResumeWorkspace,
  listResumes,
  rankTenant,
  saveResumeVariant,
  summarizeResume,
} from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { getFileStore } from "@/lib/files";
import { guard } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SaveBody = z.object({
  id: z.string().uuid().optional(),
  slug: z.string().max(80).optional(),
  name: z.string().min(1).max(160),
  category: ResumeCategory.optional(),
  tags: z.array(z.string().max(60)).optional(),
  targetArchetypes: z.array(RoleArchetype).optional(),
  skills: z.array(z.string().max(80)).optional(),
  resumeText: z.string().max(200_000).optional(),
  resumeLatex: z.string().max(300_000).optional(),
  isDefault: z.boolean().optional(),
  rerank: z.boolean().optional(),
});

function parseBool(v: FormDataEntryValue | null): boolean | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim().toLowerCase();
  if (s === "true" || s === "1") return true;
  if (s === "false" || s === "0") return false;
  return undefined;
}

/** List this tenant's named base résumés. */
export async function GET(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const repo = await getRepo();
  const resumes = (await listResumes(repo, auth.tenantId)).map(summarizeResume);
  return NextResponse.json({ resumes });
}

/**
 * Create/update a base résumé (multipart file upload or JSON), import a Resume Workspace
 * `seed.json` (`{ workspace, includeCompany?, rerank? }`), or re-rank against existing
 * résumés (`{ rerankOnly: true }`).
 */
export async function POST(req: Request) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const repo = await getRepo();

  try {
    const ct = req.headers.get("content-type") ?? "";
    if (ct.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json({ error: "No file uploaded." }, { status: 400 });
      }
      const rawCat = typeof form.get("category") === "string" ? String(form.get("category")).trim() : "";
      let category: z.infer<typeof ResumeCategory> | undefined;
      if (rawCat) {
        const parsedCat = ResumeCategory.safeParse(rawCat);
        if (!parsedCat.success) return NextResponse.json({ error: `Invalid category: ${rawCat}` }, { status: 400 });
        category = parsedCat.data;
      }
      const slug = typeof form.get("slug") === "string" ? String(form.get("slug")).trim() || undefined : undefined;
      const name = typeof form.get("name") === "string" ? String(form.get("name")).trim() || undefined : undefined;
      const isDefault = parseBool(form.get("isDefault"));
      const rerank = parseBool(form.get("rerank"));

      const saved = await importResumeVariant(repo, getFileStore(), auth.tenantId, {
        filename: file.name || "resume",
        bytes: new Uint8Array(await file.arrayBuffer()),
        mime: file.type || undefined,
        slug,
        name,
        category,
        isDefault,
      });
      if (rerank) await rankTenant(repo, auth.tenantId);
      const resumes = (await listResumes(repo, auth.tenantId)).map(summarizeResume);
      return NextResponse.json({ resume: summarizeResume(saved), resumes }, { status: 201 });
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    if (body.rerankOnly === true) {
      const ranked = await rankTenant(repo, auth.tenantId);
      const resumes = (await listResumes(repo, auth.tenantId)).map(summarizeResume);
      return NextResponse.json({ ranked, resumes });
    }

    if ("workspace" in body && body.workspace !== undefined) {
      const res = await importResumeWorkspace(repo, auth.tenantId, body.workspace, {
        includeCompany: Boolean(body.includeCompany),
      });
      if (body.rerank === true) await rankTenant(repo, auth.tenantId);
      const resumes = (await listResumes(repo, auth.tenantId)).map(summarizeResume);
      return NextResponse.json(
        { count: res.count, imported: res.imported.map(summarizeResume), resumes },
        { status: 201 },
      );
    }

    const parsed = SaveBody.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid résumé payload." }, { status: 400 });
    }
    const { rerank, slug, ...rest } = parsed.data;
    const saved = await saveResumeVariant(repo, auth.tenantId, {
      ...rest,
      slug: slug?.trim() || rest.name,
    });
    if (rerank) await rankTenant(repo, auth.tenantId);
    const resumes = (await listResumes(repo, auth.tenantId)).map(summarizeResume);
    return NextResponse.json({ resume: summarizeResume(saved), resumes }, { status: 201 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Could not save résumé.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
