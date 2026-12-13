/**
 * Memory benchmark for the whole-corpus passes (ranking, pay estimation) on a synthetic,
 * fictional corpus in a throwaway PGlite store under the OS temp dir — never ~/.jobflow.
 *
 *   node --expose-gc --import tsx scripts/bench/corpus-memory.ts [postings=3000] [dims=768] [beforeRev=4188705]
 *
 * Every scenario runs in its own child process against the same seeded store. The headline
 * number is the SMALLEST V8 heap (`--max-old-space-size`, bisected) the pass completes in —
 * what it actually needs live, which is what an OOM or a heap cap acts on. Also reported: the
 * heap retained after it returns, and peak RSS (includes PGlite's WASM heap, so it's noisy).
 *
 * "before" scenarios run the OLD code: `rebuildMatches` as of `beforeRev` (extracted with
 * `git show`), and the old sync pay phase, which handed `listActivePostings()` to the
 * calibration + estimate passes.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { localEmbed, type Profile } from "../../packages/core/src/index.js";
import { openPglite } from "../../packages/db/src/pglite.js";
import { PgRepository } from "../../packages/db/src/postgres.js";
import { rebuildMatches } from "../../packages/pipeline/src/match.js";
import { calibrateSalaryConfidence, estimatePostingSalaries } from "../../packages/pipeline/src/salary.js";
import { activePostingSummaries } from "../../packages/pipeline/src/corpus.js";
import { sampleProfile } from "../../packages/pipeline/src/sample.js";
import { seedSyntheticCorpus } from "../../packages/pipeline/test/synthetic-corpus.js";

const SCENARIOS = ["baseline", "hold-all-full", "hold-all-summaries", "rank-before", "rank-after", "pay-before", "pay-after"] as const;
type Scenario = (typeof SCENARIOS)[number];
const TENANT = "00000000-0000-4000-8000-00000000be0c";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const gc = (globalThis as { gc?: () => void }).gc ?? (() => {});
const MB = (b: number) => Math.round((b / 1024 / 1024) * 10) / 10;
const embedderOf = (dims: number) => Object.assign(async (t: string) => localEmbed(t, dims), { id: `bench-${dims}` });

type Rebuild = (repo: PgRepository, profile: Profile, opts: { embedder: ReturnType<typeof embedderOf> }) => Promise<unknown>;

async function child(scenario: Scenario, dir: string, oldMatch: string, dims: number): Promise<void> {
  const repo = new PgRepository(await openPglite(dir, { migrate: false }));
  const profile = sampleProfile(TENANT);
  await repo.countActivePostings();
  gc();
  const heapBefore = process.memoryUsage().heapUsed;
  let held: unknown = null;
  switch (scenario) {
    case "baseline":
      break;
    case "hold-all-full":
      held = await repo.listActivePostings();
      break;
    case "hold-all-summaries":
      held = await activePostingSummaries(repo);
      break;
    case "rank-before": {
      const old = (await import(pathToFileURL(oldMatch).href)) as { rebuildMatches: Rebuild };
      held = await old.rebuildMatches(repo, profile, { embedder: embedderOf(dims) });
      break;
    }
    case "rank-after":
      held = await rebuildMatches(repo, profile, { embedder: embedderOf(dims) });
      break;
    case "pay-before": {
      // the old sync "process" phase: one full load handed to calibration + estimates
      const active = await repo.listActivePostings();
      await calibrateSalaryConfidence(repo, { postings: active });
      held = await estimatePostingSalaries(repo, { postings: active });
      break;
    }
    case "pay-after": {
      const active = await activePostingSummaries(repo);
      await calibrateSalaryConfidence(repo, { postings: active });
      held = await estimatePostingSalaries(repo, { postings: active });
      break;
    }
  }
  gc();
  const retained = process.memoryUsage().heapUsed - heapBefore;
  void held;
  await repo.close();
  process.stdout.write(JSON.stringify({ retainedMb: MB(retained), maxRssMb: MB(process.resourceUsage().maxRSS * 1024) }) + "\n");
}

function runChild(self: string, args: string[], heapMb: number | null) {
  const flags = ["--expose-gc", ...(heapMb ? [`--max-old-space-size=${heapMb}`] : []), "--import", "tsx"];
  const r = spawnSync(process.execPath, [...flags, self, "--child", ...args], { encoding: "utf8", cwd: ROOT });
  const line = r.stdout?.trim().split("\n").pop() ?? "";
  try {
    return r.status === 0 ? (JSON.parse(line) as { retainedMb: number; maxRssMb: number }) : null;
  } catch {
    return null;
  }
}

/** the smallest --max-old-space-size (MB, to `step`) the scenario completes in */
function minHeap(self: string, args: string[], lo = 8, hi = 512, step = 2): number | null {
  if (!runChild(self, args, hi)) return null;
  while (hi - lo > step) {
    const mid = Math.floor((lo + hi) / 2);
    if (runChild(self, args, mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** `rebuildMatches` as of `rev`, its imports pointed back into this checkout */
function extractOldMatch(rev: string, dir: string): string {
  const src = execFileSync("git", ["show", `${rev}:packages/pipeline/src/match.ts`], { cwd: ROOT, encoding: "utf8" });
  const url = (p: string) => pathToFileURL(join(ROOT, p)).href;
  const patched = src
    .replace(/from "@jobflow\/core"/g, `from "${url("packages/core/src/index.ts")}"`)
    .replace(/from "\.\/embedder\.js"/g, `from "${url("packages/pipeline/src/embedder.ts")}"`)
    .replace(/from "\.\/fx\.js"/g, `from "${url("packages/pipeline/src/fx.ts")}"`);
  const file = join(dir, "old-match.ts");
  writeFileSync(file, patched);
  return file;
}

async function parent(): Promise<void> {
  const n = Number(process.argv[2] ?? 3000);
  const dims = Number(process.argv[3] ?? 768);
  const rev = process.argv[4] ?? "4188705";
  const dir = mkdtempSync(join(tmpdir(), "jobflow-bench-"));
  try {
    const store = join(dir, "store");
    const repo = new PgRepository(await openPglite(store));
    const t0 = Date.now();
    const seeded = await seedSyntheticCorpus(repo, n, embedderOf(dims));
    await repo.createTenant({ id: TENANT, name: "bench" });
    await repo.close();
    console.log(`seeded ${seeded} fictional postings (${dims}-d vectors) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    const oldMatch = extractOldMatch(rev, dir);
    const self = fileURLToPath(import.meta.url);
    const rows = [];
    for (const scenario of SCENARIOS) {
      const args = [scenario, store, oldMatch, String(dims)];
      const once = runChild(self, args, null);
      rows.push({ scenario, minHeapMb: minHeap(self, args), retainedMb: once?.retainedMb ?? null, maxRssMb: once?.maxRssMb ?? null });
      console.log(JSON.stringify(rows[rows.length - 1]));
    }
    const base = rows.find((r) => r.scenario === "baseline")?.minHeapMb ?? 0;
    console.table(rows.map((r) => ({ ...r, overBaselineMb: r.minHeapMb == null ? null : r.minHeapMb - base })));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[2] === "--child") await child(process.argv[3] as Scenario, process.argv[4]!, process.argv[5]!, Number(process.argv[6]));
else await parent();
