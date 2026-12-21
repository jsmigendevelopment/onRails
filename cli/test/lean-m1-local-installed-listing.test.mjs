// #3998 slice 2: the m1-local-installed-listing example replays through the real installed-listing.mjs CLI.
// Synthetic input only; any variation runs in a temporary root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const DIR = "scripts/lean/examples/m1-local-installed-listing";
const README = readFileSync(join(REPO, DIR, "README.md"), "utf8");
const HOSTS = { "claude-code": ".claude/skills", codex: ".agents/skills" };

/** The README's copyable command, run from the repo root with the real CLI. */
function readmeCommand() {
  const m = /```sh\n(node scripts\/lean\/installed-listing\.mjs [^\n]+)\n```/.exec(README);
  assert.ok(m, "README has a copyable installed-listing command");
  return m[1].split(" ").slice(1);
}
const run = (args) => spawnSync(process.execPath, args, { cwd: REPO, encoding: "utf8", env: safeEnv() });

/** Independent listing bytes per skill: reads each fixture's single-line name and description, no tool code. */
function lines(root, dir) {
  const out = new Map();
  for (const folder of readdirSync(join(root, dir))) {
    const text = readFileSync(join(root, dir, folder, "SKILL.md"), "utf8");
    const name = /^name: (.+)$/m.exec(text)[1];
    const desc = /^description: (.+)$/m.exec(text)[1];
    out.set(name, Buffer.byteLength(`- ${name}: ${desc}\n`));
  }
  return out;
}

/** Independent split for one host: added, removed (a subtraction) and signed edits, plus the actual delta. */
function expected(installedRoot, cleanRoot, dir) {
  const now = lines(installedRoot, dir);
  const before = lines(cleanRoot, dir);
  const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0);
  const added = [...now].filter(([n]) => !before.has(n)).map(([n, b]) => ({ n, b }));
  const removed = [...before].filter(([n]) => !now.has(n)).map(([n, b]) => ({ n, b }));
  const edited = [...now].filter(([n, b]) => before.has(n) && before.get(n) !== b).map(([n, b]) => ({ n, b: b - before.get(n) }));
  return { added, removed, edited, delta: sum(now) - sum(before) };
}

const total = (xs) => xs.reduce((a, x) => a + x.b, 0);

test("AC-12211139015-2: added minus removed plus the signed edit equals the actual byte delta on each host", () => {
  const args = readmeCommand();
  assert.ok(args.includes(`${DIR}/installed`) && args.includes(`${DIR}/clean`), "the README command reads the example roots");
  const out = run(args);
  assert.equal(out.status, 0, out.stderr);
  const report = JSON.parse(out.stdout);
  assert.equal(report.measured, 2);
  assert.equal(report.reconciled, true);
  for (const [target, dir] of Object.entries(HOSTS)) {
    const row = report.rows.find((r) => r.target === target);
    const want = expected(join(REPO, DIR, "installed"), join(REPO, DIR, "clean"), dir);
    // One skill added, one dropped and one description lengthened on this host.
    assert.equal(want.added.length, 1, target);
    assert.equal(want.removed.length, 1, target);
    assert.equal(want.edited.length, 1, target);
    assert.ok(want.edited[0].b > 0, `${target}: the edit lengthens a description`);
    assert.deepEqual(row.added, { count: 1, bytes: total(want.added) }, target);
    assert.deepEqual(row.removed, { count: 1, bytes: total(want.removed) }, target);
    assert.deepEqual(row.changed, { count: 1, bytes: total(want.edited) }, target);
    assert.equal(row.total, want.delta, `${target}: total is the actual byte delta`);
    assert.equal(row.added.bytes - row.removed.bytes + row.changed.bytes, row.total, `${target}: the parts reconcile`);
    assert.equal(row.reconciled, true, target);
    // Charging the removed listing as an addition would not match the actual delta.
    assert.notEqual(row.added.bytes + row.removed.bytes + row.changed.bytes, row.total, `${target}: a removal is a subtraction`);
  }
});

test("AC-12211139015-2: the two hosts carry distinct changes", () => {
  const installed = join(REPO, DIR, "installed");
  const clean = join(REPO, DIR, "clean");
  const [cc, cx] = Object.values(HOSTS).map((dir) => expected(installed, clean, dir));
  for (const kind of ["added", "removed", "edited"]) {
    assert.notDeepEqual(cc[kind].map((x) => x.n), cx[kind].map((x) => x.n), `${kind}: different skills per host`);
    assert.notEqual(total(cc[kind]), total(cx[kind]), `${kind}: different bytes per host`);
  }
  const report = JSON.parse(run(readmeCommand()).stdout);
  const [a, b] = ["claude-code", "codex"].map((t) => report.rows.find((r) => r.target === t));
  assert.notEqual(a.total, b.total, "each host reports its own delta");
});

test("AC-12211139015-2: the README's worked result is exactly what the CLI prints", () => {
  const shown = /\*\*Expected result:\*\*\n\n```json\n([\s\S]+?)\n```/.exec(README);
  assert.ok(shown, "README shows the expected JSON");
  const out = run(readmeCommand());
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), JSON.parse(shown[1]));
});

test("AC-12211139015-2: the counts follow the input, so dropping one more skill on one host subtracts its line", (t) => {
  const root = tmp("onrails-installed-listing-");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(REPO, DIR), root, { recursive: true });
  const before = JSON.parse(run(["scripts/lean/installed-listing.mjs", "--json", "--installed", `${root}/installed`, "--clean", `${root}/clean`]).stdout);
  const dropped = Buffer.byteLength("- alpha: Use when testing alpha.\n");
  rmSync(join(root, "installed/.agents/skills/alpha"), { recursive: true });
  put(root, "installed/.agents/skills/zeta/SKILL.md", "---\nname: zeta\ndescription: Use for zeta.\n---\n");
  const out = run(["scripts/lean/installed-listing.mjs", "--json", "--installed", `${root}/installed`, "--clean", `${root}/clean`]);
  assert.equal(out.status, 0, out.stderr);
  const after = JSON.parse(out.stdout);
  const was = before.rows.find((r) => r.target === "codex");
  const now = after.rows.find((r) => r.target === "codex");
  const zeta = Buffer.byteLength("- zeta: Use for zeta.\n");
  assert.deepEqual(now.removed, { count: 2, bytes: was.removed.bytes + dropped });
  assert.deepEqual(now.added, { count: 2, bytes: was.added.bytes + zeta });
  assert.equal(now.total, was.total - dropped + zeta);
  assert.equal(now.reconciled, true);
  assert.deepEqual(after.rows.find((r) => r.target === "claude-code"), before.rows.find((r) => r.target === "claude-code"), "the other host is unchanged");
});
