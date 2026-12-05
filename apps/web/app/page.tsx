import { getFeed } from "@/lib/feed";
import { pageAuth } from "@/lib/auth";
import { getRepo } from "@/lib/repo";
import { parseInitialFilters } from "@/lib/feedFilters";
import { setupProgress } from "@jobflow/service";
import { FeedView } from "@/components/FeedView";

// the caller's Jobs page; an empty corpus starts one background sync (never inside the request)
export const dynamic = "force-dynamic";
export const revalidate = 0;

interface PageSearchParams {
  view?: string;
  search?: string;
  cur?: string;
  minPay?: string;
  payCur?: string;
  stated?: string;
  priced?: string;
  res?: string;
  act?: string;
  co?: string;
}

export default async function Page({ searchParams }: { searchParams: Promise<PageSearchParams> }) {
  const [auth, repo, sp] = await Promise.all([pageAuth("/"), getRepo(), searchParams]);
  // `?view=<saved search id>` (or the older `?search=`) opens Jobs on that saved-search tab
  const viewId = sp.view ?? sp.search ?? null;
  const initialFilters = parseInitialFilters(sp as Record<string, string | undefined>);
  const [allSearches, data, progress] = await Promise.all([
    repo.listSavedSearches(auth.tenantId),
    getFeed(auth.tenantId),
    setupProgress(repo, auth.tenantId),
  ]);
  const searches = allSearches.filter((s) => s.asView);
  const view = viewId ? searches.find((s) => s.id === viewId) ?? null : null;
  const viewData = view ? await getFeed(auth.tenantId, { view: view.id, bootstrap: false }) : null;
  return (
    <FeedView
      initial={data}
      initialView={view?.id ?? null}
      initialViewData={viewData}
      initialFilters={initialFilters}
      views={searches.map((s) => ({ id: s.id, name: s.name }))}
      progress={progress}
    />
  );
}
