import { InMemoryRepository, type PurgeOptions, type Repository } from "@jobflow/db";
import {
  blankProfile,
  isOnboarded,
  loadFxRates,
  presetsForPosting,
  pollAll,
  pollBacklog,
  rebuildMatches,
  recheckPostings,
  syncLimitsFromEnv,
  type PollOptions,
  type PollStats,
  type RecheckStats,
} from "@jobflow/pipeline";
import type { CompanyType, InterviewChip, Match, PayView, Posting, Resume, ResumeAdvice, ResumeCategory, SearchQueryInput, ViewHiddenReason } from "@jobflow/core";
import { interviewChip, postingInterviewScope, priorProcess } from "@jobflow/core";
import { DEFAULT_FEED_SIZE, activeFx, alsoPostedText, applyView, classifyCompanyType, companyDisplayName, describeLocation, describePay, diversifyByCompany, diversifyKey, foldSiblings, payCurrencyOf, payDisplayOptions, postingAgeDays, resolveDisplayCurrency, scoreSourceTrust, siblingPlace, workableFor, type FormatPayOptions, type ProfilePrefs } from "@jobflow/core";
import { ensureTenant } from "./tenant.js";
import { corpusEmbedder } from "./embedder.js";
import { demoMode, demoSync } from "./demo-corpus.js";
import { corpusSyncing, startCorpusSync } from "./sync.js";

/** Serializable match-card DTO for the client UI (§11.6). */
export interface FeedCard {
  id: string;
  companyId: string;
  title: string;
  company: string;
  score: number;
  archetype: string;
  source: string;
  tier: string;
  ats: string;
  ageDays: number;
  atsDirect: boolean;
  /**
   * `label` is the whole plain-language line every surface shows as is ("Remote · worldwide",
   * "Hybrid · München, Germany", "Onsite · Bengaluru, India + Singapore"); `places` lists
   * every place for the Job page. `country` is the primary country's name (never the
   * legacy region "Europe" when the country is known); `countries` are ISO-2 codes.
   */
  location: {
    mode: string;
    label: string;
    place: string;
    places: string[];
    remoteGeo: string;
    country: string | null;
    countries: string[];
    confidence: number;
  };
  /** parsed years-of-experience the JD asks for (§11.2); nulls when unstated. */
  experience: { min: number | null; max: number | null; fit: "ok" | "stretch" | "far" | null };
  /**
   * workable for THIS user: an office in their home country or a market, or a remote role
   * open to where they live / a region they can work from. null = can't tell (no home or
   * markets set, or the posting's place is unknown). Region-neutral; a view signal only.
   */
  workable: boolean | null;
  /** posted by a staffing agency / third-party recruiter, not the employer */
  agency: boolean;
  /** the employer is an IT-services / outsourcing firm (company tagged "services"). */
  services: boolean;
  /** deterministic startup vs corporate tag ("startup" | "corporate" | null when unknown). */
  companyType: CompanyType | null;
  /** short reason shown in tooltips for `companyType`. */
  companyTypeReason: string | null;
  /** source trust 0..1 (§11): source prior × listing signals — real, open, answered. */
  trust: number;
  level: string | null;
  levelNote: string | null;
  stackNote: string | null;
  skills: string[];
  /**
   * Pay: what the posting states, else our estimate (§11.4), formatted ONCE by core's
   * `describePay` in the reader's "show pay in" currency and period: "₹30L–45L / yr (≈ $32k–48k)".
   * `estimate` is never blurred; a low-confidence one is a single "rough est. ~…" figure.
   */
  comp: PayView | null;
  /** currency the posting is priced in (stated → estimated → implied by location), or null */
  payCurrency: string | null;
  /** how `payCurrency` was determined */
  payCurrencySource: "stated" | "estimated" | "location" | null;
  rating: { overall: number; reviews: number } | null;
  redFlags: string[];
  applyUrl: string | null;
  /** don't-double-apply: true if this company+role is already in the CRM (§7). */
  applied: boolean;
  /** per-user overlay (tenant-scoped): bookmarked / archived by this tenant. */
  bookmarked: boolean;
  archived: boolean;
  /** global manual lifecycle: invalidated (spam/dupe/fake) + why. */
  invalidated: boolean;
  invalidReason: string | null;
  /** discovery-preset tags (india / us / eu-uk / global-remote) — filterable in the feed */
  presets: string[];
  /**
   * The same role posted by the same company for other countries (separate reqs, same title
   * and JD — `foldSiblings`): folded under this card, which is the sibling that scores best
   * for you. Each keeps its own id (its Job page), place and score. Empty when there are none.
   */
  siblings: Array<{ id: string; place: string; score: number }>;
  /** "Also posted for UK and Germany" — "" when the role has no siblings */
  alsoPosted: string;
  /** winning base résumé + per-résumé scores + honest apply/tailor/gap advice (null in single-résumé mode) */
  bestResume: {
    id: string;
    slug: string;
    name: string;
    score: number;
    scores: Record<string, number>;
    advice: ResumeAdvice | null;
  } | null;
  /**
   * Interview chip ("~6 rounds · OA → DSA → MC → HLD → HM → HR · guess"): the JD-stated process
   * when the posting has one, else the segment prior (basis "guess"). Computed from the posting
   * alone — no per-card queries; reported / researched loops show on the Job page's outlook.
   * Never a score input or a filter (invariant #4).
   */
  interview?: InterviewChip | null;
}

export interface FeedResumeOption {
  id: string;
  slug: string;
  name: string;
  category: ResumeCategory;
  isDefault: boolean;
}

export interface FeedData {
  cards: FeedCard[];
  /** tenant's base résumés (empty in single-résumé mode) — drives the "best résumé" rail filter */
  resumes: FeedResumeOption[];
  stats: {
    companies: number;
    postings: number;
    ranked: number;
    excluded: number;
    durable: boolean;
    /** offline fictional demo corpus (JOBFLOW_DEMO_DATA=1) */
    demo?: boolean;
    generatedAt: string;
    /** most recent board poll (ISO) — the UI warns when the corpus has gone unverified. */
    lastPolledAt: string | null;
    /** "ranked" = scored against the profile; "browse" = unscored (not onboarded yet). */
    mode: "ranked" | "browse";
    needsOnboarding: boolean;
    /** a background corpus sync is running in this process. */
    syncing: boolean;
    /** when a view was applied: how many cards it hid, per reason (never silent). */
    hidden?: Record<ViewHiddenReason, number>;
    hiddenTotal?: number;
    /** cards folded under a sibling's card ("also posted for …"), counted, never hidden silently */
    siblingsFolded?: number;
    /** more cards follow this page (ask again with `offset` + the page size) */
    hasMore?: boolean;
  };
  pay: {
    displayCurrency: string | null;
    floorCurrency: string;
    period: "year" | "month";
    fx: { asOf: string; perUsd: Readonly<Record<string, number>> };
    /** candidate's years of experience (null before onboarding) — for salary lookup links */
    userYoe?: number | null;
  };
}

/** The secondary views (per-user / lifecycle collections), rendered as feed cards. */
export type PostingView = "bookmarks" | "archived" | "invalidated";

/** Options for reading a tenant's feed. */
export interface FeedOptions {
  /** soft VIEW filter (never a hard exclusion, invariant #4): only roles workable for you (`FeedCard.workable`). */
  workableOnly?: boolean;
  /**
   * a saved search (by id) or an ad-hoc query applied as a VIEW: it hides only on
   * confidently-known values, never rescores, and the hidden counts are returned.
   */
  view?: string | SearchQueryInput | null;
  limit?: number;
  /**
   * skip this many cards (after grouping, the view and the employer spread) before taking
   * `limit` — "load more" paging. `stats.hasMore` says whether another page exists.
   */
  offset?: number;
  /**
   * spread the page across employers (default true): at most 3 cards per company in any 20,
   * the rest following later (`diversifyByCompany`). Order only — no score changes, nothing
   * hidden (invariant #4). false = pure score order (`--no-diversify`, "score order only").
   */
  diversify?: boolean;
  /**
   * when the shared corpus is empty, start ONE background sync (deduped across requests)
   * and return immediately instead of polling inside the request. Default true; multi-user
   * deployments leave syncing to the worker and pass false.
   */
  bootstrap?: boolean;
  /**
   * one card per role a company posts for several countries (default true): the sibling that
   * scores best for you, with "also posted for …" and the others reachable from it. Order and
   * grouping only — scores untouched, the folded count reported (`stats.siblingsFolded`).
   */
  groupSiblings?: boolean;
}

/** What one sync polls: `full` (every due board and slow feed, no time box) or the default sweep. */
export interface SyncOptions {
  full?: boolean;
  /** a fixed board cap for this sync (the CLI's `--max-boards`); else `JOBFLOW_SYNC_MAX_BOARDS`, else every due board */
  maxBoards?: number;
  /** a tighter board-fetch time budget (a request-bound refresh); else `JOBFLOW_SYNC_MINUTES`, else 5 min */
  timeBudgetMs?: number;
  log?: (m: string) => void;
  /** structured progress events (the sync run manager folds them into SyncProgress) */
  onProgress?: PollOptions["onProgress"];
  /** cancel: stop starting boards/feeds; nothing is retired from the partial run */
  signal?: AbortSignal;
}

/**
 * Board-fetch time budget of the default sweep (`JOBFLOW_SYNC_MINUTES` overrides). Every DUE
 * board is polled — the budget scales with the registry and its cadences — but a run stops
 * starting new boards after this long, so a backlog (a fresh 240-board registry, a weekly
 * cohort coming due together) spreads over the next runs instead of one long sync.
 */
export const SYNC_TIME_BUDGET_MS = 5 * 60_000;

/**
 * The pollAll options of one sync — shared by the web's background sync, `jobflow sync` and
 * the MCP `sync` tool so they can't drift. The default sweep caps postings per board
 * (embedding cost) and skips slow feeds; boards: every due one, most overdue first, inside
 * the time budget, except a fresh registry's first sync, which stops at 25 boards / 90 s so
 * the first feed comes fast (`pollAll`'s "auto"). `full` drops every bound.
 */
export function syncPollOptions(opts: SyncOptions = {}): PollOptions {
  const log = {
    ...(opts.log ? { log: opts.log } : {}),
    ...(opts.onProgress ? { onProgress: opts.onProgress } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
  };
  if (opts.full) return { embedder: corpusEmbedder(), maxBoards: opts.maxBoards ?? Infinity, timeBudgetMs: Infinity, ...log };
  const env = syncLimitsFromEnv();
  return {
    embedder: corpusEmbedder(),
    limitPerCompany: 50,
    maxBoards: opts.maxBoards ?? env.maxBoards ?? "auto",
    timeBudgetMs: opts.timeBudgetMs ?? env.timeBudgetMs ?? SYNC_TIME_BUDGET_MS,
    skipSlowFeeds: true,
    telegramChannels: [],
    ...log,
  };
}

/** discover seeds + poll boards/feeds — bounded, the same routine the worker runs. */
export async function syncCorpus(repo: Repository, opts: SyncOptions = {}): Promise<PollStats> {
  // demo mode (JOBFLOW_DEMO_DATA=1) "fetches" the offline fictional corpus — never the network
  if (demoMode()) return demoSync(repo, { onProgress: opts.onProgress, signal: opts.signal });
  // the discovery plan (each tenant's preset + custom sources + saved searches) decides
  // WHAT is polled; `syncPollOptions` decides how much of it this run takes
  return pollAll(repo, syncPollOptions(opts));
}

/**
 * Does the local schedule owe the registry a catch-up sync? True while boards have never
 * been polled — the first sync is capped and a time-boxed one can stop short — so the web
 * app keeps syncing every quarter-hour until the whole registry has had its first poll,
 * instead of leaving most of it for the next 6-hour run.
 */
export async function needsCatchUpSync(repo: Repository): Promise<boolean> {
  return (await pollBacklog(repo)).neverPolled > 0;
}

/**
 * Rank the shared corpus for one tenant. Never ranks against an empty, un-onboarded
 * profile — there is no candidate to score yet, so any score would be invented.
 */
export async function rankTenant(repo: Repository, tenantId: string): Promise<boolean> {
  const profile = await repo.getProfile(tenantId);
  if (!profile || !isOnboarded(profile)) return false;
  await rebuildMatches(repo, profile, { embedder: corpusEmbedder() });
  return true;
}

/**
 * Read the tenant's feed. Before onboarding it's a BROWSE feed — the freshest, most
 * trustworthy postings, unscored — so a new user sees real jobs without fake fit scores.
 */
export async function getFeed(repo: Repository, tenantId: string, opts: FeedOptions = {}): Promise<FeedData> {
  await ensureTenant(repo, tenantId);
  const profile = await repo.getProfile(tenantId);
  const limit = opts.limit ?? profile?.prefs.feedSize ?? DEFAULT_FEED_SIZE;
  const offset = Math.max(0, Math.floor(opts.offset ?? 0));
  // everything up to the end of this page has to be read to cut it in the right place
  const want = offset + limit;
  const onboarded = isOnboarded(profile);
  const spread = opts.diversify !== false;
  const group = opts.groupSiblings !== false;
  if (!onboarded) {
    const fetchN = group ? want * 2 : want;
    const fetched = await browsePostings(repo, fetchN);
    const folded = group ? foldSiblings(fetched, (p) => p) : null;
    const all = folded ? folded.shown : fetched;
    // spread the whole run, then cut the page, so page 2 continues page 1's order
    const ordered = spread ? diversifyByCompany(all, (p) => diversifyKey(p.companyName)) : all;
    const browse = ordered.slice(offset, want);
    if (fetched.length === 0 && opts.bootstrap !== false) void startCorpusSync(repo, undefined, undefined, { trigger: "first_run" });
    const sibs = new Map(browse.map((p) => [p.id, (folded?.siblings.get(p) ?? []).map((s) => ({ posting: s, score: 0 }))]));
    const data = await shapeBrowse(repo, tenantId, browse, sibs);
    return { ...data, stats: { ...data.stats, hasMore: ordered.length > want || fetched.length >= fetchN } };
  }
  // fetch past the page when grouping, so a folded sibling's place doesn't take a slot
  const fetchLimit = group ? Math.min(want * 3, Math.max(want, 600)) : want;
  let matches = await repo.listMatches(tenantId, fetchLimit);
  if (matches.length === 0 && opts.bootstrap !== false) {
    const activeCount = await repo.countActivePostings();
    if (activeCount === 0) void startCorpusSync(repo, async () => void (await rankTenant(repo, tenantId)), undefined, { trigger: "first_run" });
    else {
      await rankTenant(repo, tenantId);
      matches = await repo.listMatches(tenantId, fetchLimit);
    }
  }
  // the store had more rows than were read: another page exists even if this read ends here
  const storeHasMore = matches.length >= fetchLimit;
  if (opts.workableOnly && profile) matches = matches.filter((m) => workableFor(m.posting.location, profile.prefs) !== false);
  // the spread runs on what is SHOWN (after the view), over the whole run so pages continue
  // each other's order; the page is cut after it
  const order = (ms: typeof matches) => (spread ? diversifyByCompany(ms, (m) => diversifyKey(m.posting.companyName), { scoreOf: (m) => m.score }) : ms);
  // sibling groups fold AFTER the view (a hidden sibling isn't "also posted"), before the page cut
  const page = async (ms: typeof matches) => {
    const folded = group ? foldSiblings(ms, (m) => m.posting) : null;
    const ordered = order(folded ? folded.shown : ms);
    const shown = ordered.slice(offset, want);
    const sibs = new Map(shown.map((m) => [m.posting.id, (folded?.siblings.get(m) ?? []).map((s) => ({ posting: s.posting, score: s.score }))]));
    const data = await shape(repo, tenantId, shown, sibs);
    const siblingsFolded = [...sibs.values()].reduce((n, xs) => n + xs.length, 0);
    const hasMore = ordered.length > want || storeHasMore;
    return { ...data, stats: { ...data.stats, hasMore, ...(group ? { siblingsFolded } : {}) } };
  };
  if (opts.view) {
    const query = typeof opts.view === "string" ? (await repo.getSavedSearch(tenantId, opts.view))?.query : opts.view;
    if (query) {
      const v = applyView(matches, query, { presetsOf: presetsForPosting });
      const data = await page(v.shown);
      return { ...data, stats: { ...data.stats, hidden: v.hidden, hiddenTotal: v.hiddenTotal } };
    }
  }
  return page(matches);
}

/** folded siblings per shown posting id (`getFeed`) */
type SiblingsById = Map<string, Array<{ posting: Posting; score: number }>>;

/** a card's siblings + its "also posted for …" line */
function withSiblings(card: FeedCard, lead: Posting, sibs: SiblingsById | undefined): FeedCard {
  const list = sibs?.get(card.id) ?? [];
  if (!list.length) return card;
  const own = siblingPlace(lead.location);
  // a sibling in the lead's own country is named by its city ("Austin" next to a New York lead)
  const placeOf = (q: Posting) => {
    const pl = siblingPlace(q.location);
    return pl === own ? describeLocation(q.location).place || pl : pl;
  };
  const siblings = list.map((s) => ({ id: s.posting.id, place: placeOf(s.posting), score: s.score }));
  return { ...card, siblings, alsoPosted: alsoPostedText(siblings.map((s) => s.place)) };
}

/** Cards for arbitrary postings (+ optional scores) — e.g. ad-hoc search results. */
export async function toCards(
  repo: Repository,
  tenantId: string,
  items: Array<{ posting: Posting; match: Pick<Match, "score" | "levelNote" | "stackNote" | "redFlags"> | null }>,
): Promise<FeedCard[]> {
  const ctx = await cardCtx(repo, tenantId);
  return items.map((i) => buildCard(i.posting, i.match, ctx));
}

/** Force a fresh poll of the live Tier 1-2 sources + re-rank, then return the feed. */
export async function refreshFeed(repo: Repository, tenantId: string): Promise<FeedData> {
  await ensureTenant(repo, tenantId);
  // request-bound (the route allows 120 s): boards it doesn't reach lead the next sync
  await syncCorpus(repo, { timeBudgetMs: 60_000 });
  await rankTenant(repo, tenantId);
  return getFeed(repo, tenantId, { bootstrap: false });
}

/** Re-rank only (after a settings change) — no re-poll. */
export async function rerankOnly(repo: Repository, tenantId: string): Promise<FeedData> {
  await rankTenant(repo, tenantId);
  return getFeed(repo, tenantId, { bootstrap: false });
}

/** freshest × most trustworthy active postings — the pre-onboarding browse feed. */
async function browsePostings(repo: Repository, limit: number): Promise<Posting[]> {
  const key = (p: Posting) => scoreSourceTrust(p).score / (1 + postingAgeDays(p) / 14);
  // streamed (trust reads the JD, so full rows), holding only the best `limit` plus a slack
  // between cuts — never the whole corpus. Ties keep id order: a stable sort over the stream.
  let best: Array<{ p: Posting; k: number }> = [];
  const cut = () => {
    best.sort((a, b) => b.k - a.k || (a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0));
    best = best.slice(0, limit);
  };
  for await (const batch of repo.iterateActivePostings()) {
    for (const p of batch) if (p.status === "active" && !p.canonicalId) best.push({ p, k: key(p) });
    if (best.length > limit * 2 + 500) cut();
  }
  cut();
  return best.map((b) => b.p);
}

async function shapeBrowse(repo: Repository, tenantId: string, postings: Posting[], sibs?: SiblingsById): Promise<FeedData> {
  const data = await shape(repo, tenantId, []);
  const ctx = await cardCtx(repo, tenantId);
  const cards = postings.map((p) => withSiblings(buildCard(p, null, ctx), p, sibs));
  return {
    cards,
    resumes: resumeOptions(ctx.resumes),
    stats: { ...data.stats, ranked: 0, mode: "browse", needsOnboarding: true, siblingsFolded: cards.reduce((n, c) => n + c.siblings.length, 0) },
    pay: ctx.payMeta,
  };
}

/** Card context — the per-user overlays needed to render correct action state. */
interface CardCtx {
  /** the profile's years of experience — to mark how far the JD's ask is (null before
   *  onboarding: there's no candidate to compare with yet). */
  yoe: number | null;
  appliedKeys: Set<string>;
  bookmarked: Set<string>;
  archived: Set<string>;
  /** companies tagged "services" (IT-services / outsourcing employers). */
  servicesCompanyIds: Set<string>;
  /** company tags keyed by company id (used for startup vs corporate tagging). */
  companyTagsById: Map<string, string[]>;
  /** the onboarded profile's region prefs — for `workable` (null before onboarding) */
  prefs: ProfilePrefs | null;
  /** how this reader wants pay shown ("show pay in" currency + per year/month) */
  pay: Pick<FormatPayOptions, "currency" | "period">;
  /** serializable pay metadata (display/floor currency, period, active FX table) for client filters */
  payMeta: FeedData["pay"];
  /** tenant's base résumés for best-résumé card badges & rail filter */
  resumes: Resume[];
  resumeById: Map<string, Resume>;
}

/** Everything `buildCard` needs beyond the posting, loaded once per request. */
async function cardCtx(repo: Repository, tenantId: string, companies?: Awaited<ReturnType<Repository["listCompanies"]>>): Promise<CardCtx> {
  const [appliedKeys, userState, profile, cos, resumes] = await Promise.all([
    repo.appliedDedupKeys(tenantId),
    repo.getPostingUserState(tenantId),
    repo.getProfile(tenantId),
    companies ?? repo.listCompanies(),
    repo.listResumes(tenantId),
    // the store's cached FX table (refreshed by syncs), so "≈" figures use the newest rate
    loadFxRates(repo).catch(() => null),
  ]);
  const fx = activeFx();
  return {
    yoe: isOnboarded(profile) ? (profile ?? blankProfile(tenantId)).yoe : null,
    appliedKeys,
    bookmarked: userState.bookmarked,
    archived: userState.archived,
    servicesCompanyIds: new Set(cos.filter((c) => c.tags.includes("services")).map((c) => c.id)),
    companyTagsById: new Map(cos.map((c) => [c.id, c.tags])),
    prefs: isOnboarded(profile) && profile ? profile.prefs : null,
    pay: payDisplayOptions(profile?.prefs),
    payMeta: {
      displayCurrency: profile?.prefs ? resolveDisplayCurrency(profile.prefs) : null,
      floorCurrency: (profile?.prefs.currency || "USD").toUpperCase(),
      period: profile?.prefs.display?.period ?? "year",
      fx: { asOf: fx.asOf, perUsd: { ...fx.perUsd } },
      userYoe: isOnboarded(profile) && profile ? profile.yoe : null,
    },
    resumes,
    resumeById: new Map(resumes.map((r) => [r.id, r])),
  };
}

/** Build one card from a posting + its (optional) match. Single source of card shape. */
function buildCard(
  p: Posting,
  m: Pick<Match, "score" | "levelNote" | "stackNote" | "redFlags" | "resumeId" | "resumeSlug" | "resumeScores" | "resumeAdvice"> | null,
  ctx: CardCtx,
): FeedCard {
  const ageDays = Math.floor(postingAgeDays(p)); // source publish date, else first seen
  const where = describeLocation(p.location);
  const trust = scoreSourceTrust(p);
  const comp = compLabel(p, ctx);
  const payCur = payCurrencyOf(p);
  const coType = classifyCompanyType({
    companyName: p.companyName,
    companyTags: ctx.companyTagsById.get(p.companyId),
    source: p.source,
    atsType: p.atsType,
    title: p.title,
    jdText: p.jdText,
  });
  const winResume = m?.resumeId ? ctx.resumeById.get(m.resumeId) : undefined;
  const bestResume =
    m?.resumeId && (winResume || m.resumeSlug)
      ? {
          id: m.resumeId,
          slug: winResume?.slug ?? m.resumeSlug ?? "",
          name: winResume?.name ?? m.resumeAdvice?.resumeName ?? m.resumeSlug ?? "",
          score: m.score,
          scores: m.resumeScores ?? {},
          advice: m.resumeAdvice ?? null,
        }
      : null;
  return {
    id: p.id,
    companyId: p.companyId,
    title: p.title,
    company: companyDisplayName(p.companyName),
    score: m?.score ?? 0,
    archetype: p.roleArchetype,
    source: p.source,
    tier: p.tier,
    ats: p.atsType,
    ageDays,
    atsDirect: p.atsType !== "unknown",
    location: {
      mode: p.location.mode,
      label: where.label,
      place: where.place,
      places: where.places,
      remoteGeo: p.location.remoteGeo,
      country: where.country,
      countries: where.countries,
      confidence: p.location.confidence,
    },
    experience: { min: p.experience.min, max: p.experience.max, fit: experienceFit(p.experience.min, ctx.yoe) },
    workable: ctx.prefs ? workableFor(p.location, ctx.prefs) : null,
    agency: trust.agency,
    services: ctx.servicesCompanyIds.has(p.companyId),
    companyType: coType.type,
    companyTypeReason: coType.reason,
    trust: Math.round(trust.score * 100) / 100,
    level: p.levelBand,
    levelNote: m?.levelNote ?? null,
    stackNote: m?.stackNote ?? null,
    skills: p.jdSkills.slice(0, 10),
    comp,
    payCurrency: payCur.currency,
    payCurrencySource: payCur.source,
    rating: ratingOf(p),
    redFlags: comp?.warning ? [...(m?.redFlags ?? []), comp.warning] : (m?.redFlags ?? []),
    applyUrl: p.applyUrl,
    applied: ctx.appliedKeys.has(p.dedupKey),
    bookmarked: ctx.bookmarked.has(p.id),
    archived: ctx.archived.has(p.id),
    invalidated: p.status === "invalidated",
    invalidReason: p.invalidReason ?? null,
    presets: presetsForPosting(p),
    siblings: [],
    alsoPosted: "",
    bestResume,
    interview: interviewChipFor(p, ctx.companyTagsById.get(p.companyId) ?? null, coType.type),
  };
}

/** the card's interview chip: the JD's stated process, else the (pure, cheap) segment prior */
function interviewChipFor(p: Posting, companyTags: readonly string[] | null, companyType: CompanyType | null): InterviewChip | null {
  try {
    return interviewChip(p.interviewProcess ?? priorProcess(postingInterviewScope(p, { companyTags, companyType })));
  } catch {
    return null; // display sugar: a bad stored row never breaks the feed
  }
}

function resumeOptions(resumes: Resume[]): FeedResumeOption[] {
  return resumes.map((r) => ({ id: r.id, slug: r.slug, name: r.name, category: r.category, isDefault: r.isDefault }));
}

async function shape(repo: Repository, tenantId: string, matches: Awaited<ReturnType<Repository["listMatches"]>>, sibs?: SiblingsById): Promise<FeedData> {
  const [companies, activeCount] = await Promise.all([repo.listCompanies(), repo.countActivePostings()]);
  const ctx = await cardCtx(repo, tenantId, companies);
  const cards: FeedCard[] = matches.map((m) => withSiblings(buildCard(m.posting, m, ctx), m.posting, sibs));
  const polled = companies.map((c) => (c.lastPolled ? new Date(c.lastPolled as string | Date).getTime() : 0));
  const lastPolled = Math.max(0, ...polled);
  return {
    cards,
    resumes: resumeOptions(ctx.resumes),
    stats: {
      companies: companies.length,
      postings: activeCount,
      ranked: cards.length,
      excluded: 0,
      // what the store actually is, not a guess from env vars (the web defaults to PGlite)
      durable: !(repo instanceof InMemoryRepository),
      demo: process.env.JOBFLOW_DEMO_DATA === "1",
      generatedAt: new Date().toISOString(),
      lastPolledAt: lastPolled ? new Date(lastPolled).toISOString() : null,
      mode: "ranked",
      needsOnboarding: false,
      syncing: corpusSyncing(),
    },
    pay: ctx.payMeta,
  };
}

/** A secondary collection (bookmarks / archived / invalidated), shaped as feed cards. */
export async function getPostingsView(repo: Repository, tenantId: string, view: PostingView): Promise<{ cards: FeedCard[]; view: PostingView }> {
  await ensureTenant(repo, tenantId);
  const ctx = await cardCtx(repo, tenantId);

  const postings =
    view === "bookmarks"
      ? await repo.listBookmarkedPostings(tenantId)
      : view === "archived"
        ? await repo.listArchivedPostings(tenantId)
        : await repo.listInvalidatedPostings();

  const matches = await repo.listMatchesForPostings(tenantId, postings.map((p) => p.id));
  const byPosting = new Map(matches.map((m) => [m.postingId, m]));
  const cards = postings
    .map((p) => buildCard(p, byPosting.get(p.id) ?? null, ctx))
    .sort((a, b) => b.score - a.score);
  return { cards, view };
}

/** Mass recheck a set of postings (re-poll their boards) + re-rank, then return the feed. */
export async function recheckFeed(repo: Repository, tenantId: string, postingIds: string[]): Promise<FeedData & { recheck: RecheckStats }> {
  await ensureTenant(repo, tenantId);
  const recheck = await recheckPostings(repo, postingIds, { limit: 50, embedder: corpusEmbedder() });
  await rankTenant(repo, tenantId);
  return { ...(await getFeed(repo, tenantId, { bootstrap: false })), recheck };
}

/** Bulk soft-delete / hard-purge postings older than a threshold; return the fresh feed. */
export async function purgeOldFeed(repo: Repository, tenantId: string, opts: PurgeOptions): Promise<FeedData & { purged: number }> {
  await ensureTenant(repo, tenantId);
  const purged = await repo.purgeOldPostings(opts);
  const profile = await repo.getProfile(tenantId);
  const matches = await repo.listMatches(tenantId, profile?.prefs.feedSize ?? DEFAULT_FEED_SIZE);
  return { ...(await shape(repo, tenantId, matches)), purged };
}

/** The card's pay — core's one formatter, in this reader's display currency + period. */
function compLabel(p: Posting, ctx: Pick<CardCtx, "pay">): FeedCard["comp"] {
  return describePay(p, ctx.pay);
}

function ratingOf(p: Posting): { overall: number; reviews: number } | null {
  // ratings come from Tier-3 enrichment (local agent), surfaced via company.* later.
  return null;
}

/** Same bands the scorer uses: ≤1 yr short is normal, 2 a stretch, 3+ usually screened out. */
function experienceFit(min: number | null, yoe: number | null): "ok" | "stretch" | "far" | null {
  if (min == null || yoe == null) return null;
  const gap = min - yoe;
  return gap <= 1 ? "ok" : gap <= 2 ? "stretch" : "far";
}
