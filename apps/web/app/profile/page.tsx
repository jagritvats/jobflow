import { blankProfile, isOnboarded } from "@jobflow/pipeline";
import { listKnowledgeDocs, listResumes, summarizeResume, tenantProvider } from "@jobflow/service";
import { isOfflineProvider } from "@jobflow/llm";
import { pageAuth } from "@/lib/auth";
import { getRepo, ensureTenant } from "@/lib/repo";
import { listTailored } from "@/lib/tailor";
import { listSources } from "@/lib/sources";
import { AppFrame } from "@/components/AppFrame";
import { ProfileForm, type GenericDraft } from "@/components/ProfileForm";
import { ResumesManager } from "@/components/ResumesManager";
import { KnowledgeBase, type KnowledgeDocDTO } from "@/components/KnowledgeBase";
import { SectionNav } from "@/components/ui/SectionNav";

export const dynamic = "force-dynamic";

/** Anchors for the profile form — the ids live on ResumesManager, ProfileForm & KnowledgeBase sections. */
const PROFILE_SECTIONS = [
  { id: "resumes", label: "Base résumés" },
  { id: "resume", label: "Résumé" },
  { id: "contact", label: "Contact" },
  { id: "skills", label: "Skills & level" },
  { id: "prefs", label: "What you want" },
  { id: "about", label: "About you" },
  { id: "evidence", label: "Evidence Bank" },
  { id: "context", label: "Connected context" },
  { id: "answers", label: "Reusable answers" },
  { id: "knowledge", label: "Knowledge base" },
];

export default async function ProfilePage() {
  const auth = await pageAuth("/profile");
  const repo = await getRepo();
  await ensureTenant(repo, auth.tenantId);
  const [profile, config, rawResumes, rawDrafts, sources, knowledge] = await Promise.all([
    repo.getProfile(auth.tenantId).then((p) => p ?? blankProfile(auth.tenantId)),
    repo.getConfig(auth.tenantId),
    listResumes(repo, auth.tenantId),
    listTailored(auth.tenantId, null),
    listSources(auth.tenantId),
    listKnowledgeDocs(repo, auth.tenantId),
  ]);
  const drafts: GenericDraft[] = rawDrafts
    .filter((d) => d.kind !== "resume")
    .map((d) => ({ kind: d.kind, text: d.text, model: d.model }));
  const initialResumes = rawResumes.map(summarizeResume);
  const onboarded = isOnboarded(profile);

  return (
    <AppFrame
      wide
      title="Profile"
      intro={
        onboarded ? (
          "Who you are to JobFlow. Jobs are ranked against this, and every draft is built from it."
        ) : (
          <>
            Not set up yet — the quickest start is the <a href="/onboarding">guided setup</a> (upload your résumé, check what was found, pick what you
            want). Or fill this in by hand.
          </>
        )
      }
    >
      <div className="settings-layout">
        <SectionNav items={PROFILE_SECTIONS} />
        <div className="settings-main">
          <ResumesManager initialResumes={initialResumes} />
          <ProfileForm
            initialProfile={JSON.parse(JSON.stringify(profile))}
            initialDrafts={drafts}
            initialSources={sources}
            llmReady={!isOfflineProvider(tenantProvider(config))}
          />
          <KnowledgeBase initialDocs={JSON.parse(JSON.stringify(knowledge)) as KnowledgeDocDTO[]} />
        </div>
      </div>
    </AppFrame>
  );
}
