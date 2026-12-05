"use client";

import { useState } from "react";
import type { ResumeCategory } from "@jobflow/core";
import type { ResumeSummaryDTO } from "@jobflow/service";
import { Badge, Banner, Button } from "./ui";

const CATEGORIES: ReadonlyArray<{ id: ResumeCategory; label: string }> = [
  { id: "backend", label: "backend" },
  { id: "ai", label: "ai / ml" },
  { id: "startup", label: "startup" },
  { id: "platform", label: "platform / infra" },
  { id: "fullstack", label: "fullstack" },
  { id: "frontend", label: "frontend" },
  { id: "data", label: "data" },
  { id: "mobile", label: "mobile" },
  { id: "custom", label: "custom" },
];

function pageFitLabel(r: ResumeSummaryDTO): { text: string; tone: "good" | "warn" | "neutral" } {
  if (r.pageFit === "long") return { text: `${r.words} words · over 1 page`, tone: "warn" };
  if (r.pageFit === "short") return { text: `${r.words} words · short`, tone: "neutral" };
  return { text: `${r.words} words · fits 1 page`, tone: "good" };
}

/**
 * Multi-résumé profile manager on Profile → Base résumés.
 * Lets the user maintain named base résumés (backend, ai, startup, platform…),
 * upload files (PDF/DOCX/MD/TEX/TXT), import a Resume Workspace `seed.json`,
 * set a default, delete variants, and re-rank jobs against them.
 */
export function ResumesManager({ initialResumes }: { initialResumes: ResumeSummaryDTO[] }) {
  const [resumes, setResumes] = useState<ResumeSummaryDTO[]>(initialResumes);
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState<ResumeCategory>("backend");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null);

  const say = (text: string, bad = false) => setNotice({ text, bad });

  async function uploadVariant(file: File) {
    setBusy("upload");
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (slug.trim()) fd.append("slug", slug.trim());
      if (name.trim()) fd.append("name", name.trim());
      fd.append("category", category);
      fd.append("rerank", "1");
      const res = await fetch("/api/resumes", { method: "POST", body: fd });
      const body = (await res.json().catch(() => ({}))) as {
        resume?: ResumeSummaryDTO;
        resumes?: ResumeSummaryDTO[];
        error?: string;
      };
      if (!res.ok) return say(body.error ?? "Couldn't import that résumé file.", true);
      if (body.resumes) setResumes(body.resumes);
      setSlug("");
      setName("");
      say(`Saved “${body.resume?.name ?? file.name}” (${body.resume?.slug ?? ""}) and re-ranked your jobs.`);
    } catch (e) {
      say((e as Error).message || "Upload failed.", true);
    } finally {
      setBusy(null);
    }
  }

  async function importWorkspaceSeed(file: File) {
    setBusy("workspace");
    setNotice(null);
    try {
      const raw = await file.text();
      let workspace: unknown;
      try {
        workspace = JSON.parse(raw);
      } catch {
        return say("That file isn't valid JSON. Export seed.json from Resume Workspace and try again.", true);
      }
      const res = await fetch("/api/resumes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspace, rerank: true }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        count?: number;
        resumes?: ResumeSummaryDTO[];
        error?: string;
      };
      if (!res.ok) return say(body.error ?? "Couldn't import Resume Workspace seed.json.", true);
      if (body.resumes) setResumes(body.resumes);
      const n = body.count ?? 0;
      say(`Imported ${n} base résumé${n === 1 ? "" : "s"} from ${file.name} and re-ranked your jobs.`);
    } catch (e) {
      say((e as Error).message || "Import failed.", true);
    } finally {
      setBusy(null);
    }
  }

  async function setDefault(r: ResumeSummaryDTO) {
    setBusy(`default:${r.id}`);
    setNotice(null);
    try {
      const res = await fetch(`/api/resumes/${encodeURIComponent(r.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ isDefault: true }),
      });
      const body = (await res.json().catch(() => ({}))) as { resumes?: ResumeSummaryDTO[]; error?: string };
      if (!res.ok) return say(body.error ?? "Couldn't set default résumé.", true);
      if (body.resumes) setResumes(body.resumes);
      say(`“${r.name}” (${r.slug}) is now your default base résumé.`);
    } finally {
      setBusy(null);
    }
  }

  async function removeVariant(r: ResumeSummaryDTO) {
    if (!window.confirm(`Delete base résumé “${r.name}” (${r.slug})?`)) return;
    setBusy(`delete:${r.id}`);
    setNotice(null);
    try {
      const res = await fetch(`/api/resumes/${encodeURIComponent(r.id)}?rerank=1`, { method: "DELETE" });
      const body = (await res.json().catch(() => ({}))) as { resumes?: ResumeSummaryDTO[]; error?: string };
      if (!res.ok) return say(body.error ?? "Couldn't delete résumé.", true);
      if (body.resumes) setResumes(body.resumes);
      say(`Deleted “${r.name}” and re-ranked your jobs.`);
    } finally {
      setBusy(null);
    }
  }

  async function rerankJobs() {
    setBusy("rerank");
    setNotice(null);
    try {
      const res = await fetch("/api/resumes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rerankOnly: true }),
      });
      const body = (await res.json().catch(() => ({}))) as { ranked?: boolean; resumes?: ResumeSummaryDTO[]; error?: string };
      if (!res.ok) return say(body.error ?? "Couldn't re-rank jobs.", true);
      if (body.resumes) setResumes(body.resumes);
      say(
        body.ranked
          ? `Re-ranked your jobs across ${resumes.length} base résumé${resumes.length === 1 ? "" : "s"}.`
          : "Profile isn't onboarded yet — add your résumé details below first.",
        !body.ranked,
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card-block resumes-mgr" id="resumes">
      <div className="resumes-mgr__head">
        <div>
          <h2>Base résumés</h2>
          <p className="hint">
            Maintain separate résumés per track (e.g. <code>backend</code>, <code>ai</code>, <code>startup</code>, <code>platform</code>).
            Every job is scored against each one — the strongest wins and tells you whether to apply as-is or tailor.
          </p>
        </div>
        <Button
          size="sm"
          icon="refresh"
          onClick={rerankJobs}
          disabled={busy !== null}
          title="Re-score all jobs against your current base résumés"
        >
          {busy === "rerank" ? "re-ranking…" : "Re-rank jobs"}
        </Button>
      </div>

      {notice && (
        <Banner tone={notice.bad ? "bad" : "good"} live className="resumes-mgr__notice">
          {notice.text}
        </Banner>
      )}

      {resumes.length === 0 ? (
        <p className="empty-note">
          No named base résumés yet — JobFlow is scoring against the single résumé below. Upload a track résumé or import a Resume Workspace{" "}
          <code>seed.json</code> to enable multi-résumé matching.
        </p>
      ) : (
        <ul className="resumes-list">
          {resumes.map((r) => {
            const fit = pageFitLabel(r);
            return (
              <li key={r.id} className="resumes-item" data-default={r.isDefault || undefined}>
                <div className="resumes-item__main">
                  <div className="resumes-item__title">
                    <strong>{r.name}</strong>
                    <code className="resumes-item__slug">{r.slug}</code>
                    {r.isDefault && <Badge tone="good">default</Badge>}
                    <Badge>{r.category}</Badge>
                    {r.hasLatex && <Badge tone="info">LaTeX</Badge>}
                  </div>
                  <div className="resumes-item__meta">
                    <Badge tone={fit.tone}>{fit.text}</Badge>
                    <span
                      className="hint"
                      title={r.skills.length > 0 ? r.skills.slice(0, 20).join(", ") : "No skills detected"}
                    >
                      {r.skills.length} skill{r.skills.length === 1 ? "" : "s"}
                    </span>
                    {r.fileName && <span className="hint">file: {r.fileName}</span>}
                  </div>
                </div>
                <div className="resumes-item__actions">
                  {!r.isDefault && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy !== null}
                      onClick={() => void setDefault(r)}
                    >
                      {busy === `default:${r.id}` ? "saving…" : "Set default"}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="btn--danger-quiet"
                    disabled={busy !== null}
                    onClick={() => void removeVariant(r)}
                  >
                    {busy === `delete:${r.id}` ? "deleting…" : "Delete"}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="resumes-add">
        <div className="field-row">
          <label>
            slug <span className="hint">(optional)</span>
            <input
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="e.g. ai, backend, startup"
              disabled={busy !== null}
            />
          </label>
          <label>
            name <span className="hint">(optional)</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. AI / LLM Engineer"
              disabled={busy !== null}
            />
          </label>
          <label>
            category
            <select
              className="select"
              value={category}
              onChange={(e) => setCategory(e.target.value as ResumeCategory)}
              disabled={busy !== null}
            >
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="resumes-add__btns">
          <label className="upload-btn">
            {busy === "upload" ? "uploading…" : "↑ Upload résumé file (PDF / DOCX / .md / .tex)"}
            <input
              type="file"
              accept=".pdf,.docx,.tex,.md,.txt,application/pdf,text/plain,text/markdown,text/x-tex"
              disabled={busy !== null}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void uploadVariant(f);
                e.target.value = "";
              }}
            />
          </label>
          <label className="upload-btn upload-btn--secondary">
            {busy === "workspace" ? "importing…" : "↑ Import Resume Workspace seed.json"}
            <input
              type="file"
              accept=".json,application/json"
              disabled={busy !== null}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importWorkspaceSeed(f);
                e.target.value = "";
              }}
            />
          </label>
        </div>
      </div>
    </section>
  );
}
