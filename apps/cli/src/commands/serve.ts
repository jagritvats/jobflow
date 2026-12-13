import { spawn } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Command } from "commander";
import { acquireDataDirLock, ensurePrivateDir, findWorkspaceRoot } from "@jobflow/db";
import type { Ctx } from "../context.js";
import { CliError, EXIT, usage } from "../errors.js";

/** default V8 heap caps (MB) for the web server: `next dev` compiles in-process and needs more */
export const DEFAULT_HEAP_MB = { start: 2048, dev: 4096 } as const;

/**
 * The web server's V8 heap cap in MB, or null for none: `--max-heap`, else
 * `JOBFLOW_MAX_HEAP_MB`, else the mode's default — unless NODE_OPTIONS already sets one
 * (yours wins). 0 turns the cap off. A cap makes a runaway pass fail fast instead of
 * swapping the machine (a local app once grew to ~12 GB).
 */
export function heapCapMb(flag: string | undefined, env: NodeJS.ProcessEnv, mode: "dev" | "start"): number | null {
  const raw = flag ?? env.JOBFLOW_MAX_HEAP_MB?.trim();
  if (raw === undefined || raw === "") {
    if (/--max-old-space-size/.test(env.NODE_OPTIONS ?? "")) return null;
    return DEFAULT_HEAP_MB[mode];
  }
  const mb = Number(raw);
  if (!Number.isInteger(mb) || mb < 0) throw usage(`the heap cap must be a whole number of MB, 0 for none (got "${raw}")`);
  return mb === 0 ? null : mb;
}

/** NODE_OPTIONS with the heap cap appended (an explicit cap replaces one already there) */
export function withHeapCap(nodeOptions: string | undefined, capMb: number | null): string | undefined {
  if (capMb == null) return nodeOptions;
  const rest = (nodeOptions ?? "").replace(/--max-old-space-size(=|\s+)\S+/g, "").trim();
  return `${rest} --max-old-space-size=${capMb}`.trim();
}

/**
 * `jobflow serve` — the web UI on the SAME local data as the CLI. PGlite is single-writer,
 * so while the server runs it holds the data dir and other `jobflow` commands say so (they
 * read `<dataDir>/server.json` to point you at the running UI) instead of corrupting it.
 * Runs the PRODUCTION server (`next start`), building the app once first if needed: `next
 * dev` keeps a compiler and every compiled route in memory, several times the footprint.
 */
export function register(program: Command, ctx: Ctx): void {
  program
    .command("serve")
    .description("open the web UI on your local data (the CLI can't write while it runs)")
    .option("-p, --port <port>", "port", "3000")
    .option("--dev", "run the dev server (hot reload, much more memory) instead of a production build")
    .option("--rebuild", "rebuild the web app before starting (after pulling new code)")
    .option("--max-heap <mb>", "heap cap for the web server in MB, 0 for none (default 2048, 4096 with --dev; env JOBFLOW_MAX_HEAP_MB)")
    .action(async (o: { port: string; dev?: boolean; rebuild?: boolean; maxHeap?: string }) => {
      const port = Number(o.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw usage(`--port must be a port number (got "${o.port}")`);
      const mode = o.dev ? "dev" : "start";
      const heapMb = heapCapMb(o.maxHeap, process.env, mode);
      const root = findWorkspaceRoot(ctx.cwd) ?? findWorkspaceRoot(new URL("../../../../", import.meta.url).pathname);
      if (!root || !existsSync(join(root, "apps", "web", "package.json"))) {
        throw new CliError("`jobflow serve` runs the web app from the JobFlow repo checkout, which wasn't found.", EXIT.error, "Run it from your clone of the repo (pnpm jobflow serve).");
      }
      const dataDir = ctx.dataDir;
      ensurePrivateDir(dataDir);
      // fail fast (and friendly) if another process holds the data dir
      try {
        acquireDataDirLock(dataDir).release();
      } catch (e) {
        const s = ctx.serverInfo();
        throw new CliError(s ? `jobflow serve is already running at ${s.url} (pid ${s.pid}).` : (e as Error).message, EXIT.error);
      }
      const posix = process.platform !== "win32";
      const built = existsSync(join(root, "apps", "web", ".next", "BUILD_ID"));
      if (mode === "start" && (!built || o.rebuild)) {
        ctx.out.note(`${built ? "Rebuilding" : "Building"} the web app (next build) — a few minutes, once; later runs start straight away.`);
        // the build never opens your data: an in-memory store if any page runs at build time
        const build = spawn("pnpm", ["--silent", "--filter", "@jobflow/web", "exec", "next", "build"], {
          cwd: root,
          env: { ...process.env, JOBFLOW_STORE: "memory" },
          stdio: "inherit",
          shell: !posix,
        });
        const ok = await new Promise<boolean>((resolve) => {
          build.once("error", () => resolve(false));
          build.once("exit", (c) => resolve(c === 0));
        });
        if (!ok) throw new CliError("The web app build failed.", EXIT.error, "See the output above, or run `jobflow serve --dev` for the dev server.");
      }
      const url = `http://localhost:${port}`;
      const info = join(dataDir, "server.json");
      const env = {
        ...process.env,
        JOBFLOW_STORE: "pglite",
        JOBFLOW_DATA_DIR: dataDir,
        PORT: String(port),
        NODE_OPTIONS: withHeapCap(process.env.NODE_OPTIONS, heapMb),
      };
      ctx.out.note(`${ctx.out.bold("JobFlow web")} · ${url} · data: ${dataDir} · next ${mode} · heap cap ${heapMb ? `${heapMb} MB` : "none"}`);
      ctx.out.note(ctx.out.dim("While this runs, other jobflow commands can't write your data (single-writer). Ctrl-C to stop."));
      // its own process group, so a stop reaches the whole tree (pnpm → next → next-server),
      // not just pnpm — a surviving next-server would keep the data dir locked
      const child = spawn("pnpm", ["--silent", "--filter", "@jobflow/web", "exec", "next", mode, "-p", String(port)], {
        cwd: root,
        env,
        stdio: "inherit",
        shell: !posix,
        detached: posix,
      });
      writeFileSync(info, JSON.stringify({ pid: child.pid ?? process.pid, url, port, startedAt: new Date().toISOString() }), { mode: 0o600 });
      const cleanup = () => rmSync(info, { force: true });
      let exited = false;
      const signalTree = (sig: NodeJS.Signals) => {
        if (exited || !child.pid) return;
        try {
          if (posix) process.kill(-child.pid, sig);
          else child.kill(sig);
        } catch {
          /* already gone */
        }
      };
      const stop = (sig: NodeJS.Signals) => () => {
        signalTree(sig);
        // escalate if the tree doesn't go quietly
        setTimeout(() => signalTree("SIGTERM"), 5000).unref();
        setTimeout(() => signalTree("SIGKILL"), 10000).unref();
      };
      const onInt = stop("SIGINT");
      const onTerm = stop("SIGTERM");
      const onExit = () => signalTree("SIGTERM");
      process.on("SIGINT", onInt);
      process.on("SIGTERM", onTerm);
      process.on("exit", onExit);
      const code = await new Promise<number>((resolve) => {
        child.once("error", (e) => {
          ctx.out.warn(`couldn't start the web app: ${e.message}`);
          resolve(1);
        });
        child.once("exit", (c, sig) => resolve(c ?? (sig ? 130 : 0)));
      });
      // pnpm may exit before its children: make sure nothing of the group outlives us
      signalTree("SIGTERM");
      exited = true;
      process.off("SIGINT", onInt);
      process.off("SIGTERM", onTerm);
      process.off("exit", onExit);
      cleanup();
      if (code !== 0 && code !== 130) ctx.exitCode = EXIT.error;
    });
}
