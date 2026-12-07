import type { Application, Profile, Resume, StoredFile } from "../schema/entities.js";

/**
 * Which file the form-filler attaches for one application (§7.1) — the ONE resolver the
 * apply plan (service) and the local agent's form_fill share, so the plan a person reviews
 * is the file that gets attached. Pure: file-system answers are handed in.
 *
 * Order:
 *   1. this application's tailored PDF (made for THIS role)
 *   2. the chosen résumé: `application.baseResumeId`, else the recommended (winning) résumé
 *   3. nothing chosen: the default résumé's file → `contact.resumePath` → the profile's upload
 *
 * Never a silent swap: when a résumé WAS chosen (or a tailored PDF recorded) and its file is
 * missing, the answer is `none` with a reason, not some other résumé's PDF — a backend PDF
 * sent to an AI role is worse than an empty upload field the person fills at review.
 */
export type ResumeAttachmentSource = "tailored" | "resume" | "profile" | "none";

export interface ResumeAttachment {
  source: ResumeAttachmentSource;
  /** the base résumé the file belongs to (source "resume"), or the chosen one that has no file ("none") */
  resumeId?: string;
  resumeSlug?: string;
  resumeName?: string;
  /** absolute path to attach; on "none" it may name the missing file, for the message */
  path?: string;
  /** why nothing is attached (source "none"), in words a person can act on */
  reason?: string;
}

export interface ResumeAttachmentInput {
  application: Pick<Application, "tailoredResumeUrl" | "baseResumeId"> | null;
  resumes: readonly Resume[];
  profile: Pick<Profile, "prefs" | "resumeFile">;
  /** the posting's winning résumé (`match.resumeId`), when multi-résumé scoring ran */
  recommendedResumeId?: string | null;
  /** does a plain path exist as a file (tailored PDF, `contact.resumePath`) */
  fileExists: (path: string) => boolean;
  /** local path of a stored upload (FileStore key → path), null when it isn't on disk; default: none */
  storedPath?: (file: StoredFile) => string | null;
}

function label(r: Resume): string {
  return r.name && r.name !== r.slug ? `${r.name} (${r.slug})` : r.slug;
}

export function resolveResumeAttachment(input: ResumeAttachmentInput): ResumeAttachment {
  const { application, resumes, profile, fileExists } = input;
  const storedPath = input.storedPath ?? (() => null);

  const tailored = application?.tailoredResumeUrl?.trim();
  if (tailored) {
    if (fileExists(tailored)) return { source: "tailored", path: tailored };
    // the role-specific PDF is gone: the base file would be a different (untailored) document
    return {
      source: "none",
      path: tailored,
      reason: `The tailored PDF for this application is missing (${tailored}) — recompile it with tailor --pdf, or clear it to use your base résumé.`,
    };
  }

  const byId = new Map(resumes.map((r) => [r.id, r]));
  const chosen =
    (application?.baseResumeId ? byId.get(application.baseResumeId) : undefined) ??
    (input.recommendedResumeId ? byId.get(input.recommendedResumeId) : undefined);
  if (chosen) return fromResume(chosen, storedPath, true);

  // nothing chosen: the default résumé, then the legacy single-profile file
  const fallback = resumes.find((r) => r.isDefault) ?? resumes[0];
  if (fallback?.resumeFile) {
    const hit = fromResume(fallback, storedPath, false);
    if (hit.source === "resume") return hit;
  }
  const explicit = profile.prefs.contact.resumePath?.trim();
  if (explicit) {
    if (fileExists(explicit)) return { source: "profile", path: explicit };
    return { source: "none", path: explicit, reason: `Your résumé path (${explicit}) doesn't exist — fix it in Settings › Contact or upload a résumé.` };
  }
  if (profile.resumeFile) {
    const p = storedPath(profile.resumeFile);
    if (p) return { source: "profile", path: p };
    return { source: "none", reason: `Your uploaded résumé (${profile.resumeFile.filename}) is missing from disk — upload it again.` };
  }
  if (fallback) return fromResume(fallback, storedPath, true);
  return { source: "none", reason: "No résumé file to attach — upload one (or compile one with tailor --pdf)." };
}

function fromResume(r: Resume, storedPath: (file: StoredFile) => string | null, strict: boolean): ResumeAttachment {
  const who = { resumeId: r.id, resumeSlug: r.slug, resumeName: r.name };
  if (r.resumeFile) {
    const p = storedPath(r.resumeFile);
    if (p) return { source: "resume", path: p, ...who };
    return { source: "none", ...who, reason: `${label(r)}'s file (${r.resumeFile.filename}) is missing from disk — upload it again.` };
  }
  return {
    source: "none",
    ...who,
    reason: strict
      ? `${label(r)} has no file — compile it with tailor --pdf or upload one.`
      : `${label(r)} has no file.`,
  };
}
