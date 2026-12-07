import type { KnowledgeDoc } from "../schema/index.js";
import { extractSkills } from "../normalize/skills.js";

/**
 * Knowledge-base retrieval for generation (invariant #3). The base is the candidate's own
 * long-form material; a draft gets only the chunks that bear on the target, so a 30 KB base
 * doesn't crowd out the JD and the résumé. Pure and deterministic: the same base + target
 * gives the same selection, which keeps the draft cache key stable.
 */

export interface KnowledgeChunk {
  docId: string;
  /** the doc's title, and the nearest Markdown heading above the chunk (if any) */
  title: string;
  heading: string;
  text: string;
}

export interface KnowledgeTarget {
  /** canonical skills the target asks for (a posting's `jdSkills`) */
  skills: string[];
  /** free text to match on besides skills: the role title, or a question */
  text: string;
}

export interface KnowledgeSelection {
  /** enabled `rules` docs, whole: the candidate's wording rules */
  rules: KnowledgeDoc[];
  /** the most relevant `notes` chunks, in the base's own order */
  chunks: KnowledgeChunk[];
  /** titles of enabled rules docs left out because they didn't fit, so a caller can say so */
  skippedRules: string[];
}

/** What a Markdown import becomes (`parseKnowledgeMarkdown`), before ids/tenant/sourceKey. */
export interface ParsedKnowledgeMarkdown {
  title: string;
  body: string;
  tags: string[];
  kind: "notes" | "rules";
  enabled: boolean;
}

/**
 * A Markdown doc with optional front matter (`title`, `tags`, `kind: rules`, `enabled: false`).
 * Without a front-matter title, the first `# heading` (which then leaves the body), else
 * `fallbackTitle` (a file name). Shared by the CLI, web and MCP imports so a file reads the
 * same everywhere.
 */
export function parseKnowledgeMarkdown(raw: string, fallbackTitle: string): ParsedKnowledgeMarkdown {
  // drop a byte-order mark (Windows editors write one), normalize line ends
  let body = (raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw).replace(/\r\n/g, "\n");
  const meta: Record<string, string> = {};
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(body);
  if (fm) {
    for (const line of (fm[1] ?? "").split("\n")) {
      const m = /^([A-Za-z_]+):\s*(.*)$/.exec(line.trim());
      if (m) meta[m[1]!.toLowerCase()] = m[2]!.trim().replace(/^["']|["']$/g, "");
    }
    body = body.slice(fm[0].length);
  }
  let title = meta.title ?? "";
  if (!title) {
    const h = /^#\s+(.+)\n?/.exec(body.trimStart());
    if (h) {
      title = h[1]!.trim();
      body = body.trimStart().slice(h[0].length);
    }
  }
  const tags = (meta.tags ?? "")
    .replace(/^\[|\]$/g, "")
    .split(/[,;]/)
    .map((t) => t.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
  return {
    title: title || fallbackTitle,
    body: body.trim(),
    tags,
    kind: meta.kind === "rules" ? "rules" : "notes",
    enabled: !/^(false|no|off|0)$/i.test(meta.enabled ?? ""),
  };
}

const CHUNK_CHARS = 900;
const STOP = new Set(
  "the and for with you your our are was were this that from into have has will can not but all any its it's who what when where how why role team work engineer engineering senior junior lead staff".split(" "),
);

/** Split one doc into heading-scoped chunks of at most ~CHUNK_CHARS (paragraphs never split). */
export function chunkKnowledge(doc: KnowledgeDoc): KnowledgeChunk[] {
  const out: KnowledgeChunk[] = [];
  let heading = "";
  let buf: string[] = [];
  const flush = () => {
    const text = buf.join("\n\n").trim();
    if (text) out.push({ docId: doc.id, title: doc.title, heading, text });
    buf = [];
  };
  for (const para of doc.body.replace(/\r\n/g, "\n").split(/\n\s*\n/)) {
    const p = para.trim();
    if (!p) continue;
    const h = /^#{1,6}\s+(.+)$/.exec(p.split("\n")[0] ?? "");
    if (h) {
      flush();
      heading = (h[1] ?? "").trim();
      const rest = p.split("\n").slice(1).join("\n").trim();
      if (rest) buf.push(rest);
      continue;
    }
    if (buf.length && [...buf, p].join("\n\n").length > CHUNK_CHARS) flush();
    buf.push(p);
  }
  flush();
  return out;
}

function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9+#.]+/)
      .map((w) => w.replace(/\.+$/, ""))
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );
}

/**
 * Pick what a draft gets from the base: every enabled rules doc (capped by `rulesChars`) plus
 * the best-matching notes chunks up to `budgetChars`. A chunk scores 3 per target skill it
 * names and 1 per target word it uses; ties keep base order. With no target signal at all
 * (a generic answer), the base's opening chunks win, which is where people put the overview.
 */
export function selectKnowledge(
  docs: KnowledgeDoc[],
  target: KnowledgeTarget,
  opts: { budgetChars?: number; rulesChars?: number } = {},
): KnowledgeSelection {
  const budget = opts.budgetChars ?? 6000;
  const rulesBudget = opts.rulesChars ?? 6000;
  const enabled = docs.filter((d) => d.enabled && d.body.trim());

  // rules are sent whole or not at all (a half rulebook reads as the whole one)
  const rules: KnowledgeDoc[] = [];
  const skippedRules: string[] = [];
  let used = 0;
  for (const d of enabled.filter((d) => d.kind === "rules")) {
    if (used + d.body.length > rulesBudget) {
      skippedRules.push(d.title);
      continue;
    }
    rules.push(d);
    used += d.body.length;
  }

  const skills = new Set(target.skills.map((s) => s.toLowerCase()));
  const want = words(target.text);
  const chunks = enabled.filter((d) => d.kind !== "rules").flatMap(chunkKnowledge);
  const scored = chunks.map((c, i) => {
    const sk = extractSkills(`${c.heading}\n${c.text}`).filter((s) => skills.has(s.toLowerCase())).length;
    const hay = words(`${c.title} ${c.heading} ${c.text}`);
    let w = 0;
    for (const x of want) if (hay.has(x)) w++;
    return { c, i, score: sk * 3 + w };
  });
  const picked: typeof scored = [];
  let size = 0;
  for (const s of [...scored].sort((a, b) => b.score - a.score || a.i - b.i)) {
    if (size + s.c.text.length > budget) continue;
    picked.push(s);
    size += s.c.text.length;
  }
  return { rules, chunks: picked.sort((a, b) => a.i - b.i).map((s) => s.c), skippedRules };
}
