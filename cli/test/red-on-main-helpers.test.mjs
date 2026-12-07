// #1656: a new AC test that imports a helper the head modified runs against the head's copy of that helper, which may hold
// the fix. Its green rows say so. Same throw-away repos as red-on-main.test.mjs: main has one commit, the head's branch has
// another, and the script runs from that repo with its own TMPDIR.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./child.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tmp } from "./helpers.mjs";
import { plan } from "../../.agents/skills/pr-review/scripts/red-on-main-plan.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/pr-review/scripts/red-on-main.mjs", import.meta.url));
const NODE_TEST = `import { test } from "node:test";\nimport assert from "node:assert/strict";\n`;
const sh = (dir, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8", env: safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }) });

function put(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

/** A repo with `main` files on main and `head` files on a branch from it; the repo is left on main. */
function fixture({ main, head }) {
  const dir = tmp("onrails-red-");
  sh(dir, "init", "-q", "-b", "main");
  put(dir, { "package.json": "{\"type\":\"module\"}\n", ...main });
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", "main");
  sh(dir, "switch", "-q", "-c", "feat/9-x");
  put(dir, head);
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", "head");
  const sha = sh(dir, "rev-parse", "HEAD").trim();
  sh(dir, "switch", "-q", "main");
  return { dir, sha };
}

function run(f) {
  const scratch = tmp("onrails-scratch-");
  const env = safeEnv({ TMPDIR: scratch, TMP: scratch, TEMP: scratch });
  return spawnSync(process.execPath, [SCRIPT, "--head", f.sha, "--base", "main"], { cwd: f.dir, encoding: "utf8", env });
}

const row = (r, id) => r.stdout.split("\n").find((line) => line.startsWith(`| ${id} |`)) ?? `no row for ${id}:\n${r.stdout}${r.stderr}`;
const notes = (r) => r.stdout.split("\n").filter((line) => line.startsWith("- "));

// Main's count() in the test folder's helper is wrong; the head fixes it there.
const MAIN = {
  "test/scan.mjs": "export const count = (xs) => xs.length - 1;\n",
  "test/old.test.mjs": `${NODE_TEST}test("AC-1-1: old", () => assert.ok(true));\n`,
};
const FIXED = "export const count = (xs) => xs.length;\n";
const COUNTS = (from) => `${NODE_TEST}import { count } from "${from}";\n`;

test("AC-1656-1: WHEN a new AC test imports a helper the head modified, and passes on main only with the head's helper THEN its row names the helper in a caveat and a note says the head's copy ran", () => {
  const f = fixture({
    main: MAIN,
    head: {
      "test/scan.mjs": FIXED,
      "test/via.mjs": `export { count } from "./scan.mjs";\n`,
      "test/direct.test.mjs": `${COUNTS("./scan.mjs")}test("AC-9-1: direct", () => assert.equal(count([1]), 1));\n`,
      "test/through.test.mjs": `${COUNTS("./via.mjs")}test("AC-9-2: through an added file", () => assert.equal(count([1]), 1));\n`,
    },
  });
  const r = run(f);
  for (const [id, path] of [["AC-9-1", "test/direct.test.mjs"], ["AC-9-2", "test/through.test.mjs"]]) {
    assert.equal(row(r, id), `| ${id} | green on base (it imports test/scan.mjs, which ran as the head changed it, so green may be carried by its changes) | ${path} |`);
    assert.ok(notes(r).includes(`- ${path}: imports test/scan.mjs, a helper the head changed; the head's copy of it ran against main, so a "green on base" row from it may be carried by the helper's changes.`), r.stdout);
  }
});

test("AC-1656-1: WHEN a new test in a file main has imports a modified helper THEN both caveats show, the copy's first", () => {
  const f = fixture({
    main: { ...MAIN, "test/old.test.mjs": `${COUNTS("./scan.mjs")}test("AC-1-1: old", () => assert.ok(true));\n` },
    head: { "test/scan.mjs": FIXED, "test/old.test.mjs": `${COUNTS("./scan.mjs")}test("AC-1-1: old", () => assert.ok(true));\ntest("AC-9-3: new", () => assert.equal(count([1]), 1));\n` },
  });
  assert.equal(row(run(f), "AC-9-3"), "| AC-9-3 | green on base (the head's copy of a file main has: its own changes may carry the fix; it imports test/scan.mjs, which ran as the head changed it, so green may be carried by its changes) | test/old.test.mjs |");
});

test("AC-1656-1: WHEN copied files import each other in a cycle THEN the walk ends and finds the modified helper once", () => {
  const head = {
    "test/a.mjs": `import "./b.mjs";\nimport "./scan.mjs";\n`,
    "test/b.mjs": `import "./a.mjs";\nimport "./scan.mjs";\n`,
    "test/scan.mjs": FIXED,
    "test/c.test.mjs": `${NODE_TEST}import "./a.mjs";\ntest("AC-9-4: cycle", () => {});\n`,
  };
  const status = { "test/scan.mjs": "M" };
  const files = Object.keys(head).map((path) => ({ path, status: status[path] ?? "A" }));
  const out = plan(files, (side, path) => (side === "head" ? head[path] : ""));
  assert.match(out.targets[0].caveat, /it imports test\/scan\.mjs, which ran as the head changed it/);
  assert.equal(out.notes.filter((n) => n.includes("a helper the head changed")).length, 1);
});

test("AC-1656-2: WHEN a new AC test imports only an added helper THEN its rows are as today", () => {
  const f = fixture({
    main: MAIN,
    head: {
      "test/fresh.mjs": FIXED,
      "test/fresh.test.mjs": `${COUNTS("./fresh.mjs")}test("AC-9-5: fresh", () => assert.equal(count([1]), 1));\n`,
    },
  });
  const r = run(f);
  assert.equal(row(r, "AC-9-5"), "| AC-9-5 | green on base | test/fresh.test.mjs |");
  assert.deepEqual(notes(r), ["- test/fresh.test.mjs: a new file, so main has no version of it; the head's copy ran against main."]);
});

test("AC-1656-3: WHEN a new AC test imports no changed helper THEN its rows and notes are as today, beside a modified helper it does not import", () => {
  const f = fixture({
    main: MAIN,
    head: {
      "test/scan.mjs": FIXED,
      "test/plain.test.mjs": `${NODE_TEST}test("AC-9-6: plain", () => assert.ok(true));\n`,
      "test/old.test.mjs": `${NODE_TEST}test("AC-1-1: old", () => assert.ok(true));\ntest("AC-9-7: no import", () => {});\n`,
    },
  });
  const r = run(f);
  assert.equal(row(r, "AC-9-7"), "| AC-9-7 | green on base (the head's copy of a file main has: its own changes may carry the fix) | test/old.test.mjs |");
  assert.ok(!r.stdout.includes("a helper the head changed"), r.stdout);
  assert.equal(row(r, "AC-9-6"), "| AC-9-6 | green on base | test/plain.test.mjs |");
  assert.deepEqual(notes(r).sort(), [
    "- test/plain.test.mjs: a new file, so main has no version of it; the head's copy ran against main.",
    `- test/old.test.mjs: main has this file, but the new test is only in the head's copy, so that ran against main. A "green on base" row from it may be carried by the file's own changes.`,
  ].sort());
});
