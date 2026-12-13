"use client";

import { useMemo, useState } from "react";
import {
  describeBudget,
  type ConceptCard,
  type PrepItemStatus,
  type PrepPlan,
  type PrepRoundPlan,
  type QuestionCard,
  type StoryCard,
} from "@jobflow/core";
import { docUrl } from "@/lib/docs";
import { Badge, Banner, Button, Panel, Segmented, btn } from "./ui";

/** what /api/prep returns (service `PrepPlanView`) */
export interface PrepViewData {
  planId: string | null;
  postingId: string;
  stored: boolean;
  plan: PrepPlan;
  statuses: Record<string, PrepItemStatus>;
  progress: { done: number; skipped: number; total: number };
  rebuilt: boolean;
  updatedAt: string | null;
}

const GUIDE = docUrl("guides/interview-prep.md");
const PRESETS = ["15m", "1h", "4h", "1d", "3d", "7d"] as const;
const COVER: Record<string, { label: string; tone: "bad" | "warn" | "good" | "neutral" }> = {
  missing: { label: "gap", tone: "bad" },
  thin: { label: "thin", tone: "warn" },
  strong: { label: "refresher", tone: "good" },
  unknown: { label: "practise", tone: "neutral" },
};
const LENS: Record<string, string> = { recruiter: "Recruiter", engineer: "Engineer", hiring_manager: "Hiring manager", staff: "Staff / principal", founder: "Founder" };

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `Request failed (${r.status})`);
  return j;
}

export function PrepView({ initial }: { initial: PrepViewData }) {
  const [view, setView] = useState(initial);
  const [statuses, setStatuses] = useState(initial.statuses);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [date, setDate] = useState(initial.plan.budget.kind === "date" ? initial.plan.budget.date : "");
  const [hours, setHours] = useState(String(initial.plan.budget.kind === "date" ? initial.plan.budget.hoursPerDay : 2));
  const p = view.plan;

  const items = useMemo(() => new Map(p.items.map((it) => [it.id, it])), [p.items]);
  const concepts = useMemo(() => new Map(p.concepts.map((c) => [c.id, c])), [p.concepts]);
  const stories = useMemo(() => new Map(p.stories.map((s) => [s.id, s])), [p.stories]);
  const done = p.items.filter((it) => statuses[it.id] === "done").length;

  async function rebuild(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const v = await post<PrepViewData>("/api/prep", { postingId: view.postingId, ...body });
      setView(v);
      setStatuses(v.statuses);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function tick(itemId: string, status: PrepItemStatus) {
    const before = statuses[itemId];
    setStatuses((s) => ({ ...s, [itemId]: status }));
    try {
      await post("/api/prep/item", { postingId: view.postingId, itemId, status });
    } catch (e) {
      setStatuses((s) => ({ ...s, [itemId]: before ?? "todo" }));
      setError((e as Error).message);
    }
  }

  const Check = ({ id }: { id: string }) => {
    const it = items.get(id);
    if (!it) return null;
    const on = statuses[id] === "done";
    return (
      <label className="prep-check" data-status={statuses[id] ?? "todo"}>
        <input type="checkbox" checked={on} onChange={(e) => void tick(id, e.target.checked ? "done" : "todo")} />
        <span className="prep-check__title">{it.title}</span>
      </label>
    );
  };

  return (
    <div className="prep">
      {error && (
        <Banner tone="bad" live>
          {error}
        </Banner>
      )}

      <section className="prep-head" aria-label="Plan summary">
        <div className="prep-head__facts">
          <Badge tone="info">{p.process.basisLabel}</Badge>
          <span>{p.process.totalRounds} rounds</span>
          <span>· {describeBudget(p.budget)}</span>
          <span>· {p.track} focus</span>
          {p.baseResume && <span>· judged against “{p.baseResume.name}”</span>}
        </div>
        <div className="prep-progress" role="status">
          <progress max={p.items.length || 1} value={done} /> {done}/{p.items.length} done
        </div>
        <div className="prep-controls">
          <Segmented
            label="Time budget"
            value={p.budget.kind === "preset" ? p.budget.preset : ("" as (typeof PRESETS)[number])}
            options={PRESETS.map((x) => ({ id: x, label: x }))}
            onChange={(v) => void rebuild({ budget: v })}
          />
          <form
            className="prep-date"
            onSubmit={(e) => {
              e.preventDefault();
              if (date) void rebuild({ date, hoursPerDay: Number(hours) || 2 });
            }}
          >
            <label>
              Interview on <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label>
              h/day <input type="number" min={0.5} max={12} step={0.5} value={hours} onChange={(e) => setHours(e.target.value)} />
            </label>
            <Button type="submit" size="sm" disabled={busy || !date}>
              Plan to date
            </Button>
          </form>
          <Button size="sm" variant="ghost" icon="refresh" disabled={busy} onClick={() => void rebuild({ rebuild: true })}>
            Rebuild
          </Button>
          <a className={btn("secondary", "sm")} href={`/api/prep/export?postingId=${view.postingId}`} download>
            Download Markdown
          </a>
        </div>
        {p.notes.length > 0 && (
          <ul className="prep-notes">
            {p.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
      </section>

      <Panel id="prep-schedule" title="Schedule" description={p.schedule.note}>
        <ol className="prep-days">
          {p.schedule.days.map((d) => (
            <li key={d.day} className="prep-day">
              <h3 className="prep-day__title">
                Day {d.day}
                {d.date && <span className="muted"> · {d.date}</span>} <span className="muted">· {d.minutes} min · {d.focus}</span>
              </h3>
              <ul className="prep-day__items">
                {d.items.map((x) => (
                  <li key={x.itemId}>
                    <Check id={x.itemId} /> <span className="muted">{x.minutes}m</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
        {p.schedule.unscheduled.length > 0 && (
          <details className="prep-more">
            <summary>{p.schedule.unscheduled.length} more if time allows</summary>
            <ul className="prep-day__items">
              {p.schedule.unscheduled.map((id) => (
                <li key={id}>
                  <Check id={id} />
                </li>
              ))}
            </ul>
          </details>
        )}
      </Panel>

      {p.rounds.map((r) => (
        <RoundPanel key={r.index} round={r} concepts={concepts} stories={stories} plan={p} />
      ))}

      {p.redFlags.length > 0 && (
        <Panel id="prep-flags" title="Likely probes on your résumé" description="Claims an interviewer may push on, with a defence from your own material.">
          <ul className="prep-cards">
            {p.redFlags.map((f) => (
              <li key={f.id} className="prep-card">
                <p className="prep-card__title">{f.claim}</p>
                <p>
                  <strong>Probe:</strong> {f.probe}
                </p>
                <p className="muted">
                  <strong>Risk:</strong> {f.risk}
                </p>
                <p>
                  <strong>Defence:</strong> {f.defence}
                </p>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {p.asks.length > 0 && (
        <Panel id="prep-asks" title="Questions to ask">
          <div className="prep-asks">
            {p.asks.map((a) => (
              <div key={a.id}>
                <h3 className="prep-card__title">{a.lensLabel}</h3>
                <ul>
                  {a.questions.map((q) => (
                    <li key={q}>{q}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {p.flashcards.length > 0 && (
        <Panel id="prep-flashcards" title={`Flashcards (${p.flashcards.length})`}>
          <ul className="prep-flashcards">
            {p.flashcards.map((f) => (
              <li key={f.id}>
                <details>
                  <summary>{f.front}</summary>
                  <p>{f.back}</p>
                </details>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <p className="prep-foot muted">
        Outlines only: practise answering in your own words. “Suggested” stories are empty slots, never things that happened. Prep never changes a score.{" "}
        <a href={GUIDE}>How this plan is built</a>
      </p>
    </div>
  );
}

function RoundPanel({ round: r, concepts, stories, plan }: { round: PrepRoundPlan; concepts: Map<string, ConceptCard>; stories: Map<string, StoryCard>; plan: PrepPlan }) {
  const flags = plan.redFlags.filter((f) => r.redFlagIds.includes(f.id));
  return (
    <Panel
      id={`prep-round-${r.index}`}
      title={`${r.index + 1}. ${r.name}`}
      description={`${r.tests} · ${Math.round(r.weight * 100)}% of your time${r.durationMin ? ` · ~${r.durationMin} min` : ""}`}
    >
      <p className="prep-lens">
        <Badge tone="neutral">{LENS[r.lens] ?? r.lens}</Badge> {r.lensNote}
      </p>
      {r.topics.length > 0 && (
        <div className="prep-topics">
          {r.topics.map((t) => {
            const c = concepts.get(t.id);
            const cover = COVER[t.coverage] ?? COVER.unknown!;
            return (
              <details key={t.id} className="prep-topic" data-tier={t.tier}>
                <summary>
                  <span>{t.label}</span> <Badge tone={cover.tone}>{cover.label}</Badge>
                  <span className="muted prep-topic__why"> {t.reason}</span>
                </summary>
                {c && (
                  <div className="prep-concept">
                    <p>{c.oneLiner}</p>
                    {c.keywords.length > 0 && <p className="muted">Know: {c.keywords.join(", ")}</p>}
                    {c.pitfalls.length > 0 && (
                      <ul>
                        {c.pitfalls.map((x) => (
                          <li key={x}>{x}</li>
                        ))}
                      </ul>
                    )}
                    <p className="muted">Practice: {c.practice}</p>
                  </div>
                )}
              </details>
            );
          })}
        </div>
      )}
      {r.practice.length > 0 && (
        <>
          <h3 className="prep-sub">Practice</h3>
          <ul className="prep-cards">
            {r.practice.map((q) => (
              <PracticeCard key={q.id} q={q} />
            ))}
          </ul>
        </>
      )}
      {r.storyIds.length > 0 && (
        <>
          <h3 className="prep-sub">Stories</h3>
          <ul className="prep-cards">
            {r.storyIds.map((id) => {
              const s = stories.get(id);
              return s ? <StoryItem key={id} s={s} /> : null;
            })}
          </ul>
        </>
      )}
      {flags.length > 0 && <p className="muted prep-sub">Expect probes on: {flags.map((f) => f.claim).join(" · ")}</p>}
    </Panel>
  );
}

function PracticeCard({ q }: { q: QuestionCard }) {
  return (
    <li className="prep-card" data-origin={q.origin}>
      <p className="prep-card__title">
        <Badge tone={q.origin === "bank" ? "accent" : "neutral"}>{q.origin === "bank" ? (q.seenCount > 1 ? `asked ${q.seenCount}×` : "asked before") : "drill"}</Badge> {q.text}
      </p>
      <ol className="prep-outline">
        {q.outline.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      {q.givenApproach && <p className="muted">Approach on record: {q.givenApproach}</p>}
      {q.sourceUrl && (
        <a className="muted" href={q.sourceUrl} target="_blank" rel="noreferrer noopener">
          source
        </a>
      )}
    </li>
  );
}

function StoryItem({ s }: { s: StoryCard }) {
  return (
    <li className="prep-card" data-kind={s.kind}>
      <p className="prep-card__title">
        <Badge tone={s.kind === "real" ? "good" : "warn"}>{s.kind === "real" ? "from your material" : "suggested slot"}</Badge> {s.themeLabel}: {s.title}
      </p>
      <dl className="prep-star">
        <dt>S</dt>
        <dd>{s.star.situation}</dd>
        <dt>T</dt>
        <dd>{s.star.task}</dd>
        <dt>A</dt>
        <dd>{s.star.action}</dd>
        <dt>R</dt>
        <dd>{s.star.result}</dd>
      </dl>
      {s.verify.length > 0 && <p className="muted">Check before you tell it: {s.verify.join(" · ")}</p>}
      {s.knowledgeRef && <p className="muted">From your notes: {s.knowledgeRef}</p>}
    </li>
  );
}
