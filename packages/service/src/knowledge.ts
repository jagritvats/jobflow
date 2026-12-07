import { randomUUID } from "node:crypto";
import type { Repository } from "@jobflow/db";
import { parseKnowledgeMarkdown, type KnowledgeDoc, type KnowledgeSelection } from "@jobflow/core";
import { draftKnowledge } from "./tailor.js";
import { ensureTenant } from "./tenant.js";

/**
 * The knowledge base (§4, invariant #3): the candidate's long-form notes and wording rules.
 * One API for the web, CLI and MCP, so an imported file reads the same everywhere
 * (`parseKnowledgeMarkdown`) and a re-import of the same file name updates it in place.
 * Every call is scoped to the CALLER's tenant (invariant #7).
 */

export class KnowledgeNotFoundError extends Error {
  readonly status = 404;
  constructor(id: string) {
    super(`No knowledge-base document ${id}.`);
  }
}

export async function listKnowledgeDocs(repo: Repository, tenantId: string): Promise<KnowledgeDoc[]> {
  await ensureTenant(repo, tenantId);
  return repo.listKnowledge(tenantId);
}

/** "notes/Projects.md" → "projects": the stable import key, so re-importing updates in place. */
function sourceKeyOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  return `file:${base.replace(/\.[^.]+$/, "").toLowerCase()}`;
}

function titleOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  return base.replace(/\.[^.]+$/, "") || "Notes";
}

export async function importKnowledgeDocs(
  repo: Repository,
  tenantId: string,
  files: Array<{ name: string; text: string }>,
  opts: { rules?: boolean; off?: boolean; tags?: string[] } = {},
): Promise<Array<{ id: string; title: string; action: "added" | "updated" }>> {
  await ensureTenant(repo, tenantId);
  const existing = await repo.listKnowledge(tenantId);
  const extraTags = (opts.tags ?? []).map((t) => t.trim()).filter(Boolean);
  const out: Array<{ id: string; title: string; action: "added" | "updated" }> = [];
  for (const f of files) {
    const parsed = parseKnowledgeMarkdown(f.text, titleOf(f.name));
    const sourceKey = sourceKeyOf(f.name);
    const prev = existing.find((d) => d.sourceKey === sourceKey);
    const doc: KnowledgeDoc = {
      id: prev?.id ?? randomUUID(),
      tenantId,
      title: parsed.title,
      body: parsed.body,
      tags: [...new Set([...parsed.tags, ...extraTags])],
      kind: opts.rules ? "rules" : parsed.kind,
      enabled: opts.off ? false : parsed.enabled,
      sourceKey,
      updatedAt: new Date(),
    };
    await repo.saveKnowledge(doc);
    // two files with the same base name in one import: the second updates the first
    if (!prev) existing.push(doc);
    out.push({ id: doc.id, title: doc.title, action: prev ? "updated" : "added" });
  }
  return out;
}

async function ownDoc(repo: Repository, tenantId: string, id: string): Promise<KnowledgeDoc> {
  const doc = (await repo.listKnowledge(tenantId)).find((d) => d.id === id);
  if (!doc) throw new KnowledgeNotFoundError(id);
  return doc;
}

export async function updateKnowledgeDoc(
  repo: Repository,
  tenantId: string,
  id: string,
  patch: { title?: string; body?: string; tags?: string[]; kind?: "notes" | "rules"; enabled?: boolean },
): Promise<KnowledgeDoc> {
  await ensureTenant(repo, tenantId);
  const doc = await ownDoc(repo, tenantId, id);
  const title = patch.title !== undefined ? patch.title.trim() || doc.title : doc.title;
  const next: KnowledgeDoc = {
    ...doc,
    title,
    body: patch.body !== undefined ? patch.body : doc.body,
    tags: patch.tags !== undefined ? [...new Set(patch.tags.map((t) => t.trim()).filter(Boolean))] : doc.tags,
    kind: patch.kind ?? doc.kind,
    enabled: patch.enabled ?? doc.enabled,
    updatedAt: new Date(),
  };
  return repo.saveKnowledge(next);
}

/** Idempotent: an unknown id (or another tenant's) deletes nothing — the repo delete is tenant-scoped. */
export async function deleteKnowledgeDoc(repo: Repository, tenantId: string, id: string): Promise<void> {
  await ensureTenant(repo, tenantId);
  await repo.deleteKnowledge(tenantId, id);
}

/** What a draft for this posting gets from the knowledge base (rules whole + matched chunks). */
export async function previewKnowledge(
  repo: Repository,
  tenantId: string,
  postingId: string,
): Promise<KnowledgeSelection & { posting: { id: string; title: string; companyName: string } }> {
  await ensureTenant(repo, tenantId);
  const posting = await repo.getPosting(postingId);
  if (!posting) throw Object.assign(new Error("That posting isn't in your corpus."), { status: 404 });
  const sel = draftKnowledge(await repo.listKnowledge(tenantId), posting, "");
  return { ...sel, posting: { id: posting.id, title: posting.title, companyName: posting.companyName } };
}
