import "server-only";
import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { LevelBand, RoleArchetype } from "@jobflow/core";

/**
 * Shared pieces of the /api/interview routes: the scope query (a job, or a company with an
 * optional role / level / country), loose JSON reading for pasted chatbot replies, and one
 * error shape. The research logic itself lives in @jobflow/service.
 */

const uuid = (what: string) => z.string().uuid(`${what} must be an id.`);
const blankToUndef = (v: string | null) => (v == null || v.trim() === "" ? undefined : v.trim());

export const ScopeQuery = z
  .object({
    postingId: uuid("postingId").optional(),
    companyId: uuid("companyId").optional(),
    archetype: RoleArchetype.optional(),
    level: LevelBand.optional(),
    country: z
      .string()
      .regex(/^[A-Za-z]{2}$/, "country must be a 2-letter code like IN or US.")
      .transform((c) => c.toUpperCase())
      .optional(),
    /** free-text role for the research prompt ("Backend engineer") */
    role: z.string().max(120).optional(),
  })
  .refine((q) => q.postingId || q.companyId, "Give a postingId or a companyId.");
export type ScopeQuery = z.infer<typeof ScopeQuery>;

export function readScope(req: Request) {
  const sp = new URL(req.url).searchParams;
  return ScopeQuery.safeParse({
    postingId: blankToUndef(sp.get("postingId")),
    companyId: blankToUndef(sp.get("companyId")),
    archetype: blankToUndef(sp.get("archetype")),
    level: blankToUndef(sp.get("level")),
    country: blankToUndef(sp.get("country")),
    role: blankToUndef(sp.get("role")),
  });
}

export function badRequest(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

/** a 400 with the first readable message (service validation errors included) */
export function errorResponse(e: unknown, fallback: string) {
  if (e instanceof ZodError) {
    const i = e.issues[0];
    return badRequest(`${i?.path.length ? `${i.path.join(".")}: ` : ""}${i?.message ?? fallback}`);
  }
  const status = (e as { status?: number }).status === 404 ? 404 : 400;
  return badRequest(e instanceof Error && e.message ? e.message : fallback, status);
}

/**
 * A chatbot's reply, read leniently: a bare JSON object, or one wrapped in a ```json fence
 * or surrounded by prose. Returns undefined when no JSON object can be read.
 */
export function parseLooseJson(text: string): unknown {
  const t = text.trim();
  const tries: string[] = [t];
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) tries.push(fence[1].trim());
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a >= 0 && b > a) tries.push(t.slice(a, b + 1));
  for (const s of tries) {
    try {
      const v: unknown = JSON.parse(s);
      if (v && typeof v === "object") return v;
    } catch {
      /* next */
    }
  }
  return undefined;
}
