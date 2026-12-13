"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { BASIS_LABEL, type InterviewOutlook, type InterviewOwnQuestion, type InterviewOwnReport, type InterviewProcess, type InterviewQuestion, type InterviewRound, type InterviewSource } from "@jobflow/core";
import { docUrl } from "@/lib/docs";
import { basisBadge, difficultyText, freshText, roundLabel, roundShort, sourceName, topicLabel } from "@/lib/interviewText";
import { Badge, Button, Skeleton } from "./ui";

const GUIDE = docUrl("guides/interview-research.md");

/** what the import / notes routes return (service `InterviewImportResult`), read defensively */
interface ImportResult {
  kept: { reports: number | Array<{ id?: string }>; questions: number | Array<{ id?: string }>; process: boolean };
  rejected: Array<{ item: unknown; reason: string }>;
  unknowns: string[];
}

const count = (v: number | unknown[] | undefined) => (Array.isArray(v) ? v.length : Number(v) || 0);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const LEVEL_LABEL: Record<string, string> = { warmup: "warm-up", core: "core", senior: "senior", curveball: "curveball" };
const FORMAT_LABEL: Record<string, string> = {
  coding: "coding",
  design: "design",
  verbal: "verbal",
  mcq: "multiple choice",
  take_home: "take-home",
  sql: "SQL",
  debugging: "debugging",
  other: "",
};
const ROUND_FORMAT: Record<string, string> = { online: "online", onsite: "onsite", phone: "phone", video: "video call", async: "async" };

function rejectedLabel(item: unknown): string {
  if (typeof item === "string") return item;
  if (item && typeof item === "object") {
    const o = item as Record<string, unknown>;
    for (const k of ["text", "label", "type", "roundType", "url"]) if (typeof o[k] === "string" && o[k]) return String(o[k]).slice(0, 120);
    try {
      return JSON.stringify(item).slice(0, 120);
    } catch {
      return "an item";
    }
  }
  return "an item";
}

/**
 * The Interview panel (job page and company page): what the hiring process looks like, how
 * we know (a basis badge on everything, sources linked, a guess always labelled a guess),
 * the online assessment, past questions by round, what's still unknown, and three ways to
 * research more — the person's own AI agent (copy the prompt, paste its JSON back, or MCP),
 * or pasting an interview experience. Loaded after the page renders; prep only, never a
 * ranking signal (invariant #4).
 */
export function InterviewPanel({
  postingId,
  companyId,
  companyName,
}: {
  /** the job page: this posting's scope */
  postingId?: string;
  /** the company page: company-wide */
  companyId?: string;
  companyName?: string;
}) {
  const headId = useId();
  const [outlook, setOutlook] = useState<InterviewOutlook | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const query = postingId ? `postingId=${encodeURIComponent(postingId)}` : `companyId=${encodeURIComponent(companyId ?? "")}`;

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await fetch(`/api/interview?${query}`, { cache: "no-store" });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) setError((body as { error?: string }).error ?? "Couldn't load the interview outlook.");
      else setOutlook(body as InterviewOutlook);
    } catch (e) {
      setError((e as Error).message || "Couldn't load the interview outlook.");
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  /** delete one of the caller's own items (the route only ever touches the caller's rows) */
  async function removeItem(kind: "report" | "question", id: string) {
    const r = await fetch(`/api/interview/${kind}/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (r.ok) await load();
  }
  const removeQuestion = (q: InterviewQuestion) => removeItem("question", q.id);

  const best = outlook?.best ?? null;
  const badge = best ? basisBadge(best.basis, { reportCount: best.reportCount, segment: best.scope.segment }) : null;

  return (
    <section className="card-block iv" aria-labelledby={headId} aria-busy={loading || undefined}>
      <div className="iv__head tailor-block-head">
        <h2 id={headId}>Interview</h2>
        {badge && (
          <Badge tone={badge.tone} estimate={badge.estimate} title={badge.title}>
            {badge.text}
          </Badge>
        )}
      </div>

      {loading ? (
        <div role="status">
          <span className="sr-only">Loading the interview outlook…</span>
          <Skeleton lines={4} />
        </div>
      ) : error ? (
        <p className="auth-error" role="alert">
          {error}
        </p>
      ) : outlook && best ? (
        <>
          <ProcessSummary process={best} freshAt={outlook.freshAt} />
          <RoundTimeline process={best} />
          <Sources sources={best.sources} />

          {outlook.onlineAssessment && <OaCard round={outlook.onlineAssessment} />}

          {outlook.questions.some((g) => g.items.length > 0) && (
            <div className="iv-questions">
              <h3 className="iv__h">Past questions</h3>
              {outlook.questions
                .filter((g) => g.items.length > 0)
                .map((g) => (
                  <div className="iv-qgroup" key={g.roundType}>
                    <h4 className="iv-qgroup__h">{roundLabel(g.roundType)}</h4>
                    <ul className="iv-qlist">
                      {g.items.map((q) => (
                        <QuestionItem key={q.id} q={q} onRemove={q.tenantId ? () => void removeQuestion(q) : undefined} />
                      ))}
                    </ul>
                  </div>
                ))}
            </div>
          )}

          {outlook.alternatives.length > 0 && (
            <details className="iv-alt">
              <summary>Other accounts ({outlook.alternatives.length})</summary>
              <ul className="iv-alt__list">
                {outlook.alternatives.map((p, i) => {
                  const b = basisBadge(p.basis, { reportCount: p.reportCount, segment: p.scope.segment });
                  return (
                    <li key={`${p.basis}-${i}`}>
                      <Badge tone={b.tone} estimate={b.estimate} title={b.title}>
                        {b.text}
                      </Badge>{" "}
                      <span className="iv-alt__seq">
                        {plural(p.totalRounds, "round")}
                        {p.rounds.length > 0 && <> · {p.rounds.map((r) => roundShort(r.type)).join(" → ")}</>}
                      </span>
                      <Sources sources={p.sources} compact />
                    </li>
                  );
                })}
              </ul>
            </details>
          )}

          {outlook.gaps.length > 0 && (
            <div className="iv-gaps">
              <h3 className="iv__h">Still unknown</h3>
              <ul className="ux-list">
                {outlook.gaps.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </div>
          )}

          <YourItems own={outlook.own} onDelete={removeItem} />

          <ResearchMore postingId={postingId} companyId={companyId} companyName={companyName} query={query} onChanged={load} />
          <p className="hint iv__foot">Prep information only. It never changes a job's score or hides a job.</p>
        </>
      ) : null}
    </section>
  );
}

function ProcessSummary({ process: p, freshAt }: { process: InterviewProcess; freshAt: string | null }) {
  const exact = p.basis === "stated" || p.basis === "user";
  const bits = [
    p.totalRounds > 0 ? `${exact ? "" : "about "}${plural(p.totalRounds, "round")}` : "Rounds not known",
    p.timelineWeeks ? `${exact ? "" : "~"}${p.timelineWeeks} week${p.timelineWeeks === 1 ? "" : "s"} from first call to offer` : null,
    p.basis !== "stated" && p.basis !== "guess" ? `confidence ${Math.round(p.confidence * 100)}%` : null,
    p.observedFrom || p.observedTo ? `seen ${[p.observedFrom, p.observedTo].filter(Boolean).map((d) => String(d).slice(0, 7)).join("–")}` : null,
    freshText(freshAt),
  ].filter(Boolean);
  return <p className="iv__summary">{bits.join(" · ")}</p>;
}

function RoundTimeline({ process: p }: { process: InterviewProcess }) {
  if (!p.rounds.length) {
    return p.totalRounds > 0 ? <p className="empty-note">{plural(p.totalRounds, "round")}; the source doesn't say what each one is.</p> : null;
  }
  return (
    <ol className="iv-timeline" aria-label="Rounds, in order">
      {p.rounds.map((r, i) => (
        <RoundItem key={`${r.type}-${i}`} round={r} n={i + 1} />
      ))}
    </ol>
  );
}

function RoundItem({ round: r, n }: { round: InterviewRound; n: number }) {
  const name = roundLabel(r.type);
  const meta = [
    r.format ? ROUND_FORMAT[r.format] ?? r.format : null,
    r.durationMin ? `${r.durationMin} min` : null,
    difficultyText(r.difficulty),
    r.platform ? `on ${r.platform}` : null,
    r.questionCount ? plural(r.questionCount, "question") : null,
  ].filter(Boolean);
  return (
    <li className="iv-round" data-type={r.type}>
      <span className="iv-round__n" aria-hidden="true">
        {n}
      </span>
      <div className="iv-round__body">
        <div className="iv-round__head">
          <b>{name}</b>
          {r.label && r.label.toLowerCase() !== name.toLowerCase() && <span className="iv-round__label"> · {r.label}</span>}
        </div>
        {meta.length > 0 && <div className="iv-round__meta">{meta.join(" · ")}</div>}
        {r.topics.length > 0 && (
          <div className="match__skills iv-round__topics">
            {r.topics.map((t) => (
              <span className="match__skill" key={t}>
                {topicLabel(t)}
              </span>
            ))}
          </div>
        )}
        {r.quote && <blockquote className="iv-round__quote">“{r.quote}”</blockquote>}
        {r.notes && <p className="hint iv-round__notes">{r.notes}</p>}
      </div>
    </li>
  );
}

function Sources({ sources, compact = false }: { sources: InterviewSource[]; compact?: boolean }) {
  if (!sources.length) return null;
  const shown = sources.slice(0, compact ? 3 : 8);
  return (
    <p className={compact ? "iv-sources iv-sources--compact" : "iv-sources"}>
      {!compact && <span className="iv-sources__label">Sources: </span>}
      {shown.map((s, i) => (
        <span key={`${s.kind}-${s.url ?? i}`}>
          {i > 0 && <span className="dot" aria-hidden="true"> · </span>}
          {s.url ? (
            <a href={s.url} target="_blank" rel="noopener noreferrer" title={s.note ?? undefined}>
              {sourceName(s)} ↗<span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : (
            <span title={s.note ?? undefined}>{s.note ?? sourceName(s)}</span>
          )}
          {s.fetchedAt && !compact && <span className="hint"> ({String(s.fetchedAt).slice(0, 10)})</span>}
        </span>
      ))}
      {sources.length > shown.length && <span className="hint"> · +{sources.length - shown.length} more</span>}
    </p>
  );
}

function OaCard({ round: r }: { round: InterviewRound }) {
  return (
    <div className="iv-oa">
      <h3 className="iv__h">Online assessment</h3>
      <dl className="ux-kv">
        <dt>Platform</dt>
        <dd>{r.platform ?? "not known"}</dd>
        <dt>Length</dt>
        <dd>{r.durationMin ? `${r.durationMin} min` : "not known"}</dd>
        <dt>Questions</dt>
        <dd>{r.questionCount ?? "not known"}</dd>
        {r.difficulty != null && (
          <>
            <dt>Difficulty</dt>
            <dd>{difficultyText(r.difficulty)}</dd>
          </>
        )}
        {r.topics.length > 0 && (
          <>
            <dt>Covers</dt>
            <dd>{r.topics.map(topicLabel).join(", ")}</dd>
          </>
        )}
      </dl>
      {r.notes && <p className="hint">{r.notes}</p>}
    </div>
  );
}

function QuestionItem({ q, onRemove }: { q: InterviewQuestion; onRemove?: () => void }) {
  const b = basisBadge(q.basis, {});
  const format = FORMAT_LABEL[q.format] ?? q.format;
  return (
    <li className="iv-q">
      <p className="iv-q__text">{q.text}</p>
      <div className="iv-q__meta">
        {q.level && <Badge>{LEVEL_LABEL[q.level] ?? q.level}</Badge>}
        {format && <Badge>{format}</Badge>}
        {q.seenCount > 1 && <Badge tone="info" title="How many reports mention it">seen ×{q.seenCount}</Badge>}
        <Badge tone={b.tone} estimate={b.estimate} title={b.title}>
          {b.text}
        </Badge>
        {q.lastSeen && <span className="hint">last seen {String(q.lastSeen).slice(0, 7)}</span>}
        {q.sources.slice(0, 2).map((s, i) =>
          s.url ? (
            <a key={`${s.url}-${i}`} href={s.url} target="_blank" rel="noopener noreferrer" className="iv-q__src">
              {sourceName(s)} ↗<span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : null,
        )}
        {onRemove && (
          <Button size="sm" variant="ghost" icon="x" onClick={onRemove} title="Delete this question (yours only)" aria-label={`Delete the question “${q.text.slice(0, 60)}”`}>
            delete
          </Button>
        )}
      </div>
      {q.approach && (
        <details className="iv-q__approach">
          <summary>Approach {q.basis === "user" ? "(yours)" : "(an outline, not a copied answer)"}</summary>
          <p>{q.approach}</p>
        </details>
      )}
    </li>
  );
}

/**
 * "Your notes & research": the caller's own reports and questions (pasted notes, extension
 * captures, agent research), each with a delete button. Shared rows (JD-stated, a company's own
 * page) never appear here — they aren't the user's to delete.
 */
function YourItems({
  own,
  onDelete,
}: {
  own: InterviewOutlook["own"] | undefined;
  onDelete: (kind: "report" | "question", id: string) => Promise<void>;
}) {
  const reports = own?.reports ?? [];
  const questions = own?.questions ?? [];
  const [busy, setBusy] = useState<string | null>(null);
  if (!reports.length && !questions.length) return null;
  const del = async (kind: "report" | "question", id: string) => {
    setBusy(id);
    try {
      await onDelete(kind, id);
    } finally {
      setBusy(null);
    }
  };
  return (
    <details className="iv-alt iv-own">
      <summary>
        Your notes &amp; research ({plural(reports.length, "report")}, {plural(questions.length, "question")})
      </summary>
      <ul className="iv-alt__list">
        {reports.map((r) => (
          <OwnReportItem key={r.id} r={r} busy={busy === r.id} onDelete={() => void del("report", r.id)} />
        ))}
        {questions.map((q) => (
          <OwnQuestionItem key={q.id} q={q} busy={busy === q.id} onDelete={() => void del("question", q.id)} />
        ))}
      </ul>
      <p className="hint">Private to you. Deleting one removes it from this outlook; nothing else changes.</p>
    </details>
  );
}

function OwnReportItem({ r, busy, onDelete }: { r: InterviewOwnReport; busy: boolean; onDelete: () => void }) {
  const b = basisBadge(r.basis, {});
  const when = r.happenedAt ? String(r.happenedAt).slice(0, 7) : r.updatedAt ? `added ${String(r.updatedAt).slice(0, 10)}` : null;
  return (
    <li>
      <Badge tone={b.tone} estimate={b.estimate} title={BASIS_LABEL[r.basis]}>
        {b.text}
      </Badge>{" "}
      <span className="iv-alt__seq">
        {r.rounds.length ? r.rounds.map(roundShort).join(" → ") : "no rounds"}
        {when && <> · {when}</>}
      </span>
      <Sources sources={r.sources} compact />{" "}
      <Button size="sm" variant="ghost" icon="x" onClick={onDelete} disabled={busy} aria-label={`Delete this ${b.text.toLowerCase()} report`}>
        {busy ? "deleting…" : "delete"}
      </Button>
    </li>
  );
}

function OwnQuestionItem({ q, busy, onDelete }: { q: InterviewOwnQuestion; busy: boolean; onDelete: () => void }) {
  return (
    <li>
      <span className="iv-alt__seq">{roundLabel(q.roundType)}:</span> {q.text}{" "}
      <Button size="sm" variant="ghost" icon="x" onClick={onDelete} disabled={busy} aria-label={`Delete the question “${q.text.slice(0, 60)}”`}>
        {busy ? "deleting…" : "delete"}
      </Button>
    </li>
  );
}

function ResearchMore({
  postingId,
  companyId,
  companyName,
  query,
  onChanged,
}: {
  postingId?: string;
  companyId?: string;
  companyName?: string;
  query: string;
  onChanged: () => Promise<void>;
}) {
  const jsonId = useId();
  const notesId = useId();
  const urlId = useId();
  const [prompt, setPrompt] = useState<string | null>(null);
  const [promptState, setPromptState] = useState<"idle" | "loading" | "copied" | "shown" | "error">("idle");
  const [json, setJson] = useState("");
  const [notes, setNotes] = useState("");
  const [url, setUrl] = useState("");
  const [whose, setWhose] = useState<"user" | "reported">("user");
  const pageId = useId();
  const [pageUrl, setPageUrl] = useState("");
  const [pageResult, setPageResult] = useState<string | null>(null);
  const [busy, setBusy] = useState<"import" | "notes" | "page" | null>(null);
  const [result, setResult] = useState<{ what: "import" | "notes"; data: ImportResult } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const scope = postingId ? { postingId } : { companyId, company: companyName };

  async function copyPrompt() {
    setPromptState("loading");
    try {
      let text = prompt;
      if (!text) {
        const r = await fetch(`/api/interview/prompt?${query}`, { cache: "no-store" });
        const body = (await r.json().catch(() => ({}))) as { prompt?: string; error?: string };
        if (!r.ok || !body.prompt) {
          setPromptState("error");
          setFailure(body.error ?? "Couldn't build the prompt.");
          return;
        }
        text = body.prompt;
        setPrompt(text);
      }
      try {
        await navigator.clipboard.writeText(text);
        setPromptState("copied");
      } catch {
        setPromptState("shown"); // no clipboard access: the prompt is below to copy by hand
      }
    } catch (e) {
      setPromptState("error");
      setFailure((e as Error).message || "Couldn't build the prompt.");
    }
  }

  async function post(what: "import" | "notes", endpoint: string, body: unknown) {
    setBusy(what);
    setFailure(null);
    setResult(null);
    try {
      const r = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        setFailure((data as { error?: string }).error ?? "That didn't work.");
        return false;
      }
      setResult({ what, data: data as ImportResult });
      await onChanged();
      return true;
    } catch (e) {
      setFailure((e as Error).message || "That didn't work.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function importJson() {
    if (await post("import", "/api/interview/import", { json, ...(postingId ? { postingId } : {}) })) setJson("");
  }

  async function addNotes() {
    const ok = await post("notes", "/api/interview/notes", { ...scope, text: notes, ...(url.trim() ? { url: url.trim() } : {}), basis: whose });
    if (ok) {
      setNotes("");
      setUrl("");
    }
  }

  /** the company's own "how we hire" page: fetched by the server (never a Tier-3 site), labelled first_party */
  async function importPage() {
    setBusy("page");
    setFailure(null);
    setPageResult(null);
    try {
      const r = await fetch("/api/interview/hiring-page", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: pageUrl.trim(), ...(postingId ? { postingId } : { companyId, company: companyName }) }),
      });
      const data = (await r.json().catch(() => ({}))) as { error?: string; kept?: boolean; shared?: boolean; reason?: string; process?: { totalRounds?: number } | null };
      if (!r.ok) {
        setFailure(data.error ?? "Couldn't import that page.");
        return;
      }
      if (!data.kept) {
        setPageResult(data.reason ?? "The page doesn't describe interview steps we can read.");
        return;
      }
      setPageResult(
        `Kept ${plural(data.process?.totalRounds ?? 0, "round")}, labelled “${BASIS_LABEL.first_party}”. ${data.shared ? "Shared: it's on the company's own site." : "Private to you: the page isn't on the company's own domain."}`,
      );
      setPageUrl("");
      await onChanged();
    } catch (e) {
      setFailure((e as Error).message || "Couldn't import that page.");
    } finally {
      setBusy(null);
    }
  }

  async function undo(kind: "report" | "question", id: string) {
    const r = await fetch(`/api/interview/${kind}/${id}`, { method: "DELETE" });
    if (r.ok) await onChanged();
  }

  return (
    <details className="iv-research">
      <summary>Research more</summary>
      <div className="ux-apply-options iv-research__options">
        <div className="ux-option">
          <b>1. Ask your AI agent</b>
          <p className="hint">
            A prompt for any chatbot or agent that can browse: find this hiring process, cite a link for every claim, paraphrase
            questions, and say what it couldn&apos;t find. Paste its JSON reply into option 2.
          </p>
          <Button size="sm" onClick={() => void copyPrompt()} disabled={promptState === "loading"}>
            {promptState === "loading" ? "building…" : promptState === "copied" ? "copied" : "Copy prompt for your AI agent"}
          </Button>
          <span className="sr-only" aria-live="polite">
            {promptState === "copied" ? "The prompt is on your clipboard" : ""}
          </span>
          {prompt && (
            <details className="iv-prompt" open={promptState === "shown" || undefined}>
              <summary>Show the prompt</summary>
              <pre className="iv-prompt__text">{prompt}</pre>
            </details>
          )}
          <p className="hint">
            Agent connected over MCP? Ask it to research this company: it calls <code>save_interview_research</code> itself.{" "}
            <a href={GUIDE} target="_blank" rel="noreferrer">
              How it works
            </a>
          </p>
        </div>

        <div className="ux-option">
          <b>2. Paste the agent&apos;s JSON</b>
          <label htmlFor={jsonId} className="hint">
            Its reply as it came, with or without a <code>```json</code> fence. Anything without a source link is rejected, with the
            reason.
          </label>
          <textarea
            id={jsonId}
            className="textarea textarea--mono iv-research__text"
            rows={6}
            value={json}
            onChange={(e) => setJson(e.target.value)}
            placeholder={'{ "company": "…", "process": { "rounds": [ … ], "sources": [ … ] }, "questions": [ … ], "unknowns": [ … ] }'}
            disabled={busy !== null}
          />
          <Button size="sm" onClick={() => void importJson()} disabled={busy !== null || !json.trim()}>
            {busy === "import" ? "importing…" : "Import"}
          </Button>
        </div>

        <div className="ux-option">
          <b>3. Paste an interview experience</b>
          <label htmlFor={notesId} className="hint">
            Your own loop, or a write-up you&apos;re reading. Only the structure is kept (rounds, timings, short paraphrased questions),
            not the text.
          </label>
          <textarea
            id={notesId}
            className="textarea iv-research__text"
            rows={6}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={"Round 1: 90-minute online test, 3 problems (arrays, graphs).\nRound 2: machine coding, a parking lot in 2 hours…"}
            disabled={busy !== null}
          />
          <label htmlFor={urlId} className="hint">
            Link to it <span className="hint">(optional)</span>
          </label>
          <input id={urlId} className="input" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" disabled={busy !== null} />
          <fieldset className="iv-research__whose">
            <legend className="sr-only">Whose interview was it?</legend>
            <label className="check">
              <input type="radio" name={`${notesId}-whose`} checked={whose === "user"} onChange={() => setWhose("user")} /> My own interview
            </label>
            <label className="check">
              <input type="radio" name={`${notesId}-whose`} checked={whose === "reported"} onChange={() => setWhose("reported")} /> Someone else&apos;s write-up
            </label>
          </fieldset>
          <Button size="sm" onClick={() => void addNotes()} disabled={busy !== null || notes.trim().length < 20}>
            {busy === "notes" ? "reading…" : "Add"}
          </Button>
          <p className="hint">
            Reading AmbitionBox, Glassdoor, GeeksforGeeks or LeetCode? The browser extension&apos;s <b>Capture this interview</b> does
            this from the page you&apos;re on.
          </p>
        </div>

        {companyId && !postingId && (
          <div className="ux-option">
            <b>4. The company&apos;s own hiring page</b>
            <label htmlFor={pageId} className="hint">
              A public &ldquo;how we hire&rdquo; page on {companyName ?? "the company"}&apos;s site. JobFlow reads the steps it lists and labels
              them as the company&apos;s own description. Not for AmbitionBox, Glassdoor, LinkedIn or Naukri.
            </label>
            <input
              id={pageId}
              className="input"
              type="url"
              value={pageUrl}
              onChange={(e) => setPageUrl(e.target.value)}
              placeholder="https://…/how-we-hire"
              disabled={busy !== null}
            />
            <Button size="sm" onClick={() => void importPage()} disabled={busy !== null || !/^https?:\/\/\S+$/i.test(pageUrl.trim())}>
              {busy === "page" ? "reading…" : "Read the page"}
            </Button>
          </div>
        )}
      </div>

      <div aria-live="polite">
        {failure && (
          <p className="auth-error" role="alert">
            {failure}
          </p>
        )}
        {result && <ImportSummary result={result.data} what={result.what} onUndo={undo} />}
        {pageResult && <p className="iv-result">{pageResult}</p>}
      </div>
      <p className="hint">
        Everything you add here is private to you. Processes stated in a job description, and a company&apos;s hiring page on its
        own site, are shared.
      </p>
    </details>
  );
}

function ImportSummary({
  result,
  what,
  onUndo,
}: {
  result: ImportResult;
  what: "import" | "notes";
  onUndo: (kind: "report" | "question", id: string) => Promise<void>;
}) {
  const reports = count(result.kept?.reports as number | unknown[]);
  const questions = count(result.kept?.questions as number | unknown[]);
  const kept = [result.kept?.process ? "the process" : null, reports ? plural(reports, "report") : null, questions ? plural(questions, "question") : null].filter(Boolean);
  const ids = (v: unknown, kind: "report" | "question") =>
    Array.isArray(v) ? v.flatMap((x) => (x && typeof x === "object" && typeof (x as { id?: unknown }).id === "string" ? [{ kind, id: (x as { id: string }).id }] : [])) : [];
  const undoable = [...ids(result.kept?.reports, "report"), ...ids(result.kept?.questions, "question")];
  const [undone, setUndone] = useState(false);
  return (
    <div className="iv-result">
      <p>
        <b>{kept.length ? `Kept ${kept.join(", ")}.` : "Nothing was kept."}</b>{" "}
        {what === "import" ? "Labelled “Researched (sourced)”." : null}
        {undoable.length > 0 && !undone && (
          <>
            {" "}
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                for (const u of undoable) await onUndo(u.kind, u.id);
                setUndone(true);
              }}
            >
              Undo
            </Button>
          </>
        )}
      </p>
      {result.rejected?.length > 0 && (
        <>
          <p className="hint">Rejected ({result.rejected.length}):</p>
          <ul className="ux-list iv-result__rejected">
            {result.rejected.slice(0, 30).map((r, i) => (
              <li key={i}>
                <span className="iv-result__item">{rejectedLabel(r.item)}</span> — {r.reason}
              </li>
            ))}
          </ul>
        </>
      )}
      {result.unknowns?.length > 0 && (
        <p className="hint">
          Couldn&apos;t find: {result.unknowns.join("; ")}
        </p>
      )}
    </div>
  );
}
