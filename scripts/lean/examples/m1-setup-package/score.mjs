// #3337 slice 4: score two choice sheets for the m1-setup-package example with the existing trigger-pairs.mjs CLI.
// The sheets hold only what each host chose (id, host, chosen); the answer key lives apart in key.json. This joins the
// key's `expected` onto every sheet row by case id, writes the joined rows to a temp folder and runs the real
// scripts/lean/trigger-pairs.mjs on them. A blank `chosen` stays blank: it is never filled in from the key.
// Usage: node scripts/lean/examples/m1-setup-package/score.mjs [--json] <before-sheet.json> <after-sheet.json>
// Plain Node 22, no dependencies, no network, no model calls.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const PAIRS = fileURLToPath(new URL("../../trigger-pairs.mjs", import.meta.url));
const USAGE = "usage: node scripts/lean/examples/m1-setup-package/score.mjs [--json] <before-sheet.json> <after-sheet.json>";

const readJson = (path) => {
  try { return JSON.parse(readFileSync(resolve(path), "utf8")); } catch { throw new Error(`cannot read a sheet as JSON`); }
};

/** Sheet rows with the key's expected skill added by case id. Only `id`, `host` and `chosen` are copied. */
export function joinKey(sheet, key) {
  const expected = new Map(key.cases.map((c) => [c.id, c.expected]));
  if (!Array.isArray(sheet?.cases)) throw new Error("a sheet must be { cases: [...] }");
  return sheet.cases.map((r) => ({ id: r?.id, host: r?.host, expected: expected.get(r?.id), chosen: r?.chosen }));
}

function main(argv) {
  const flags = argv.filter((a) => a.startsWith("--"));
  const paths = argv.filter((a) => !a.startsWith("--"));
  if (paths.length !== 2 || flags.some((f) => f !== "--json")) throw new Error(USAGE);
  const key = readJson(join(HERE, "key.json"));
  const dir = mkdtempSync(join(tmpdir(), "onrails-setup-package-"));
  try {
    const files = paths.map((p, i) => {
      const file = join(dir, `${i ? "after" : "before"}.json`);
      writeFileSync(file, JSON.stringify(joinKey(readJson(p), key)));
      return file;
    });
    const res = spawnSync(process.execPath, [PAIRS, ...flags, ...files], { encoding: "utf8" });
    process.stdout.write(res.stdout);
    process.stderr.write(res.stderr);
    process.exitCode = res.status ?? 2;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
