// The ready ticket for "Save Buy milk and find it again after reopening. Sharing can wait." (#4178, slice 3).
// AC-3 runs the real readiness and default-deny checks on one self-contained ticket. AC-4 runs that ticket's two proofs
// on tiny doubles, so a save that loses the item, or one that overwrites an existing file, can't pass them.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const script = (name) => fileURLToPath(new URL(`../../.agents/skills/issues/scripts/${name}`, import.meta.url));
const READINESS = script("check-issue-readiness.mjs");
const DEFAULT_DENY = script("check-gate-acs.mjs");

const RESTART_CATCH = "catches: a save that exits 0 and writes nothing.";
const TICKET = `# Save Buy milk and find it again

## Goal

Save one item and find it again after reopening.

## Try it

Run \`node milk.mjs add "Buy milk"\`. When it has exited, run \`node milk.mjs list\` and see Buy milk.

## Acceptance checks

- [ ] \`auto\` AC-1-1: WHEN \`add "Buy milk"\` then \`list\` run in separate processes and MILK_STORE_PATH names an absent file
  THEN both exit 0 and \`list\` prints exactly Buy milk and one newline.
  Proof — milk.test.mjs starts one process per command; ${RESTART_CATCH}
- [ ] \`auto\` AC-1-2: WHEN \`add\` runs and MILK_STORE_PATH names any other path, such as an existing file with or without a trailing slash
  THEN it is refused with exit 1 and the existing file keeps the same bytes.
  Proof — milk.test.mjs compares the bytes before and after; catches: a save that overwrites existing data.

**Keeps working:** a file that was there before the first save, shown by AC-1-2.

## Out of scope

- Sharing, a second item, and recovery of a damaged file.

## Touches

- **Modules:** milk.mjs, milk.test.mjs

## Risk flags

- [ ] Auth or permissions
- [ ] Secrets or config
- [ ] Personal data
- [ ] Money
- [ ] Schema or migration
- [ ] New dependency
- [ ] API contract change

**Lane:** normal

## Threats

- **Covered:** a lost write, and a path that names existing data.
- **Stance:** fail closed. Only an absent file is written.
- **Excluded:** another program that writes the file at the same time.
`;

// Replaces text the ticket must hold, so a reworded ticket can't turn a bad copy into the good one.
function ticketWith(from, to) {
  assert.ok(TICKET.includes(from), `the ticket no longer says: ${from}`);
  return TICKET.replace(from, to);
}

function check(checker, ticket) {
  const cwd = tmp("onrails-4178-ticket-");
  put(cwd, "docs/issues/001-save-and-reopen.md", ticket);
  const result = spawnSync(process.execPath, [checker, "docs/issues/001-save-and-reopen.md"], { cwd, encoding: "utf8", env: safeEnv(), timeout: 10_000 });
  assert.ifError(result.error);
  return { status: result.status, out: result.stdout, err: result.stderr };
}

test("AC-3: WHEN one ticket describes the save-and-reopen job THEN readiness and default deny accept it", () => {
  // Empty stdout too: a missing Proof line is only a warning there.
  assert.deepEqual(check(READINESS, TICKET), { status: 0, out: "", err: "" });
  const gate = check(DEFAULT_DENY, TICKET);
  assert.equal(gate.status, 0, gate.out + gate.err);
  assert.match(gate.out, /^1 issue read\./);
});

test("AC-3: WHEN the ticket loses its wrong-build note THEN readiness rejects it and names the check", () => {
  for (const bad of ["", "catches:"]) {
    const result = check(READINESS, ticketWith(RESTART_CATCH, bad));
    assert.equal(result.status, 1, `accepted ${JSON.stringify(bad)}`);
    assert.match(result.err, /^No catches note: AC-1-1 names no wrong build\./);
  }
});

test("AC-3: WHEN the ticket refuses one path and leaves the rest open THEN default deny rejects it", () => {
  const result = check(DEFAULT_DENY, ticketWith("any other path, such as an existing file", "an existing file"));
  assert.equal(result.status, 1, result.out + result.err);
  assert.match(result.out, /AC-1-2 refuses an input and no AC says what happens to every other input/);
});

// One command per process. The doubles differ only in how `add` saves.
const double = (save) => `import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const [command, item] = process.argv.slice(2);
const store = process.env.MILK_STORE_PATH;
try {
  if (command === "add") { ${save} }
  else process.stdout.write(existsSync(store) ? readFileSync(store, "utf8") : "");
} catch (error) {
  process.stderr.write(error.message + "\\n");
  process.exitCode = 1;
}
`;
const SAVES = double('writeFileSync(store, item + "\\n", { flag: "wx" });');
const LOSES = double("");
const CLOBBERS = double('writeFileSync(resolve(store), item + "\\n");');
// Its guard reads the path as typed ("file/" doesn't exist) and its write reads it resolved, so only a slash gets past.
const CLOBBERS_ON_SLASH = double('if (existsSync(store)) throw new Error("exists"); writeFileSync(resolve(store), item + "\\n");');

function run(app, store, ...args) {
  const cwd = tmp("onrails-4178-app-");
  put(cwd, "milk.mjs", app);
  const result = spawnSync(process.execPath, ["milk.mjs", ...args], { cwd, encoding: "utf8", env: safeEnv({ MILK_STORE_PATH: store }), timeout: 10_000 });
  assert.ifError(result.error);
  return result;
}

function assertSurvivesRestart(app) {
  const store = join(tmp("onrails-4178-store-"), "milk.txt");
  const add = run(app, store, "add", "Buy milk");
  assert.equal(add.status, 0, `add failed: ${add.stderr}`);
  const list = run(app, store, "list");
  assert.equal(list.status, 0, `list failed: ${list.stderr}`);
  assert.equal(list.stdout, "Buy milk\n", "the item was lost on restart");
}

function assertKeepsExistingFile(app, suffix) {
  const file = join(tmp("onrails-4178-store-"), "milk.txt");
  // Not valid UTF-8 and no last newline, so a rewrite through text shows up as well.
  const before = Buffer.from([0x6b, 0x65, 0x65, 0x70, 0x00, 0xff, 0x0d, 0x0a, 0x21]);
  writeFileSync(file, before);
  const add = run(app, file + suffix, "add", "Buy milk");
  assert.deepEqual(readFileSync(file), before, "the existing file was changed");
  assert.equal(add.status, 1, "add claimed success without saving");
}

test("AC-4: WHEN add and list run in separate processes on an absent file THEN list prints exactly Buy milk and one newline", () => {
  assertSurvivesRestart(SAVES);
});

test("AC-4: WHEN a save claims success without writing THEN the restart assertion fails", () => {
  assert.throws(() => assertSurvivesRestart(LOSES), { code: "ERR_ASSERTION", message: /the item was lost on restart/ });
});

test("AC-4: WHEN the store path names an existing file, with or without a trailing slash, THEN its bytes stay identical", () => {
  for (const suffix of ["", "/"]) assertKeepsExistingFile(SAVES, suffix);
});

test("AC-4: WHEN a save overwrites an existing file THEN the preservation assertion fails", () => {
  const changed = { code: "ERR_ASSERTION", message: /the existing file was changed/ };
  for (const suffix of ["", "/"]) assert.throws(() => assertKeepsExistingFile(CLOBBERS, suffix), changed);
  assertKeepsExistingFile(CLOBBERS_ON_SLASH, "");
  assert.throws(() => assertKeepsExistingFile(CLOBBERS_ON_SLASH, "/"), changed);
});
