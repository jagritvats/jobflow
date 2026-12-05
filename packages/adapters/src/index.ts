export * from "./types.js";
export * from "./registry.js";
export * from "./detector/index.js";
export * from "./search.js";
export {
  safeUrl,
  isSafeUrl,
  checkUrlSyntax,
  isBlockedAddress,
  safeFetchText,
  UnsafeUrlError,
  DEFAULT_MAX_FEED_BYTES,
  type SafeUrlOptions,
  type SafeFetchOptions,
} from "./net.js";
export { parseFeed, decodeXmlEntities, xmlText, type FeedItem, type ParsedFeed } from "./feeds/xml.js";
export {
  RssFeedAdapter,
  parseRssItems,
  splitTitleCompany,
  atsLinksFromRaws,
  feedKeyFor,
  takeFeedError,
  type TextFetcher,
} from "./feeds/rss.js";
export { JsonFeedAdapter, parseJsonFeed, getPath } from "./feeds/jsonfeed.js";
export { GreenhouseAdapter, greenhouseLocation, greenhouseSalary, type GhPayRange } from "./ats/greenhouse.js";
export { LeverAdapter, leverSalary, type LeverSalaryRange } from "./ats/lever.js";
export { AshbyAdapter, ashbySalary, type AshbyCompensation, type AshbyCompComponent } from "./ats/ashby.js";
export { WorkableAdapter, parseWorkableJobs, workablePosted } from "./ats/workable.js";
export { SmartRecruitersAdapter } from "./ats/smartrecruiters.js";
export { RecruiteeAdapter, parseRecruiteeOffers, recruiteeDate } from "./ats/recruitee.js";
export { PersonioAdapter, parsePersonioXml, personioHost, personioYears } from "./ats/personio.js";
export { TeamtailorAdapter, parseTeamtailorRss, parseTeamtailorItems, teamtailorHost } from "./ats/teamtailor.js";
export { BambooHrAdapter, parseBambooJobs } from "./ats/bamboohr.js";
export { BreezyAdapter, parseBreezyPositions, breezyGoneRedirect } from "./ats/breezy.js";
export { RemoteOkAdapter, parseRemoteOk } from "./aggregators/remoteok.js";
export { JobicyAdapter, parseJobicyJobs, resetJobicyPacing, JOBICY_MIN_INTERVAL_MS } from "./aggregators/jobicy.js";
export { WorkdayAdapter, findCountryFacet, findCountrySites, relativePosted, parseWorkdaySlug, splitRedacted } from "./ats/workday.js";
export { EightfoldAdapter, parseEightfoldSlug } from "./ats/eightfold.js";
export { AmazonJobsAdapter } from "./ats/amazon.js";
export { OracleHcmAdapter } from "./ats/oracle.js";
export { RipplingAdapter, ripplingSalary, type RpPayRangeDetail } from "./ats/rippling.js";
export { JobviteAdapter, parseJobviteXml } from "./ats/jobvite.js";
export { AtlassianAdapter } from "./ats/atlassian.js";
export { JibeAdapter, parseJibeJobs } from "./ats/jibe.js";
export { TalentBrewAdapter, parseTalentBrewResults, jobPostingLd } from "./ats/talentbrew.js";
export { KekaAdapter } from "./ats/keka.js";
export { ZohoRecruitAdapter, zohoSalary, type ZohoJob } from "./ats/zoho.js";
export { FreshteamAdapter } from "./ats/freshteam.js";
export { KulaAdapter } from "./ats/kula.js";
export { HimalayasAdapter, resetHimalayasPause } from "./aggregators/himalayas.js";
export { HiristAdapter } from "./india/hirist.js";
export { CutshortAdapter, parseCutshortPage, CUTSHORT_CITY_SLUGS } from "./india/cutshort.js";
export { TimesJobsAdapter, timesJobsSalary } from "./india/timesjobs.js";
export { InstahyreAdapter } from "./india/instahyre.js";
export { WellfoundAdapter, parseWellfoundPage } from "./india/wellfound.js";
export { RedditHiringAdapter, findMegathread, parseHiringThread } from "./india/reddit.js";
export { RemotiveAdapter } from "./aggregators/remotive.js";
export { ArbeitnowAdapter } from "./aggregators/arbeitnow.js";
export { AdzunaSearchAdapter, parseAdzunaResults } from "./aggregators/adzuna.js";
export { CareerjetAdapter, hasCareerjetKey, parseCareerjetResponse, CAREERJET_LOCALES } from "./aggregators/careerjet.js";
export { JSearchAdapter, hasJSearchKey, parseJSearchResponse } from "./aggregators/jsearch.js";
export { HnWhoIsHiringAdapter, isSeekerPost } from "./hn/whoishiring.js";
export {
  GetroAdapter,
  extractGetroCollection,
  parseGetroJobs,
  getroSalary,
  clearGetroCache,
  type GetroJob,
  type GetroOrganization,
} from "./vc/getro.js";
export {
  ConsiderAdapter,
  parseConsiderBootstrap,
  parseConsiderJobs,
  considerSalary,
  clearConsiderCache,
  type ConsiderJob,
  type ConsiderSalary,
  type ConsiderBootstrap,
} from "./vc/consider.js";
export {
  YcJobsAdapter,
  extractYcDataPage,
  parseYcJobPostings,
  parseYcRelativeDate,
  ycDirectoryUrl,
  type YcJobPosting,
} from "./vc/yc.js";
// Shared structured salary formatting & schema.org JSON-LD baseSalary extraction.
export { formatRangeRaw, extractLdSalary, periodLabel, parseNum } from "./salary-raw.js";
// Tier-1 enrichment (§11.4) — comp cascade, cloud-safe.
export {
  fetchLevelsComp,
  parseLevelsMarkdown,
  familyMedianFor,
  slugFromName,
  slugCandidates,
  fetchLevelsMarket,
  parseLevelsMarketMarkdown,
  fetchLevelsCompanyMarket,
  parseLevelsCompanyMarketMarkdown,
  LEVELS_MARKET_SLUG,
  LEVELS_ROLE_SLUG,
  LEVELS_ATTRIBUTION,
  type LevelsComp,
  type LevelsMarketComp,
  type LevelsCompanyMarket,
  type LevelsMarketLevel,
  type LevelsRoleSlug,
} from "./enrich/levelsfyi.js";
export {
  fetchAdzunaSalary,
  hasAdzunaKeys,
  adzunaQuery,
  summarizeHistogram,
  ADZUNA_MARKET,
  type AdzunaSalary,
} from "./enrich/adzuna.js";
// Tier 3 — local agent only; deliberately NOT in the cloud `ADAPTERS` registry.
export {
  NaukriAdapter,
  LinkedInAdapter,
  AmbitionBoxEnricher,
  GlassdoorEnricher,
  Tier3DisabledError,
  DarwinboxAdapter,
  PeerlistAdapter,
  WellfoundLocalAdapter,
  wellfoundRoleFor,
  type Tier3Context,
  type LocalFetchInit,
} from "./tier3/index.js";
export { parseDarwinboxSlug, parseDarwinboxJobs } from "./tier3/darwinbox.js";
export { parsePeerlistPage, peerlistRoleFor } from "./tier3/peerlist.js";
// Tier-3 India-SWE poll targeting (pure config; used by the local agent's poll planner).
export {
  INDIA_TECH_HUBS,
  INDIA_SWE_QUERIES,
  buildIndiaSweTargets,
  buildTier3Targets,
  tier3TargetsFromQuery,
  lpaFloorFromInr,
  type Tier3PollTarget,
  type Tier3PollOptions,
} from "./tier3/targets.js";
// Community channels (Telegram public previews) — discovery via links, never trusted as postings.
export { fetchTelegramChannel, parseTelegramPreview, type TelegramFetchOptions } from "./community/telegram.js";
