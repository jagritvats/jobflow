import Link from "next/link";
import { notFound } from "next/navigation";
import { getPrepPlan, JobNotFoundError, type PrepPlanView } from "@jobflow/service";
import { AppFrame } from "@/components/AppFrame";
import { Icon } from "@/components/ui";
import { PrepView } from "@/components/PrepView";
import { pageAuth } from "@/lib/auth";
import { getRepo } from "@/lib/repo";

export const dynamic = "force-dynamic";

/**
 * The prep plan for one job's interviews: per round what it tests and who runs it, ranked
 * topics, practice outlines, stories from the user's own material, likely résumé probes and a
 * schedule for the budget. Deterministic and offline (core `buildPrepPlan`); prep only.
 */
export default async function PrepPage({ params }: { params: Promise<{ postingId: string }> }) {
  const { postingId } = await params;
  const auth = await pageAuth(`/prep/${postingId}`);
  const repo = await getRepo();
  let view: PrepPlanView;
  try {
    view = await getPrepPlan(repo, auth.tenantId, postingId);
  } catch (e) {
    if (e instanceof JobNotFoundError) notFound();
    throw e;
  }
  const p = view.plan;
  return (
    <AppFrame
      wide
      title={`Prep: ${p.title}`}
      eyebrow={
        <Link href={`/jobs/${postingId}`}>
          <Icon name="arrowLeft" size={14} /> {p.companyName ? `${p.companyName} · ` : ""}
          {p.title}
        </Link>
      }
      intro="A plan built from the interview outlook and your own material: outlines to practise with, never model answers."
    >
      <PrepView initial={JSON.parse(JSON.stringify(view))} />
    </AppFrame>
  );
}
