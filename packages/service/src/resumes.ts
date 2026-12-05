import { randomUUID } from "node:crypto";
import type { FileStore, Repository } from "@jobflow/db";
import {
  defaultArchetypesForCategory,
  lintResume,
  normalizeResumeSlug,
  parseWorkspaceSeed,
  skillsInText,
  type Resume,
  type ResumeCategory,
  type RoleArchetype,
  type StoredFile,
} from "@jobflow/core";
import { extractResume } from "@jobflow/resume-io";
import { ensureTenant } from "./tenant.js";

/**
 * Multi-résumé management (§4, §11). Each tenant can maintain N named base résumés
 * (e.g. backend, ai, startup, platform) — uploaded files, pasted text/LaTeX, or imported
 * directly from Resume Workspace `seed.json`.
 */

export interface ResumeSummaryDTO {
  id: string;
  slug: string;
  name: string;
  category: ResumeCategory;
  tags: string[];
  targetArchetypes: RoleArchetype[];
  skills: string[];
  words: number;
  pageFit: "short" | "ok" | "long";
  hasLatex: boolean;
  fileName: string | null;
  isDefault: boolean;
  updatedAt: string;
}

export interface SaveResumeInput {
  id?: string;
  slug: string;
  name: string;
  category?: ResumeCategory;
  tags?: string[];
  targetArchetypes?: RoleArchetype[];
  skills?: string[];
  resumeText?: string;
  resumeLatex?: string;
  resumeFile?: StoredFile | null;
  isDefault?: boolean;
}

export function summarizeResume(r: Resume): ResumeSummaryDTO {
  const lint = lintResume(r.resumeText || "");
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    category: r.category,
    tags: r.tags,
    targetArchetypes: r.targetArchetypes,
    skills: r.skills,
    words: lint.words,
    pageFit: lint.pageFit,
    hasLatex: !!r.resumeLatex?.trim(),
    fileName: r.resumeFile?.filename ?? null,
    isDefault: r.isDefault,
    updatedAt: new Date(r.updatedAt as string | Date).toISOString(),
  };
}

export async function listResumes(repo: Repository, tenantId: string): Promise<Resume[]> {
  await ensureTenant(repo, tenantId);
  return repo.listResumes(tenantId);
}

/** Resolve a résumé by UUID or slug (case-insensitive). */
export async function resolveResumeVariant(repo: Repository, tenantId: string, idOrSlug: string): Promise<Resume | null> {
  const trimmed = idOrSlug.trim();
  if (!trimmed) return null;
  return (await repo.getResumeBySlug(tenantId, trimmed)) ?? (await repo.getResume(tenantId, trimmed));
}

export async function saveResumeVariant(repo: Repository, tenantId: string, input: SaveResumeInput): Promise<Resume> {
  await ensureTenant(repo, tenantId);
  const slug = normalizeResumeSlug(input.slug || input.name);
  if (!slug) throw new Error("Résumé slug is required.");
  const existing = (input.id ? await repo.getResume(tenantId, input.id) : null) ?? (await repo.getResumeBySlug(tenantId, slug));
  const currentList = await repo.listResumes(tenantId);

  const category: ResumeCategory = input.category ?? existing?.category ?? "custom";
  const resumeText = input.resumeText !== undefined ? input.resumeText : (existing?.resumeText ?? "");
  const resumeLatex = input.resumeLatex !== undefined ? input.resumeLatex : (existing?.resumeLatex ?? "");
  const skills =
    input.skills !== undefined
      ? input.skills
      : existing?.skills.length && input.resumeText === undefined
        ? existing.skills
        : [...skillsInText(resumeText)];
  const targetArchetypes =
    input.targetArchetypes !== undefined
      ? input.targetArchetypes
      : existing?.targetArchetypes.length
        ? existing.targetArchetypes
        : defaultArchetypesForCategory(category);

  const textChanged = !existing || existing.resumeText !== resumeText || JSON.stringify(existing.skills) !== JSON.stringify(skills) || JSON.stringify(existing.targetArchetypes) !== JSON.stringify(targetArchetypes);
  const now = new Date();
  const resume: Resume = {
    id: existing?.id ?? input.id ?? randomUUID(),
    tenantId,
    slug,
    name: input.name.trim() || existing?.name || slug,
    category,
    tags: input.tags ?? existing?.tags ?? [],
    targetArchetypes,
    skills,
    resumeText,
    resumeLatex,
    resumeFile: input.resumeFile !== undefined ? input.resumeFile : (existing?.resumeFile ?? null),
    // invalidate cached embedding whenever the résumé content/skills/archetypes changed
    embedding: textChanged ? null : (existing?.embedding ?? null),
    isDefault: input.isDefault !== undefined ? input.isDefault : (existing?.isDefault ?? currentList.length === 0),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  return repo.saveResume(resume);
}

/** Import an uploaded résumé file (PDF, DOCX, LaTeX, Markdown, TXT) as a named base résumé. */
export async function importResumeVariant(
  repo: Repository,
  files: FileStore | null,
  tenantId: string,
  input: {
    filename: string;
    bytes: Uint8Array;
    mime?: string;
    slug?: string;
    name?: string;
    category?: ResumeCategory;
    targetArchetypes?: RoleArchetype[];
    tags?: string[];
    isDefault?: boolean;
  },
): Promise<Resume> {
  await ensureTenant(repo, tenantId);
  const mime = input.mime ?? guessMime(input.filename);
  const extracted = await extractResume({ bytes: input.bytes, filename: input.filename, mime });
  const storedFile = files
    ? await files.put(tenantId, "resume", input.filename, input.bytes, mime)
    : null;
  const stem = input.filename.replace(/\.[^.]+$/, "");
  const slug = normalizeResumeSlug(input.slug || stem || "resume");
  const name = (input.name || stem || slug).trim();
  const isTex = /\.tex$/i.test(input.filename);
  const rawTex = isTex ? Buffer.from(input.bytes).toString("utf8") : undefined;
  return saveResumeVariant(repo, tenantId, {
    slug,
    name,
    category: input.category,
    tags: input.tags,
    targetArchetypes: input.targetArchetypes,
    resumeText: extracted.text,
    ...(rawTex !== undefined ? { resumeLatex: rawTex } : {}),
    resumeFile: storedFile,
    isDefault: input.isDefault,
  });
}

/**
 * Import all base résumés from a Resume Workspace `seed.json` export.
 * Re-importing updates existing résumés in place by slug (idempotent).
 */
export async function importResumeWorkspace(
  repo: Repository,
  tenantId: string,
  rawSeed: unknown,
  opts: { includeCompany?: boolean } = {},
): Promise<{ imported: Resume[]; count: number }> {
  await ensureTenant(repo, tenantId);
  const parsed = parseWorkspaceSeed(rawSeed, opts);
  if (!parsed.length) throw new Error("No base résumés found in workspace seed.json.");

  const existing = await repo.listResumes(tenantId);
  const hasDefault = existing.some((r) => r.isDefault);
  const imported: Resume[] = [];

  for (let i = 0; i < parsed.length; i++) {
    const item = parsed[i]!;
    const makeDefault = !hasDefault && (item.slug === "backend" || (i === 0 && !parsed.some((x) => x.slug === "backend")));
    const saved = await saveResumeVariant(repo, tenantId, {
      slug: item.slug,
      name: item.name,
      category: item.category,
      tags: item.tags,
      targetArchetypes: item.targetArchetypes,
      skills: item.skills,
      resumeText: item.resumeText,
      resumeLatex: item.resumeLatex,
      ...(makeDefault ? { isDefault: true } : {}),
    });
    imported.push(saved);
  }
  return { imported, count: imported.length };
}

export async function setDefaultResumeVariant(repo: Repository, tenantId: string, idOrSlug: string): Promise<Resume> {
  await ensureTenant(repo, tenantId);
  const target = await resolveResumeVariant(repo, tenantId, idOrSlug);
  if (!target) throw new Error(`Résumé "${idOrSlug}" not found.`);
  await repo.setDefaultResume(tenantId, target.id);
  return { ...target, isDefault: true };
}

export async function deleteResumeVariant(repo: Repository, tenantId: string, idOrSlug: string): Promise<boolean> {
  await ensureTenant(repo, tenantId);
  const target = await resolveResumeVariant(repo, tenantId, idOrSlug);
  if (!target) return false;
  await repo.deleteResume(tenantId, target.id);
  if (target.isDefault) {
    const rest = await repo.listResumes(tenantId);
    if (rest[0]) await repo.setDefaultResume(tenantId, rest[0].id);
  }
  return true;
}

function guessMime(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (lower.endsWith(".tex")) return "application/x-tex";
  if (lower.endsWith(".md")) return "text/markdown";
  return "text/plain";
}
