import { RoundType, normalizeForMatch, questionTokens } from "@jobflow/core";
import { parseJsonObject } from "./extract.js";
import { isOfflineProvider, type LlmProvider } from "./provider.js";

/**
 * Optional LLM pass over pasted interview notes (plan §4 "Paste text … LLM or heuristic
 * extract"). The deterministic `extractInterviewReportFromText` (core) is the baseline; a model
 * only helps with free-form write-ups the heuristic can't segment. Like résumé extraction it is
 * EXTRACT-ONLY: copy, never compose — and everything it returns is grounded against the source
 * (a question whose words aren't in the notes, or a round label that isn't, is dropped), so a
 * model can't add a round or a question that wasn't there. Offline / echo → null.
 */

export const INTERVIEW_EXTRACT_ONLY = `You extract the STRUCTURE of an interview experience from notes. You are a PARSER, not a writer.
Hard rules:
- Only report rounds and questions that are explicitly in the notes. Never infer, guess or add.
- Round labels and question texts are copied from the notes (you may drop filler words, never add any).
- Keep each question under 300 characters; skip answers, solutions and opinions.
- Use null for anything the notes don't say (durations, difficulty, platform, dates).
- Return ONLY a JSON object, no commentary.`;

const SHAPE = `{
  "date": "YYYY-MM if the notes say when, else null",
  "outcome": "offer | rejected | withdrew | pending | unknown",
  "rounds": [
    { "type": "one of: ${RoundType.options.join(", ")}", "label": "the round's name as written", "durationMin": null, "difficulty": null, "platform": null,
      "questions": ["each question asked in this round, as written"] }
  ],
  "questions": ["questions the notes mention outside any round, as written"]
}`;

const MAX_SOURCE_CHARS = 20_000;

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** ≥ 80% of the question's content words appear in the notes */
function grounded(question: string, sourceTokens: ReadonlySet<string>): boolean {
  const t = questionTokens(question);
  if (!t.length) return false;
  return t.filter((w) => sourceTokens.has(w)).length / t.length >= 0.8;
}

export interface AssistedInterviewNotes {
  date: string | null;
  outcome: string | null;
  rounds: Array<{ type: string; label: string | null; durationMin: number | null; difficulty: number | null; platform: string | null; questions: string[] }>;
  questions: string[];
  /** what the model suggested that isn't in the notes (dropped) */
  dropped: string[];
}

/**
 * Ask the cheap model to segment the notes, then keep only what the notes contain. Never
 * throws: a failed call or unusable reply returns null and the caller keeps the heuristic.
 */
export async function extractInterviewNotesAssisted(llm: LlmProvider, notes: string): Promise<AssistedInterviewNotes | null> {
  if (isOfflineProvider(llm) || !notes.trim()) return null;
  let raw: string;
  try {
    raw = await llm.complete({
      system: INTERVIEW_EXTRACT_ONLY,
      prompt: `Extract these interview notes into exactly this JSON shape:\n${SHAPE}\n\nNOTES:\n"""\n${notes.slice(0, MAX_SOURCE_CHARS)}\n"""`,
      task: "cheap",
      json: true,
      temperature: 0,
      maxTokens: 3000,
      retries: 1,
    });
  } catch {
    return null;
  }
  const json = parseJsonObject(raw);
  if (!json) return null;

  const sourceNorm = normalizeForMatch(notes);
  const sourceTokens = new Set(questionTokens(notes));
  const dropped: string[] = [];
  const keepQuestion = (q: string): boolean => {
    if (q.length < 5) return false;
    if (grounded(q, sourceTokens)) return true;
    dropped.push(q.slice(0, 80));
    return false;
  };
  const rounds = arr(json.rounds)
    .map(obj)
    .map((r) => {
      const label = str(r.label);
      const typeRaw = str(r.type);
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
      return {
        type: RoundType.safeParse(typeRaw).success ? typeRaw : "other",
        // a label the notes don't contain is the model's wording — drop it, keep the type
        label: label && sourceNorm.includes(normalizeForMatch(label)) ? label : null,
        durationMin: num(r.durationMin),
        difficulty: num(r.difficulty),
        platform: str(r.platform) && sourceNorm.includes(normalizeForMatch(str(r.platform))) ? str(r.platform) : null,
        questions: arr(r.questions).map(str).filter(keepQuestion),
      };
    })
    // a round needs something from the notes behind it: its label or a grounded question
    .filter((r) => {
      if (r.label || r.questions.length) return true;
      dropped.push(`a "${r.type}" round`);
      return false;
    });
  const date = str(json.date);
  return {
    date: /^\d{4}-\d{2}$/.test(date) ? date : null,
    outcome: str(json.outcome) || null,
    rounds,
    questions: arr(json.questions).map(str).filter(keepQuestion),
    dropped,
  };
}
