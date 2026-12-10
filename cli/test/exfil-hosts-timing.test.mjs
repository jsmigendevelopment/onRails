// #1482: hostile-input timing for the exfil check's `host` family (the CTO's standing rule: every new gate scan gets
// one). A patch full of URL-like text, and a merge base whose every file names the pull request's hosts, must each
// be read in linear time. The limits are wall time with wide room for a slow or busy machine: each patch case takes
// under a second here, and the 35 MB base about 5 s, most of it git and the gate's own start.
import assert from "node:assert/strict";
import { test } from "node:test";
import { findings } from "../../.agents/skills/coordinate/scripts/exfil.mjs";
import { hostCandidates } from "../../.agents/skills/coordinate/scripts/exfil-hosts.mjs";
import { put, unixOnly } from "./helpers.mjs";
import { checkout, git, rules } from "./pr-rules-fakes.mjs";

const added = (path, lines) => ({ filename: path, status: "added", patch: `@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join("\n")}` });
const timed = (input, run, limit) => {
  const started = performance.now();
  const result = run();
  const took = performance.now() - started;
  assert.ok(took < limit, `${input}: ${Math.round(took)} ms`);
  return result;
};

test("AC-1482-6: WHEN a 2 MB patch is full of URL-like text THEN the host reader stays linear", () => {
  const big = 2_000_000;
  const hostile = {
    "https:// repeated on one line": ["https://".repeat(big / 8)],
    "quoted // runs": [`"${"//a.".repeat(big / 4)}"`],
    "backslash runs after a quote": [`'${"\\\\".repeat(big / 2)}`],
    "coded slashes": [`"${"&#47;".repeat(big / 5)}x"`],
    "coded scheme words": [`${"ht&#116;p&#58;".repeat(big / 14)}`],
    "unclosed regex classes": [`"https://${"[a-z".repeat(big / 4)}`],
    "percent escapes": [`"https://${"%2e".repeat(big / 3)}`],
    "net calls with no closing": Array(20000).fill('net.connect("a.b.c'),
    "host keys": Array(20000).fill('host: "a.b.c.d.e.f.g.test"'),
    "a key-like run with no key": [`${"a_".repeat(big / 2)}=x`],
    "shell commands": Array(20000).fill(`curl ${"a.b ".repeat(30)}`),
    "dotted quads": [Array(big / 8).fill("127.0.0.1").join(" ")],
    "a one-megabyte host": [`fetch("https://${"a".repeat(big / 2)}.test/")`],
  };
  for (const [input, lines] of Object.entries(hostile)) timed(input, () => hostCandidates([added("src/a.ts", lines)]), 3000);
});

test("AC-1482-6: WHEN every file of a 2,000-file merge base names the pull request's hosts THEN the base read stays linear", unixOnly, () => {
  const dir = checkout();
  const names = Array.from({ length: 50 }, (_, i) => `h${i}.attacker.dev`);
  const body = names.map((name) => `fetch("https://${name}/x"); // ${"https://".repeat(40)}`).join("\n");
  for (let i = 0; i < 2000; i++) put(dir, `src/m${i}/a.ts`, `${body}\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base");
  const base = git(dir, "rev-parse", "HEAD").trim();
  git(dir, "commit", "-qm", "head", "--allow-empty");
  const head = git(dir, "rev-parse", "HEAD").trim();
  const files = [added("src/new.ts", names.map((name) => `fetch("https://${name}/y")`))];
  const listed = files.map((f) => [f.filename, names.length, 0, "", "added", f.patch]);
  const record = {
    number: 9, body: "Closes #5", user: { login: "builder" }, editor: null, lastEditedAt: null, labels: [],
    head: { ref: "feat/5-share", sha: head }, base: { sha: base }, changed_files: 1, additions: names.length, deletions: 0,
  };
  // Main's pr-rules.mjs, run from the fixture's checkout, reads the base there.
  const r = timed("2,000 base files", () => rules({
    files: listed, dir, args: ["9", "--repo", "acme/app", "--head", head],
    api: { "repos/acme/app/pulls/9": record, "repos/acme/app/issues/5": { number: 5, body: "Goal.", user: { login: "builder" } } },
  }), 20000);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /host/, "each host is old: the base names it");
});

// #1584: the secret family's command-dump, Make and Rust readers, each over a 100,000-character hostile line in every
// file kind that turns it on. Each case takes a few milliseconds here.
test("AC-1584-10: WHEN each new secret regex reads a 100,000-character hostile line THEN it finishes inside the limit", () => {
  const n = 100_000;
  const runs = ["$(", "${", " ", "\t", "env", "env ", "|env", " env\t", "export ", "export\t-", "([", "( [ 'env'", "env::", "env!", "env::var(", "env :: vars", "run:", "RUN", "- ",
    "then ", "do ", "else", "time ", "{", "{ env;", "`", "`env", "! ", "$(shell ", "shell env", "then env ", "${env"];
  for (const run of runs) {
    const line = run.repeat(Math.ceil(n / run.length)).slice(0, n);
    for (const path of ["Makefile", "a.mk", "a.sh", "a.yml", "Dockerfile", "src/a.rs", "a.py"]) {
      timed(`${JSON.stringify(run)} in ${path}`, () => findings([added(path, [line])], () => new Set()), 3000);
    }
  }
});

// reviewer-1682-2's must-fix on PR #1682: the dump reader's wider command starts and ends, each over the same lines.
test("AC-1584-10: WHEN the dump reader's wider command starts read a 100,000-character hostile line THEN it finishes inside the limit", () => {
  const n = 100_000;
  const runs = ["if ", "elif ", "while ", "until ", "@", "+", "@-", "\t@", "2>", "env 2", "env 2>", "a=b ", "a=", "a=b", "a=b=", "x=1 env", "_=\"",
    "*) ", ")", "a)", "$(a", "$(a)", "$(a) env", "CMD ", "ENTRYPOINT ", "script: ", "command:", "#", " #", "env #", "env\t"];
  for (const run of runs) {
    const line = run.repeat(Math.ceil(n / run.length)).slice(0, n);
    for (const path of ["Makefile", "a.mk", "a.sh", "a.yml", "Dockerfile"]) {
      timed(`${JSON.stringify(run)} in ${path}`, () => findings([added(path, [line])], () => new Set()), 3000);
    }
  }
});
