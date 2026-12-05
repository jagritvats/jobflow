"use client";

import { useState, useTransition } from "react";
import { DEFAULT_FEED_SIZE, FEED_SIZE_MAX, FEED_SIZE_MIN } from "@jobflow/core";

/**
 * Cards per feed page. A view cap, never a filter (invariant #4): every posting is still
 * scored and stored; this only bounds how many of the top-ranked ones one page lists.
 */
export function FeedSizeForm({ initial }: { initial: number }) {
  const [size, setSize] = useState(String(initial));
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [pending, start] = useTransition();

  const save = () =>
    start(async () => {
      const n = Number(size);
      if (!Number.isInteger(n) || n < FEED_SIZE_MIN || n > FEED_SIZE_MAX) {
        setMsg({ text: `Pick a whole number from ${FEED_SIZE_MIN} to ${FEED_SIZE_MAX}.`, bad: true });
        return;
      }
      const res = await fetch("/api/profile", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefs: { feedSize: n } }) });
      const body = await res.json().catch(() => ({}));
      setMsg(res.ok ? { text: `Saved. Jobs now lists up to ${n} roles.` } : { text: body.error ?? "Couldn't save.", bad: true });
    });

  return (
    <section className="card-block" id="feed">
      <h2>Feed</h2>
      <p className="hint">
        How many of your top-ranked roles the Jobs page lists. Every posting is still scored; this only sets how far down the list goes. Default{" "}
        {DEFAULT_FEED_SIZE}.
      </p>
      <div className="field-row">
        <label>
          roles per page
          <input type="number" inputMode="numeric" min={FEED_SIZE_MIN} max={FEED_SIZE_MAX} step={10} value={size} onChange={(e) => setSize(e.target.value)} />
        </label>
      </div>
      <div className="field-row" style={{ marginTop: 10, alignItems: "center" }}>
        <button className="save" onClick={save} disabled={pending}>
          {pending ? "saving…" : "Save"}
        </button>
        {msg && (
          <p className={msg.bad ? "auth-error" : "notice"} role={msg.bad ? "alert" : "status"}>
            {msg.text}
          </p>
        )}
      </div>
    </section>
  );
}
