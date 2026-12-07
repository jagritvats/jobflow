import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { Command } from "commander";
import type { KnowledgeDoc } from "@jobflow/core";
import { deleteKnowledgeDoc, importKnowledgeDocs, listKnowledgeDocs, previewKnowledge, updateKnowledgeDoc } from "@jobflow/service";
import type { Ctx } from "../context.js";
import { CliError, EXIT, notFound, usage } from "../errors.js";
import { resolvePosting } from "../refs.js";
import { csv } from "./shared.js";

/**
 * The knowledge base: your long-form notes (the full experience story, projects, research,
 * an answer bank) and your wording rules. Every draft gets the parts relevant to its job,
 * and tailoring may bring that work into the résumé, always as your own material (invariant #3).
 * Parsing (front matter, titles) and the import-updates-in-place rule live in the service
 * (`importKnowledgeDocs`, core `parseKnowledgeMarkdown`), so the CLI and the web import alike;
 * the CLI only reads the files off disk.
 */
export function register(program: Command, ctx: Ctx): void {
  const kb = program.command("kb").description("your knowledge base: long-form notes + wording rules every draft can draw on");

  kb.command("list", { isDefault: true })
    .alias("ls")
    .description("list documents")
    .action(async () => {
      const docs = await list(ctx);
      ctx.out.emit(
        docs.map((d) => ({ ...d, body: undefined, chars: d.body.length })),
        () => {
          if (!docs.length) {
            ctx.out.line("Your knowledge base is empty.");
            ctx.out.hint("Import notes: jobflow kb import ./notes   (a folder of .md files, or files)");
            return;
          }
          docs.forEach((d, i) => {
            const flags = [d.kind === "rules" ? "rules" : null, d.enabled ? null : "off", `${d.body.length.toLocaleString()} chars`, d.id.slice(0, 8)].filter(Boolean);
            ctx.out.line(`${ctx.out.dim(`${String(i + 1).padStart(2)}.`)} ${d.enabled ? ctx.out.bold(d.title) : ctx.out.dim(d.title)} ${ctx.out.dim(`· ${flags.join(" · ")}`)}`);
          });
          const on = docs.filter((d) => d.enabled);
          ctx.out.line();
          ctx.out.line(ctx.out.dim(`${on.length} of ${docs.length} used in drafts (${on.filter((d) => d.kind === "rules").length} rules). See what a job gets: jobflow kb preview <job>`));
        },
      );
    });

  kb.command("show")
    .description("print one document")
    .argument("<ref>", "its number in `kb list`, or id / id prefix")
    .action(async (ref: string) => {
      const d = pick(await list(ctx), ref);
      ctx.out.emit(d, () => {
        ctx.out.line(ctx.out.bold(d.title) + ctx.out.dim(`  ${[d.kind, d.enabled ? "on" : "off", d.tags.join(", ")].filter(Boolean).join(" · ")}`));
        ctx.out.line();
        ctx.out.line(d.body);
      });
    });

  kb.command("import")
    .alias("add")
    .description("import Markdown files (or folders of them); a re-import of the same file name updates it in place")
    .argument("<paths...>", ".md / .txt files or folders")
    .option("--rules", "treat these as wording rules (always followed, never quoted)")
    .option("--off", "import without using them in drafts yet")
    .option("--tags <list>", "tags to add, comma-separated")
    .action(async (paths: string[], o: { rules?: boolean; off?: boolean; tags?: string }) => {
      const files = paths.flatMap((p) => expand(ctx, p)).map((f) => ({ name: basename(f), text: readFileSync(f, "utf8") }));
      if (!files.length) throw usage("No .md or .txt files found there.");
      const tags = csv(o.tags);
      const out = await importKnowledgeDocs(await ctx.repo(), ctx.tenantId, files, {
        ...(o.rules ? { rules: true } : {}),
        ...(o.off ? { off: true } : {}),
        ...(tags.length ? { tags } : {}),
      });
      ctx.out.emit({ ok: true, imported: out }, () => {
        for (const r of out) ctx.out.line(`  ${r.action === "added" ? ctx.out.green("+") : ctx.out.yellow("~")} ${r.title}`);
        ctx.out.ok(`${out.filter((r) => r.action === "added").length} added, ${out.filter((r) => r.action === "updated").length} updated`);
        ctx.out.hint("Drafts made before this read as stale; regenerate with `jobflow tailor <job> --force`.");
      });
    });

  for (const [name, enabled] of [["on", true], ["off", false]] as const) {
    kb.command(name)
      .description(enabled ? "use a document in drafts" : "keep a document but stop using it in drafts")
      .argument("<ref>")
      .action(async (ref: string) => {
        const d = pick(await list(ctx), ref);
        await updateKnowledgeDoc(await ctx.repo(), ctx.tenantId, d.id, { enabled });
        ctx.out.emit({ ok: true, id: d.id, enabled }, () => ctx.out.ok(`"${d.title}" ${enabled ? "is used in drafts" : "is kept but not used"}`));
      });
  }

  kb.command("rules")
    .description("mark a document as wording rules (or --notes to undo)")
    .argument("<ref>")
    .option("--notes", "make it ordinary notes again")
    .action(async (ref: string, o: { notes?: boolean }) => {
      const d = pick(await list(ctx), ref);
      const kind = o.notes ? "notes" : "rules";
      await updateKnowledgeDoc(await ctx.repo(), ctx.tenantId, d.id, { kind });
      ctx.out.emit({ ok: true, id: d.id, kind }, () => ctx.out.ok(`"${d.title}" is now ${kind}`));
    });

  kb.command("rm")
    .alias("remove")
    .description("delete a document")
    .argument("<ref>")
    .action(async (ref: string) => {
      const d = pick(await list(ctx), ref);
      await deleteKnowledgeDoc(await ctx.repo(), ctx.tenantId, d.id);
      ctx.out.emit({ ok: true, removed: d.id }, () => ctx.out.ok(`Removed "${d.title}"`));
    });

  kb.command("preview")
    .description("show what a draft for this job gets from your knowledge base")
    .argument("<job>", "a job ref (#N from the last listing, or an id)")
    .action(async (ref: string) => {
      const { posting: p } = await resolvePosting(ctx, ref);
      const sel = await previewKnowledge(await ctx.repo(), ctx.tenantId, p.id);
      ctx.out.emit(sel, () => {
        ctx.out.line(`${ctx.out.bold(sel.posting.title)} ${ctx.out.dim(`@ ${sel.posting.companyName}`)}`);
        ctx.out.line(`rules: ${sel.rules.map((d) => d.title).join(", ") || ctx.out.dim("none")}`);
        if (sel.skippedRules.length) ctx.out.warn(`left out (rules over 6,000 chars in all): ${sel.skippedRules.join(", ")} — shorten or merge them`);
        const chars = sel.chunks.reduce((n, c) => n + c.text.length, 0);
        ctx.out.line(`notes: ${sel.chunks.length} chunk(s), ${chars.toLocaleString()} chars`);
        for (const c of sel.chunks) ctx.out.line(`  · ${c.title}${c.heading ? ` › ${c.heading}` : ""} ${ctx.out.dim(`— ${c.text.replace(/\s+/g, " ").slice(0, 90)}…`)}`);
        if (!sel.rules.length && !sel.chunks.length) ctx.out.hint("Nothing from your knowledge base reaches this job's drafts. Import notes: jobflow kb import ./notes");
      });
    });
}

async function list(ctx: Ctx): Promise<KnowledgeDoc[]> {
  return listKnowledgeDocs(await ctx.repo(), ctx.tenantId);
}

function expand(ctx: Ctx, p: string): string[] {
  const abs = resolve(ctx.cwd, p);
  let st;
  try {
    st = statSync(abs);
  } catch {
    throw notFound(`No such file or folder: ${p}`);
  }
  if (st.isDirectory()) {
    return readdirSync(abs)
      .filter((f) => /\.(md|markdown|txt)$/i.test(f) && !f.startsWith("."))
      .sort()
      .map((f) => join(abs, f));
  }
  return [abs];
}

function pick(items: KnowledgeDoc[], ref: string): KnowledgeDoc {
  const r = ref.trim().replace(/^#/, "");
  if (/^\d{1,3}$/.test(r)) {
    const d = items[Number(r) - 1];
    if (!d) throw notFound(`There's no document #${r} (you have ${items.length}).`);
    return d;
  }
  const hits = items.filter((d) => d.id.startsWith(r.toLowerCase()));
  if (hits.length === 1) return hits[0]!;
  if (!hits.length) throw notFound(`No document matches "${ref}".`);
  throw new CliError(`"${ref}" matches ${hits.length} documents — use more characters.`, EXIT.usage);
}
