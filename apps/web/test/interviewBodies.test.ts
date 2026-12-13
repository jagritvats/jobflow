import { describe, expect, it } from "vitest";
import { HiringPageBody, NotesBody } from "../lib/interviewBodies";

/**
 * The bodies /api/interview/notes and /api/interview/hiring-page accept — including what the
 * browser extension's "Capture this interview" sends. Fictional companies, example URLs.
 */

const TEXT = "Round 1: Online test, 90 minutes. Round 2: Machine coding, a parking lot.";

describe("NotesBody", () => {
  it("accepts a pasted experience as before (basis defaults to the user's own loop)", () => {
    const r = NotesBody.safeParse({ company: "Quillbyte", text: TEXT });
    expect(r.success && r.data.basis).toBe("user");
  });

  it("accepts the extension's capture: url + sourceKind + excerpt, basis reported", () => {
    const r = NotesBody.safeParse({
      company: "Quillbyte",
      role: "Backend engineer",
      text: TEXT,
      url: "https://www.geeksforgeeks.org/quillbyte-interview-experience/",
      sourceKind: "gfg",
      excerpt: true,
      basis: "reported",
    });
    expect(r.success).toBe(true);
    expect(r.success && r.data).toMatchObject({ sourceKind: "gfg", excerpt: true, basis: "reported" });
  });

  it("refuses a capture without its URL, and provenance words as a source kind", () => {
    expect(NotesBody.safeParse({ company: "Quillbyte", text: TEXT, sourceKind: "glassdoor" }).success).toBe(false);
    for (const kind of ["user", "agent", "prior", "jd"]) {
      expect(NotesBody.safeParse({ company: "Quillbyte", text: TEXT, url: "https://example.com/x", sourceKind: kind }).success).toBe(false);
    }
  });

  it("still needs a job or company", () => {
    expect(NotesBody.safeParse({ text: TEXT }).success).toBe(false);
  });
});

describe("HiringPageBody", () => {
  it("needs a full link and whose page it is", () => {
    expect(HiringPageBody.safeParse({ url: "https://quillbyte.example/how-we-hire", company: "Quillbyte" }).success).toBe(true);
    expect(HiringPageBody.safeParse({ url: "https://quillbyte.example/how-we-hire", companyId: "00000000-0000-4000-8000-000000000001" }).success).toBe(true);
    expect(HiringPageBody.safeParse({ url: "quillbyte.example", company: "Quillbyte" }).success).toBe(false);
    expect(HiringPageBody.safeParse({ url: "https://quillbyte.example/how-we-hire" }).success).toBe(false);
  });
});
