import type { DiscoveryPreset } from "./types.js";
import { REMOTE_FIRST_COMPANIES } from "./companies.js";

/**
 * `global-remote` — work-from-anywhere: worldwide remote roles (Himalayas with no country,
 * Remotive, Remote OK, Jobicy), HN, and remote-first employers. No market: country-filtered boards aren't
 * the point here, and nothing is assumed about where the user lives.
 */
export const GLOBAL_REMOTE_PRESET: DiscoveryPreset = {
  id: "global-remote",
  label: "Global remote",
  description: "Worldwide remote roles from remote boards and Hacker News, plus remote-first employers.",
  markets: [],
  feeds: [
    {
      id: "global-remote.himalayas",
      source: "himalayas",
      targets: [
        { query: "software engineer", limit: 60, params: { country: "" } },
        { query: "backend", limit: 40, params: { country: "" } },
      ],
    },
    {
      id: "global-remote.remotive",
      source: "remotive",
      targets: [
        { query: "software engineer", limit: 60 },
        { query: "backend", limit: 40 },
      ],
    },
    { id: "global-remote.hn_whoishiring", source: "hn_whoishiring", targets: [{ query: "remote", limit: 80 }] },
    // Remote OK has no region filter, only tags, so it lives here; its rows are mostly
    // open worldwide. Applies link back to the Remote OK listing (its API terms).
    {
      id: "global-remote.remoteok",
      source: "remoteok",
      targets: [
        { query: "engineer", limit: 100 },
        { query: "dev", limit: 100 },
      ],
    },
    // Jobicy: remote roles by Jobicy geo, last 7 days. Its terms allow one automated pass an
    // hour, which the adapter enforces per target; `slow` keeps request-bound refreshes off it.
    // "anywhere" is Jobicy's worldwide geo (~30 roles a week, every function).
    { id: "global-remote.jobicy", source: "jobicy", slow: true, targets: [{ limit: 100, params: { geo: "anywhere" } }] },
    {
      id: "global-remote.consider",
      source: "consider",
      targets: [
        { limit: 50, params: { host: "jobs.sequoiacap.com", label: "Sequoia", remote: true, jobFunctions: "Engineering" } },
        { limit: 50, params: { host: "jobs.lsvp.com", label: "Lightspeed", remote: true, jobFunctions: "Engineering" } },
        { limit: 50, params: { host: "jobs.firstround.com", label: "First Round", remote: true, jobFunctions: "Engineering" } },
        { limit: 50, params: { host: "jobs.bvp.com", label: "Bessemer", remote: true, jobFunctions: "Engineering" } },
      ],
    },
    {
      id: "global-remote.getro",
      source: "getro",
      targets: [
        { limit: 50, params: { host: "jobs.accel.com", label: "Accel", workMode: "remote", jobFunctions: "Software Engineering" } },
        { limit: 50, params: { host: "jobs.khoslaventures.com", label: "Khosla Ventures", workMode: "remote", jobFunctions: "Software Engineering" } },
        { limit: 50, params: { host: "jobs.generalcatalyst.com", label: "General Catalyst", workMode: "remote", jobFunctions: "Software Engineering" } },
        { limit: 50, params: { host: "jobs.craftventures.com", label: "Craft Ventures", workMode: "remote", jobFunctions: "Software Engineering" } },
        { limit: 50, params: { host: "jobs.techstars.com", label: "Techstars", workMode: "remote", jobFunctions: "Software Engineering" } },
      ],
    },
    {
      id: "global-remote.yc",
      source: "yc",
      targets: [{ limit: 50, params: { role: "software-engineer", location: "remote" } }],
    },
  ],
  seedCompanies: REMOTE_FIRST_COMPANIES,
  telegramChannels: [],
  tier3: null,
  profileDefaults: {
    currency: "USD",
    remoteGeoOk: ["worldwide"],
    locationWeights: [{ label: "remote", weight: 1.0 }],
  },
};
