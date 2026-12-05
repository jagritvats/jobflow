import "server-only";
import { createRepository, defaultDataDir, storeKind, type Repository } from "@jobflow/db";
import {
  corpusSyncing,
  ensureTenant as ensureTenantFor,
  needsCatchUpSync,
  operatorJobCtx,
  rankTenant,
  seedDemoCorpus,
  setSyncSchedule,
  subscribeSync,
  startCloudJobDrainer,
  startCorpusSync,
  type CloudJobDrainer,
} from "@jobflow/service";
import { DEFAULT_TENANT_ID } from "./tenant-constant";

/**
 * One repository per server process.
 *
 * Local-first default: with nothing configured, the web app uses the SAME durable store as
 * the CLI — PGlite under ~/.jobflow (JOBFLOW_DATA_DIR) — so scans, your profile and your
 * applications survive restarts and `jobflow` and the web app see one database. In-memory
 * is only used when asked for (JOBFLOW_STORE=memory, e.g. demo/screenshots); DATABASE_URL
 * (Docker, hosting) wins over both.
 *
 * The promise lives on globalThis, not module state. Next dev re-evaluates this module on
 * reload; a fresh module-level binding would open PGlite again and abort the WASM database.
 */
const globalRepo = globalThis as typeof globalThis & { __jobflowWebRepo?: Promise<Repository> };

export function getRepo(): Promise<Repository> {
  if (!globalRepo.__jobflowWebRepo) {
    const explicit = !!process.env.DATABASE_URL || !!process.env.JOBFLOW_STORE?.trim();
    const store = explicit ? undefined : storeKind() === "memory" ? ("pglite" as const) : undefined;
    const pending = createRepository(store ? { store } : {})
      .then(async (repo) => {
        // JOBFLOW_DEMO_DATA=1: an offline, fully fictional corpus (screenshots / UI dev)
        if (process.env.JOBFLOW_DEMO_DATA === "1") await seedDemoCorpus(repo, DEFAULT_TENANT_ID);
        else {
          scheduleLocalSync(repo);
          startLocalJobRunner(repo);
        }
        return repo;
      })
      .catch((e: unknown) => {
        if (globalRepo.__jobflowWebRepo === pending) globalRepo.__jobflowWebRepo = undefined;
        const msg = e instanceof Error ? e.message : String(e);
        throw new Error(
          /single-writer|in use by another process|locked by pid/.test(msg)
            ? `Your JobFlow data (${process.env.JOBFLOW_DATA_DIR || defaultDataDir()}) is open in another process — ` +
                "the local database takes one writer at a time. Close the other `jobflow` command or web server and reload. " +
                `(${msg})`
            : msg,
        );
      });
    globalRepo.__jobflowWebRepo = pending;
  }
  return globalRepo.__jobflowWebRepo;
}

/**
 * Keep the feed fresh while the app is open. On the local store the database is
 * single-writer, so a separate worker process can't share it — the web server runs the
 * same discover → poll → rank schedule itself (JOBFLOW_POLL_EVERY_HOURS, default 6; 0 = off).
 * Each run polls every due board inside a time budget (service `syncPollOptions`). The very
 * first sync is capped so the first feed comes fast; while boards have never been polled the
 * schedule catches up every quarter-hour instead of waiting for the next 6-hour run.
 * Multi-user / Postgres deployments use the worker instead.
 */
let scheduled = false;
function scheduleLocalSync(repo: Repository): void {
  if (scheduled || !isLocalMode()) return;
  const hours = Number(process.env.JOBFLOW_POLL_EVERY_HOURS?.trim() || 6);
  if (!(hours > 0)) return;
  scheduled = true;
  const everyMs = hours * 3_600_000;
  const tickMs = 15 * 60_000;
  // tell the sync hub when the schedule looks next, so the header can say "next in 48 min"
  const announce = async () => {
    const catchUp = await needsCatchUpSync(repo).catch(() => false);
    setSyncSchedule({ everyMs, nextCheckAt: Date.now() + tickMs, catchUp });
  };
  const tick = async () => {
    try {
      if (corpusSyncing()) return; // one at a time; the next tick looks again
      const companies = await repo.listCompanies();
      const last = Math.max(0, ...companies.map((c) => (c.lastPolled ? new Date(c.lastPolled as string | Date).getTime() : 0)));
      // never synced → the first visit's background sync handles it; otherwise when due, or
      // sooner while the capped first sync left boards that were never polled
      if (last > 0) {
        const catchUp = await needsCatchUpSync(repo);
        if (Date.now() - last >= everyMs || catchUp) {
          void startCorpusSync(repo, async () => void (await rankTenant(repo, DEFAULT_TENANT_ID)), undefined, {
            trigger: catchUp ? "catch_up" : "scheduled",
            origin: "web",
          });
        }
      }
    } catch {
      /* best effort — the next tick retries */
    } finally {
      await announce().catch(() => {});
    }
  };
  void announce();
  // after every run (a capped first sync leaves boards never polled → catch up soon), so the
  // header's "next in …" is right straight away, not at the next tick
  subscribeSync((s) => {
    if (s.status !== "running") void announce().catch(() => {});
  });
  setInterval(() => void tick(), tickMs).unref?.();
}

/** True when this server is the only process on its store (local-first, single user). */
function isLocalMode(): boolean {
  return process.env.JOBFLOW_AUTH !== "password" && !process.env.DATABASE_URL;
}

/**
 * Run queued CLOUD jobs in-process (Sources → Maintenance: recheck, retire old, Discover,
 * Poll, Re-rank, Enrich comp…). On the local store the web server holds the single-writer
 * database, so the worker can't run beside it — without this those buttons queued work
 * that never ran. One job at a time; idle it costs one claim query every few seconds.
 * Only runtime='cloud' jobs are ever claimed: LOCAL jobs (tier-3, form_fill, local board
 * polls) stay queued for the local agent (invariant #1). Hosted / Postgres deployments
 * leave this to the worker.
 */
let jobRunner: CloudJobDrainer | null = null;
function startLocalJobRunner(repo: Repository): void {
  if (jobRunner || !isLocalMode()) return;
  jobRunner = startCloudJobDrainer(repo, operatorJobCtx, {
    log: (m) => console.log(`[jobflow] job ${m}`),
  });
}

/** Check the job queue now (after enqueueing) instead of at the drainer's next tick. */
export function wakeJobRunner(): void {
  jobRunner?.wake();
}

/** Ensure the tenant's profile + config exist (blank profile; sample only on request). */
export async function ensureTenant(repo: Repository, tenantId: string): Promise<void> {
  await ensureTenantFor(repo, tenantId);
}
