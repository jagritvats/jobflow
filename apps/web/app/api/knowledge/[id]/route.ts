import { NextResponse } from "next/server";
import { z } from "zod";
import { KnowledgeKind } from "@jobflow/core";
import { deleteKnowledgeDoc, KnowledgeNotFoundError, listKnowledgeDocs, updateKnowledgeDoc } from "@jobflow/service";
import { getRepo } from "@/lib/repo";
import { guard } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Id = z.string().uuid();

const PatchBody = z
  .object({
    title: z.string().trim().min(1, "A title can't be empty.").max(200).optional(),
    body: z.string().max(500_000).optional(),
    tags: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    kind: KnowledgeKind.optional(),
    enabled: z.boolean().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), "Nothing to update.");

/** Edit one knowledge doc: title, body, tags, notes ↔ rules, on/off. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const id = Id.safeParse((await ctx.params).id);
  if (!id.success) return NextResponse.json({ error: "Knowledge doc not found." }, { status: 404 });
  const parsed = PatchBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid update." }, { status: 400 });
  }
  const repo = await getRepo();
  try {
    const doc = await updateKnowledgeDoc(repo, auth.tenantId, id.data, parsed.data);
    return NextResponse.json({ doc, docs: await listKnowledgeDocs(repo, auth.tenantId) });
  } catch (e) {
    if (e instanceof KnowledgeNotFoundError) return NextResponse.json({ error: "Knowledge doc not found." }, { status: 404 });
    return NextResponse.json({ error: e instanceof Error ? e.message : "Couldn't save that doc." }, { status: 400 });
  }
}

/** Delete one knowledge doc. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await guard(req);
  if (auth instanceof Response) return auth;
  const id = Id.safeParse((await ctx.params).id);
  if (!id.success) return NextResponse.json({ error: "Knowledge doc not found." }, { status: 404 });
  const repo = await getRepo();
  // idempotent (tenant-scoped): an unknown or another tenant's id deletes nothing
  await deleteKnowledgeDoc(repo, auth.tenantId, id.data);
  return NextResponse.json({ deleted: true, docs: await listKnowledgeDocs(repo, auth.tenantId) });
}
