import type { ResumeCategory } from "../schema/entities.js";
import type { RoleArchetype } from "../schema/enums.js";
import { defaultArchetypesForCategory, normalizeResumeSlug } from "../match/resumes.js";
import { skillsInText } from "./skills.js";

/**
 * Pure importer / renderer for Resume Workspace `seed.json` exports (`{ resumes, config }`).
 * Converts structured resume sections into clean LaTeX (matching `core.js` `RW.toTex`) and
 * plain text (`RW.toText`), plus extracted skills and default target archetypes.
 */

export interface WorkspaceLink {
  label: string;
  url: string;
}

export interface WorkspaceBlockItem {
  text?: string;
  name?: string;
  links?: WorkspaceLink[];
  extra?: string;
  k?: string;
  v?: string;
  bold?: string;
  hidden?: boolean;
}

export interface WorkspaceBlock {
  t: "para" | "org" | "role" | "note" | "space" | "bullets" | "projects" | "kv" | "lines";
  hidden?: boolean;
  text?: string;
  name?: string;
  title?: string;
  right?: string;
  links?: WorkspaceLink[];
  items?: WorkspaceBlockItem[];
}

export interface WorkspaceSection {
  title: string;
  hidden?: boolean;
  blocks?: WorkspaceBlock[];
}

export interface WorkspaceResume {
  id: string;
  name: string;
  kind?: "base" | "company" | string;
  category?: string;
  tags?: string[];
  sections?: WorkspaceSection[];
}

export interface WorkspaceConfig {
  header?: {
    name?: string;
    location?: string;
    email?: string;
    phone?: string;
    links?: WorkspaceLink[];
  };
  latex?: {
    preamble?: string;
  };
}

export interface ParsedWorkspaceResume {
  slug: string;
  name: string;
  category: ResumeCategory;
  tags: string[];
  targetArchetypes: RoleArchetype[];
  skills: string[];
  resumeText: string;
  resumeLatex: string;
}

const VALID_CATEGORIES = new Set<ResumeCategory>([
  "backend", "ai", "startup", "platform", "frontend", "fullstack", "data", "mobile", "custom",
]);

const LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;

function segments(s: string): Array<{ text: string; link?: string }> {
  const out: Array<{ text: string; link?: string }> = [];
  let last = 0;
  let m: RegExpExecArray | null;
  LINK_RE.lastIndex = 0;
  while ((m = LINK_RE.exec(s))) {
    if (m.index > last) out.push({ text: s.slice(last, m.index) });
    out.push({ text: m[1]!, link: m[2]! });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}

function plain(s: string | undefined): string {
  return (s ?? "").replace(LINK_RE, "$1");
}

function texEsc(s: string | undefined): string {
  return (s ?? "")
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/\^/g, "\\textasciicircum{}")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/—/g, "---")
    .replace(/–/g, "--")
    .replace(/\u00a0/g, "~")
    .replace(/•/g, "\\textbullet{}")
    .replace(/vs\. /g, "vs.\\ ")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"');
}

const texUrl = (u: string) => u.replace(/([%#])/g, "\\$1");
const texInline = (s: string | undefined) =>
  segments(s ?? "")
    .map((g) => (g.link ? `\\href{${texUrl(g.link)}}{${texEsc(g.text)}}` : texEsc(g.text)))
    .join("");
const texLinks = (links: readonly WorkspaceLink[] | undefined) =>
  (links ?? []).map((l) => `\\href{${texUrl(l.url)}}{${texEsc(l.label)}}`).join(", ");

const visible = <T extends { hidden?: boolean }>(arr: readonly T[] | undefined): T[] =>
  (arr ?? []).filter((x) => !x.hidden);

export function renderWorkspaceText(r: WorkspaceResume, cfg: WorkspaceConfig = {}): string {
  const h = cfg.header ?? {};
  const lines: string[] = [];
  if (h.name) lines.push(h.name.toUpperCase());
  const contact = [h.location, h.email, h.phone]
    .concat((h.links ?? []).map((l) => l.label))
    .filter(Boolean)
    .join(" | ");
  if (contact) lines.push(contact);

  for (const s of visible(r.sections)) {
    lines.push("", s.title.toUpperCase());
    for (const b of visible(s.blocks)) {
      if (b.t === "para" && b.text) lines.push(plain(b.text));
      else if (b.t === "org") {
        const lk = b.links?.length ? ` (${b.links.map((l) => l.label).join(", ")})` : "";
        lines.push("", `${b.name ?? ""}${lk}${b.right ? ` — ${b.right}` : ""}`);
      } else if (b.t === "role") {
        lines.push(`${b.title ?? ""}${b.right ? ` — ${b.right}` : ""}`);
      } else if (b.t === "note" && b.text) lines.push(plain(b.text));
      else if (b.t === "bullets") {
        for (const x of visible(b.items)) lines.push(`- ${plain(x.text)}`);
      } else if (b.t === "projects") {
        for (const p of visible(b.items)) {
          const inner = p.links?.length ? p.links.map((l) => l.label).join(", ") : (p.extra ?? "");
          lines.push(`- ${p.name ?? ""}${inner ? ` (${inner})` : ""}: ${plain(p.text)}`);
        }
      } else if (b.t === "kv") {
        for (const x of visible(b.items)) lines.push(`- ${x.k ?? ""}: ${plain(x.v)}`);
      } else if (b.t === "lines") {
        for (const x of visible(b.items)) lines.push(`${x.bold ?? ""}, ${plain(x.text)}`);
      }
    }
  }
  return lines.join("\n").replace(/\u00a0/g, " ").trim() + "\n";
}

export function renderWorkspaceLatex(r: WorkspaceResume, cfg: WorkspaceConfig = {}): string {
  const preamble = cfg.latex?.preamble?.trim();
  if (!preamble) return "";
  const h = cfg.header ?? {};
  const lines: string[] = [preamble, "\\begin{document}"];
  if (h.name) {
    lines.push("\\begin{center}");
    lines.push(`{\\LARGE\\bfseries\\color{accent} ${texEsc(h.name.toUpperCase())}}\\\\[3pt]`);
    const bits = [
      h.location ? texEsc(h.location) : "",
      h.email ? `\\href{mailto:${h.email}}{${texEsc(h.email)}}` : "",
      h.phone ? texEsc(h.phone) : "",
      ...(h.links ?? []).map((l) => `\\href{${texUrl(l.url)}}{${texEsc(l.label)}}`),
    ].filter(Boolean);
    if (bits.length) lines.push(`{\\small ${bits.join("  \\textbullet{}  ")}}`);
    lines.push("\\end{center}", "\\vspace{-4pt}");
  }
  for (const s of visible(r.sections)) {
    lines.push(`\\section{${texEsc(s.title)}}`);
    for (const b of visible(s.blocks)) {
      if (b.t === "para") lines.push(texInline(b.text));
      else if (b.t === "org") {
        const link = b.links?.length ? ` \\normalfont\\large(${texLinks(b.links)})` : "";
        lines.push(`\\org{${texEsc(b.name)}${link}}{${texEsc(b.right)}}`);
      } else if (b.t === "role") lines.push(`\\role{${texEsc(b.title)}}{${texEsc(b.right)}}`);
      else if (b.t === "note") lines.push(`{\\small\\itshape ${texInline(b.text)}}`);
      else if (b.t === "space") lines.push("\\vspace{2pt}");
      else if (b.t === "bullets") {
        const it = visible(b.items);
        if (!it.length) continue;
        lines.push("\\begin{itemize}");
        for (const x of it) lines.push(`\\item ${texInline(x.text)}`);
        lines.push("\\end{itemize}");
      } else if (b.t === "projects") {
        const it = visible(b.items);
        if (!it.length) continue;
        lines.push("\\begin{itemize}");
        for (const p of it) {
          const inner = p.links?.length ? texLinks(p.links) : texEsc(p.extra ?? "");
          const paren = inner ? `~\\normalfont(${inner})` : "";
          lines.push(`\\proj{${texEsc(p.name)}${paren}}{${texInline(p.text)}}`);
        }
        lines.push("\\end{itemize}");
      } else if (b.t === "kv") {
        const it = visible(b.items);
        if (!it.length) continue;
        lines.push("\\begin{itemize}");
        for (const x of it) lines.push(`\\item \\textbf{${texEsc(x.k)}:} ${texInline(x.v)}`);
        lines.push("\\end{itemize}");
      } else if (b.t === "lines") {
        for (const x of visible(b.items)) lines.push(`\\textbf{${texEsc(x.bold)}}, ${texInline(x.text)}\\par`);
      }
    }
  }
  lines.push("", "\\end{document}", "");
  return lines.join("\n");
}

/**
 * Parse a Resume Workspace `seed.json` object and return all base résumés ready to import
 * (company-tailored snapshots with `kind === "company"` are skipped unless `includeCompany`).
 */
export function parseWorkspaceSeed(
  raw: unknown,
  opts: { includeCompany?: boolean } = {},
): ParsedWorkspaceResume[] {
  if (!raw || typeof raw !== "object") return [];
  const doc = raw as { resumes?: WorkspaceResume[]; config?: WorkspaceConfig };
  const list = Array.isArray(doc.resumes) ? doc.resumes : [];
  const cfg = doc.config ?? {};
  const out: ParsedWorkspaceResume[] = [];

  for (const r of list) {
    if (!r || typeof r !== "object" || !r.id || !r.name) continue;
    if (!opts.includeCompany && r.kind && r.kind !== "base") continue;
    const slug = normalizeResumeSlug(r.id);
    if (!slug) continue;
    const rawCat = (r.category ?? slug).toLowerCase() as ResumeCategory;
    const category: ResumeCategory = VALID_CATEGORIES.has(rawCat) ? rawCat : "custom";
    const resumeText = renderWorkspaceText(r, cfg);
    const resumeLatex = renderWorkspaceLatex(r, cfg);
    const skills = [...skillsInText(resumeText)];
    const targetArchetypes = defaultArchetypesForCategory(category);
    out.push({
      slug,
      name: r.name.replace(/\s*\(base\)\s*$/i, "").trim() || r.name,
      category,
      tags: Array.isArray(r.tags) ? r.tags.map(String).filter(Boolean) : [],
      targetArchetypes,
      skills,
      resumeText,
      resumeLatex,
    });
  }
  return out;
}
