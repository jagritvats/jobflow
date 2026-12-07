import { describe, expect, it } from "vitest";
import { chunkKnowledge, parseKnowledgeMarkdown, selectKnowledge, type KnowledgeDoc } from "../src/index.js";

const T = "00000000-0000-4000-8000-000000000002";
let n = 0;
function doc(over: Partial<KnowledgeDoc> = {}): KnowledgeDoc {
  n++;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    tenantId: T,
    title: "Notes",
    body: "",
    tags: [],
    kind: "notes",
    enabled: true,
    sourceKey: null,
    updatedAt: new Date(0),
    ...over,
  };
}

describe("chunkKnowledge", () => {
  it("scopes chunks to their heading and never splits a paragraph", () => {
    const d = doc({ title: "Experience", body: "Intro line.\n\n## Payments\nOwned the Kafka settlement pipeline.\n\nCut p95 to 2 s.\n\n## Research\nPublished a paper on agents." });
    const c = chunkKnowledge(d);
    expect(c.map((x) => x.heading)).toEqual(["", "Payments", "Research"]);
    expect(c[1]!.text).toBe("Owned the Kafka settlement pipeline.\n\nCut p95 to 2 s.");
    expect(c.every((x) => x.title === "Experience" && x.docId === d.id)).toBe(true);
  });

  it("starts a new chunk once a heading's text passes ~900 chars", () => {
    const para = "word ".repeat(100).trim(); // ~500 chars
    const c = chunkKnowledge(doc({ body: `## Long\n${para}\n\n${para}\n\n${para}` }));
    expect(c.length).toBe(3);
    expect(c.every((x) => x.heading === "Long")).toBe(true);
  });
});

describe("selectKnowledge", () => {
  const notes = doc({
    title: "Experience",
    body: "## Streaming\nRan the Kafka consumer fleet for settlements.\n\n## Frontend\nBuilt a React dashboard.\n\n## Hobbies\nWatercolour on weekends.",
  });
  const rules = doc({ title: "Wording rules", kind: "rules", body: '- Never write "main engineer".' });
  const off = doc({ title: "Private", enabled: false, body: "## Streaming\nKafka study plan." });

  it("always sends enabled rules whole; never sends disabled docs", () => {
    const s = selectKnowledge([notes, rules, off], { skills: ["kafka"], text: "Backend Engineer" });
    expect(s.rules.map((d) => d.title)).toEqual(["Wording rules"]);
    expect(s.chunks.some((c) => c.title === "Private")).toBe(false);
  });

  it("puts the job-relevant chunk first under a tight budget, and keeps base order", () => {
    const tight = selectKnowledge([notes], { skills: ["kafka"], text: "Backend Engineer" }, { budgetChars: 50 });
    expect(tight.chunks.map((c) => c.heading)).toEqual(["Streaming"]);
    const roomy = selectKnowledge([notes], { skills: ["react"], text: "Frontend Engineer" }, { budgetChars: 10_000 });
    expect(roomy.chunks.map((c) => c.heading)).toEqual(["Streaming", "Frontend", "Hobbies"]);
  });

  it("is deterministic (the draft cache key depends on it)", () => {
    const a = selectKnowledge([notes, rules], { skills: ["kafka", "react"], text: "Full-stack" }, { budgetChars: 120 });
    const b = selectKnowledge([notes, rules], { skills: ["kafka", "react"], text: "Full-stack" }, { budgetChars: 120 });
    expect(a).toEqual(b);
  });

  it("drops a rules doc that would blow the rules budget rather than truncating it", () => {
    const huge = doc({ title: "Huge rules", kind: "rules", body: "x".repeat(7000) });
    const s = selectKnowledge([rules, huge], { skills: [], text: "" });
    expect(s.rules.map((d) => d.title)).toEqual(["Wording rules"]);
    expect(s.skippedRules).toEqual(["Huge rules"]);
  });
});

describe("parseKnowledgeMarkdown", () => {
  it("reads front matter: title, tags, kind, enabled", () => {
    const raw = "---\ntitle: \"My rules\"\ntags: [voice, style]\nkind: rules\nenabled: false\n---\n# Ignored heading\nNo em dashes.\n";
    const d = parseKnowledgeMarkdown(raw, "file-name");
    expect(d).toEqual({ title: "My rules", body: "# Ignored heading\nNo em dashes.", tags: ["voice", "style"], kind: "rules", enabled: false });
  });

  it("falls back to the first # heading (removed from the body), then the file name", () => {
    expect(parseKnowledgeMarkdown(String.fromCharCode(0xfeff) + "# Projects\r\n\r\nBuilt a queue.", "x")).toMatchObject({ title: "Projects", body: "Built a queue.", kind: "notes", enabled: true, tags: [] });
    expect(parseKnowledgeMarkdown("Just text.", "story")).toMatchObject({ title: "story", body: "Just text." });
  });
});
