import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Redirect `/tailor?job=<id>&base=<slug>` to the canonical `/tailor/<id>?base=<slug>` route. */
export default async function TailorIndexPage({
  searchParams,
}: {
  searchParams: Promise<{ job?: string; base?: string }>;
}) {
  const { job, base } = await searchParams;
  if (!job?.trim()) redirect("/");
  const qs = base?.trim() ? `?base=${encodeURIComponent(base.trim())}` : "";
  redirect(`/tailor/${encodeURIComponent(job.trim())}${qs}`);
}
