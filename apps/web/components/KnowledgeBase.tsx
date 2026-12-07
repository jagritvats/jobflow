"use client";

import { useId, useState } from "react";
import type { KnowledgeDoc } from "@jobflow/core";
import { Badge, Banner, Button } from "./ui";

/** a knowledge doc as it crosses the wire (dates are strings) */
export type KnowledgeDocDTO = Omit<KnowledgeDoc, "updatedAt"> & { updatedAt: string | Date };

type ImportResult = { id: string; title: string; action: "added" | "updated" };

const MAX_FILES = 50;
const MAX_CHARS = 500_000;

function sizeText(body: string): string {
  const words = body.trim() ? body.trim().split(/\s+/).length : 0;
  const kb = body.length / 1024;
  return `${words.toLocaleString()} word${words === 1 ? "" : "s"} · ${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
}

/** a paste with no title gets its first line as a name, so two untitled pastes don't overwrite each other */
function pasteName(title: string, text: string): string {
  if (title.trim()) return title.trim().slice(0, 200);
  const first = text
    .split(/\r?\n/)
    .map((l) => l.replace(/^#+\s*/, "").trim())
    .find(Boolean);
  return (first ?? `Pasted note ${new Date().toISOString().slice(0, 16).replace("T", " ")}`).slice(0, 80);
}

function importSummary(imported: ImportResult[], skipped = 0): string {
  const added = imported.filter((i) => i.action === "added").length;
  const updated = imported.length - added;
  const parts = [added ? `added ${added}` : "", updated ? `updated ${updated}` : "", skipped ? `skipped ${skipped} empty` : ""].filter(Boolean);
  const names = imported
    .slice(0, 4)
    .map((i) => `“${i.title}”`)
    .join(", ");
  const more = imported.length > 4 ? ` and ${imported.length - 4} more` : "";
  return `${parts.join(", ").replace(/^./, (c) => c.toUpperCase())}: ${names}${more}.`;
}

/**
 * Profile → Knowledge base: the candidate's own long-form material that drafts draw on —
 * project write-ups, the story behind a résumé line, and wording rules ("never say
 * 'spearheaded'"). Notes are retrieved per job (only the chunks that bear on it); rules go
 * whole into every draft. Off = kept here, never used. Generation rephrases this material,
 * never extends it (invariant #3).
 */
export function KnowledgeBase({ initialDocs }: { initialDocs: KnowledgeDocDTO[] }) {
  const [docs, setDocs] = useState<KnowledgeDocDTO[]>(initialDocs);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null);
  const [editing, setEditing] = useState<{ id: string; title: string; body: string; tags: string } | null>(null);
  const [asRules, setAsRules] = useState(false);
  const [asOff, setAsOff] = useState(false);
  const [pasteTitle, setPasteTitle] = useState("");
  const [pasteText, setPasteText] = useState("");
  const ids = useId();

  const say = (text: string, bad = false) => setNotice({ text, bad });
  const enabledCount = docs.filter((d) => d.enabled).length;
  const rulesCount = docs.filter((d) => d.enabled && d.kind === "rules").length;

  async function sendImport(files: Array<{ name: string; text: string }>, what: string) {
    setBusy(what);
    setNotice(null);
    try {
      const res = await fetch("/api/knowledge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ files, ...(asRules ? { rules: true } : {}), ...(asOff ? { off: true } : {}) }),
      });
      const body = (await res.json().catch(() => ({}))) as { imported?: ImportResult[]; skipped?: number; docs?: KnowledgeDocDTO[]; error?: string };
      if (!res.ok) {
        say(body.error ?? "Couldn't import that.", true);
        return false;
      }
      if (body.docs) setDocs(body.docs);
      say(importSummary(body.imported ?? [], body.skipped ?? 0));
      return true;
    } catch (e) {
      say((e as Error).message || "Import failed.", true);
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function importFiles(list: FileList) {
    const files = Array.from(list);
    if (files.length > MAX_FILES) return say(`Import at most ${MAX_FILES} files at a time.`, true);
    const tooBig = files.find((f) => f.size > MAX_CHARS * 4);
    if (tooBig) return say(`“${tooBig.name}” is too large for the knowledge base.`, true);
    const read = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })));
    const long = read.find((f) => f.text.length > MAX_CHARS);
    if (long) return say(`“${long.name}” is too long (over ${MAX_CHARS.toLocaleString()} characters) — split it into smaller notes.`, true);
    await sendImport(read, "import");
  }

  async function addPaste() {
    if (!pasteText.trim()) return say("Paste some text first.", true);
    const ok = await sendImport([{ name: pasteName(pasteTitle, pasteText), text: pasteText }], "paste");
    if (ok) {
      setPasteTitle("");
      setPasteText("");
    }
  }

  async function patch(doc: KnowledgeDocDTO, change: Partial<Pick<KnowledgeDocDTO, "title" | "body" | "tags" | "kind" | "enabled">>, done: string) {
    setBusy(`patch:${doc.id}`);
    setNotice(null);
    // optimistic: the switch moves at once and moves back if the save fails
    const before = docs;
    setDocs((ds) => ds.map((d) => (d.id === doc.id ? { ...d, ...change } : d)));
    try {
      const res = await fetch(`/api/knowledge/${encodeURIComponent(doc.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(change),
      });
      const body = (await res.json().catch(() => ({}))) as { docs?: KnowledgeDocDTO[]; error?: string };
      if (!res.ok) {
        setDocs(before);
        say(body.error ?? "Couldn't save that change.", true);
        return false;
      }
      if (body.docs) setDocs(body.docs);
      say(done);
      return true;
    } catch (e) {
      setDocs(before);
      say((e as Error).message || "Couldn't save that change.", true);
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function remove(doc: KnowledgeDocDTO) {
    if (!window.confirm(`Delete “${doc.title}” from your knowledge base? Drafts made from it keep their text.`)) return;
    setBusy(`delete:${doc.id}`);
    setNotice(null);
    try {
      const res = await fetch(`/api/knowledge/${encodeURIComponent(doc.id)}`, { method: "DELETE" });
      const body = (await res.json().catch(() => ({}))) as { docs?: KnowledgeDocDTO[]; error?: string };
      if (!res.ok) return say(body.error ?? "Couldn't delete it.", true);
      setDocs(body.docs ?? docs.filter((d) => d.id !== doc.id));
      if (editing?.id === doc.id) setEditing(null);
      say(`Deleted “${doc.title}”.`);
    } finally {
      setBusy(null);
    }
  }

  async function saveEdit() {
    if (!editing) return;
    const doc = docs.find((d) => d.id === editing.id);
    if (!doc) return setEditing(null);
    if (!editing.title.trim()) return say("A title can't be empty.", true);
    const tags = editing.tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const ok = await patch(doc, { title: editing.title.trim(), body: editing.body, tags }, `Saved “${editing.title.trim()}”.`);
    if (ok) setEditing(null);
  }

  return (
    <section className="card-block resumes-mgr kb" id="knowledge">
      <div className="resumes-mgr__head">
        <div>
          <h2>Knowledge base</h2>
          <p className="hint">
            Your own long-form material — project write-ups, the story behind a résumé line — and <b>wording rules</b> (how you do and don't
            want to sound). Drafts get the notes that bear on each job, and every on rule; they rephrase it, never add to it. Turn a doc off to
            keep it here unused.
          </p>
        </div>
        {docs.length > 0 && (
          <p className="kb__count hint" aria-live="polite">
            {enabledCount} of {docs.length} on · {rulesCount} rule{rulesCount === 1 ? "" : "s"}
          </p>
        )}
      </div>

      {notice && (
        <Banner tone={notice.bad ? "bad" : "good"} live className="resumes-mgr__notice">
          {notice.text}
        </Banner>
      )}

      {docs.length === 0 ? (
        <p className="empty-note">
          Nothing here yet. Import Markdown or text files below — a front-matter block (<code>title</code>, <code>tags</code>,{" "}
          <code>kind: rules</code>) is read if present, else the first <code># heading</code> becomes the title.
        </p>
      ) : (
        <ul className="resumes-list kb-list">
          {docs.map((d) => {
            const isEditing = editing?.id === d.id;
            const rowBusy = busy === `patch:${d.id}` || busy === `delete:${d.id}`;
            const titleId = `${ids}-t-${d.id}`;
            return (
              <li key={d.id} className="resumes-item kb-item" data-off={!d.enabled || undefined} aria-labelledby={titleId}>
                <div className="resumes-item__main">
                  <div className="resumes-item__title">
                    <strong id={titleId}>{d.title}</strong>
                    <Badge tone={d.kind === "rules" ? "info" : "neutral"} title={d.kind === "rules" ? "Wording rules: sent whole with every draft" : "Notes: the parts that bear on a job are sent with its drafts"}>
                      {d.kind}
                    </Badge>
                    {!d.enabled && <Badge tone="warn">off</Badge>}
                  </div>
                  <div className="resumes-item__meta">
                    <span className="hint">{sizeText(d.body)}</span>
                    {d.tags.length > 0 && (
                      <span className="kb-item__tags">
                        {d.tags.map((t) => (
                          <span key={t} className="match__skill">
                            {t}
                          </span>
                        ))}
                      </span>
                    )}
                  </div>
                </div>
                <div className="resumes-item__actions">
                  <label className="toggle kb-item__switch">
                    <input
                      type="checkbox"
                      checked={d.enabled}
                      disabled={busy !== null}
                      onChange={(e) => void patch(d, { enabled: e.target.checked }, e.target.checked ? `“${d.title}” is on — drafts can use it.` : `“${d.title}” is off — kept, but drafts won't use it.`)}
                    />
                    <span>used in drafts</span>
                  </label>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy !== null}
                    onClick={() => void patch(d, { kind: d.kind === "rules" ? "notes" : "rules" }, d.kind === "rules" ? `“${d.title}” is now notes.` : `“${d.title}” is now a wording rule.`)}
                    title={d.kind === "rules" ? "Treat it as notes: only the parts relevant to a job are used" : "Treat it as wording rules: sent whole with every draft"}
                  >
                    {d.kind === "rules" ? "Mark as notes" : "Mark as rules"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="pencil"
                    disabled={busy !== null}
                    aria-expanded={isEditing}
                    aria-controls={`${ids}-e-${d.id}`}
                    onClick={() => setEditing(isEditing ? null : { id: d.id, title: d.title, body: d.body, tags: d.tags.join(", ") })}
                  >
                    {isEditing ? "Close" : "Edit"}
                  </Button>
                  <Button size="sm" variant="ghost" className="btn--danger-quiet" disabled={busy !== null} onClick={() => void remove(d)}>
                    {busy === `delete:${d.id}` ? "deleting…" : "Delete"}
                  </Button>
                </div>
                {isEditing && editing && (
                  <div className="kb-editor" id={`${ids}-e-${d.id}`}>
                    <div className="field-row">
                      <label>
                        title
                        <input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} disabled={rowBusy} />
                      </label>
                      <label>
                        tags <span className="hint">(comma-separated)</span>
                        <input value={editing.tags} onChange={(e) => setEditing({ ...editing, tags: e.target.value })} disabled={rowBusy} placeholder="e.g. payments, kafka" />
                      </label>
                    </div>
                    <label className="kb-editor__body">
                      <span className="kb-editor__label">text (Markdown)</span>
                      <textarea
                        className="textarea textarea--mono"
                        rows={14}
                        value={editing.body}
                        onChange={(e) => setEditing({ ...editing, body: e.target.value })}
                        disabled={rowBusy}
                        spellCheck
                      />
                    </label>
                    <div className="kb-editor__actions">
                      <Button size="sm" variant="primary" onClick={() => void saveEdit()} disabled={rowBusy}>
                        {busy === `patch:${d.id}` ? "saving…" : "Save"}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditing(null)} disabled={rowBusy}>
                        Cancel
                      </Button>
                      <span className="hint">{sizeText(editing.body)}</span>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="resumes-add kb-import">
        <fieldset className="kb-import__opts">
          <legend className="sr-only">Import options</legend>
          <label className="toggle">
            <input type="checkbox" checked={asRules} onChange={(e) => setAsRules(e.target.checked)} disabled={busy !== null} />
            <span>import as wording rules</span>
          </label>
          <label className="toggle">
            <input type="checkbox" checked={asOff} onChange={(e) => setAsOff(e.target.checked)} disabled={busy !== null} />
            <span>import switched off</span>
          </label>
        </fieldset>
        <div className="resumes-add__btns">
          <label className="upload-btn">
            {busy === "import" ? "importing…" : "↑ Import files (.md / .txt, several at once)"}
            <input
              type="file"
              multiple
              accept=".md,.markdown,.txt,text/markdown,text/plain"
              disabled={busy !== null}
              onChange={(e) => {
                const list = e.target.files;
                if (list && list.length) void importFiles(list);
                e.target.value = "";
              }}
            />
          </label>
          <span className="hint">Re-importing a file with the same name updates it.</span>
        </div>
        <div className="kb-paste">
          <div className="field-row">
            <label>
              or paste a note — title <span className="hint">(optional)</span>
              <input value={pasteTitle} onChange={(e) => setPasteTitle(e.target.value)} placeholder="e.g. Payments rewrite — the full story" disabled={busy !== null} />
            </label>
          </div>
          <label className="kb-editor__body">
            <span className="sr-only">Note text</span>
            <textarea
              className="textarea textarea--mono"
              rows={6}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={"# What I actually did on the payments rewrite\n\nThe write-up a résumé line can't hold…"}
              disabled={busy !== null}
            />
          </label>
          <div className="kb-editor__actions">
            <Button size="sm" icon="plus" onClick={() => void addPaste()} disabled={busy !== null || !pasteText.trim()}>
              {busy === "paste" ? "adding…" : "Add note"}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
