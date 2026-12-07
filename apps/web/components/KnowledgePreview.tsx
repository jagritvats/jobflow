"use client";

import { useId, useState } from "react";
import type { KnowledgeSelection } from "@jobflow/core";
import { Badge, Button, Skeleton } from "./ui";

type Preview = Omit<KnowledgeSelection, "rules"> & {
  rules: Array<{ id: string; title: string; body: string }>;
  posting?: { id: string; title: string; companyName: string };
};

const EXCERPT = 320;

/**
 * "What will a draft for this job get?" — the wording rules and knowledge-base chunks the
 * tailor selects for this posting (the same selection generation uses), so the person sees
 * what a draft rests on before making one. Loaded on demand; nothing is generated.
 */
export function KnowledgePreview({ postingId }: { postingId: string }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const panelId = useId();

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const r = await fetch(`/api/knowledge/preview?postingId=${encodeURIComponent(postingId)}`, { cache: "no-store" });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) setError((body as { error?: string }).error ?? "Couldn't load the preview.");
      else setData(body as Preview);
    } catch (e) {
      setError((e as Error).message || "Couldn't load the preview.");
    } finally {
      setLoading(false);
    }
  }

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && !data && !loading) void load();
  };

  const empty = data && data.rules.length === 0 && data.chunks.length === 0;

  return (
    <div className="kb-preview">
      <Button size="sm" variant="ghost" onClick={toggle} aria-expanded={open} aria-controls={panelId}>
        {open ? "Hide" : "What will a draft for this job get?"}
      </Button>
      {open && (
        <div className="kb-preview__body" id={panelId} aria-live="polite" aria-busy={loading || undefined}>
          {loading ? (
            <div role="status">
              <span className="sr-only">Loading…</span>
              <Skeleton lines={3} />
            </div>
          ) : error ? (
            <p className="auth-error" role="alert">
              {error}
            </p>
          ) : empty ? (
            <p className="empty-note">
              Nothing from your knowledge base — drafts for this job use your résumé, Evidence Bank and skills only.{" "}
              <a href="/profile#knowledge">Add notes or wording rules</a>.
            </p>
          ) : data ? (
            <>
              <p className="hint">
                Besides your résumé, Evidence Bank and skills, a draft for this job is handed{" "}
                {data.rules.length > 0 && (
                  <>
                    <b>{data.rules.length}</b> wording rule{data.rules.length === 1 ? "" : "s"}
                    {data.chunks.length > 0 ? " and " : ""}
                  </>
                )}
                {data.chunks.length > 0 && (
                  <>
                    <b>{data.chunks.length}</b> passage{data.chunks.length === 1 ? "" : "s"} from your notes
                  </>
                )}
                . It may rephrase these, never add to them.
              </p>
              {data.rules.length > 0 && (
                <div className="kb-preview__group">
                  <h3 className="kb-preview__h">Wording rules (whole)</h3>
                  <ul className="kb-preview__list">
                    {data.rules.map((r) => (
                      <li key={r.id}>
                        <Badge tone="info">rules</Badge> {r.title}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {data.skippedRules.length > 0 && (
                <p className="hint kb-preview__warn">
                  Left out — didn't fit alongside the rest: {data.skippedRules.join(", ")}. Shorten them on{" "}
                  <a href="/profile#knowledge">Profile → Knowledge base</a>.
                </p>
              )}
              {data.chunks.length > 0 && (
                <div className="kb-preview__group">
                  <h3 className="kb-preview__h">From your notes</h3>
                  <ul className="kb-preview__list">
                    {data.chunks.map((ch, i) => (
                      <li key={`${ch.docId}-${i}`} className="kb-preview__chunk">
                        <details>
                          <summary>
                            <b>{ch.title}</b>
                            {ch.heading && ch.heading !== ch.title ? <span className="hint"> › {ch.heading}</span> : null}
                          </summary>
                          <p className="kb-preview__text">{ch.text}</p>
                        </details>
                        {ch.text.length > 0 && (
                          <p className="kb-preview__excerpt hint" aria-hidden="true">
                            {ch.text.length > EXCERPT ? `${ch.text.slice(0, EXCERPT).trimEnd()}…` : ch.text}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
