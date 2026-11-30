// #982 round 2: how `ci local` reads the workflow listing. AC-982-2: the default run (and its HEAD fallback) reads only
// the objects the clone already has and fetches nothing from a promisor remote, and it prints every file as one
// reversibly quoted line, so names that differ by a tab, a literal escape or a non-UTF-8 byte stay different lines.
// AC-982-3: a listing over 1 MiB is read whole, so the default run lists every file and the explicit run removes them.
// A real git repo with a bare origin in the temp folder (see ci-local-real-fixtures.mjs); only gh is faked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ciLocal, quotePath } from "../src/ci-local.mjs";
import { FULL, git, realGit, realRepo } from "./ci-local-real-fixtures.mjs";
import { logger, unixOnly } from "./helpers.mjs";

const WF = ".github/workflows";
const BS = "\\";
const RLO = String.fromCodePoint(0x202e); // a right-to-left override, which can make a name read backwards
const removed = (text) => [...text.matchAll(/^\s+removes (.*)$/gm)].map((match) => match[1]);
/** What the explicit run lists after fetching, just before it turns Actions off. */
const fetchedList = (log) => removed(log.text().split("has these files to remove.")[1].split("Actions is off")[0]);
/** A string whose characters are these bytes, as realRun's binary output holds a name. */
const bytes = (...values) => Buffer.from(values).toString("latin1");

/** A clone with no trees: any listing that reads one would fetch it from origin. */
function partialClone() {
  const { base, origin } = realRepo({ files: { "docs/stack.md": FULL, [`${WF}/ci.yml`]: "on: push\n", [`${WF}/nested/deep.yml`]: "on: push\n" } });
  git(origin, "config", "uploadpack.allowFilter", "true");
  git(origin, "config", "uploadpack.allowAnySHA1InWant", "true");
  const clone = join(base, "partial");
  git(base, "clone", "-q", "--no-checkout", "--filter=tree:0", `file://${origin}`, clone);
  return clone;
}
/** How many of main's objects this clone lacks. rev-list only reports them, it doesn't fetch. */
const missing = (clone) => git(clone, "rev-list", "--objects", "--missing=print", "origin/main").split("\n").filter((line) => line.startsWith("?")).length;

test("AC-982-2: WHEN the clone lacks the workflow trees THEN the default listing and its HEAD fallback fetch nothing, say what is missing, remove nothing and exit non-zero", unixOnly, async () => {
  const clone = partialClone();
  assert.ok(missing(clone) > 0, "the clone really lacks its trees");
  assert.equal(await ciLocal(clone, { dryRun: true, log: logger(), run: realGit().run }), 1, "a dry run that can't list says so by its exit");
  for (const headUnknown of [false, true]) {
    if (headUnknown) git(clone, "remote", "set-head", "origin", "-d");
    const fake = realGit();
    const log = logger();
    assert.equal(await ciLocal(clone, { log, run: fake.run }), 1, log.text());
    assert.match(log.text(), headUnknown ? /Couldn't list the current checkout's workflow files .*nothing was fetched or removed/ : /couldn't list origin\/main's workflow files .*fetches nothing/);
    assert.match(log.text(), /Existing workflows stay in place/);
    const listings = fake.opts.filter((call) => call.args[0] === "ls-tree");
    assert.ok(listings.length > 0, "git was asked");
    for (const { options } of listings) assert.equal(options.env?.GIT_NO_LAZY_FETCH, "1", "a git that reads the variable doesn't lazy-fetch");
    assert.ok(missing(clone) > 0, `${headUnknown ? "HEAD fallback" : "default listing"}: nothing was fetched`);
    assert.deepEqual(fake.calls.filter((call) => /^gh |^git fetch|^git push|worktree/.test(call)), [], "nothing else ran");
  }
});

const ARCHIVE = `${WF}/archive`;
const many = (n) => `workflow-archive-with-a-long-name-${String(n).padStart(5, "0")}.yml`;
const COUNT = 12000;

test("AC-982-2, AC-982-3: WHEN the workflow listing is over 1 MiB THEN the default run lists every file and the explicit run removes them", unixOnly, async () => {
  const { dir, origin } = realRepo({
    files: { "docs/stack.md": FULL, [`${WF}/ci.yml`]: "on: push\n" },
    prepare(work) {
      mkdirSync(join(work, ARCHIVE), { recursive: true });
      for (let n = 0; n < COUNT; n++) writeFileSync(join(work, ARCHIVE, many(n)), "on: push\n");
    },
  });
  assert.ok(git(dir, "ls-tree", "-r", "-z", "origin/main", "--", WF).length > 1024 * 1024, "the listing is over 1 MiB");

  const plain = logger();
  assert.equal(await ciLocal(dir, { log: plain, run: realGit().run }), 1, plain.text().slice(0, 500));
  assert.equal(removed(plain.text()).length, COUNT + 1, "every file is listed");
  assert.doesNotMatch(plain.text(), /couldn't list|more than ci local reads/i);

  const log = logger();
  const fake = realGit();
  assert.equal(await ciLocal(dir, { removeWorkflows: true, yes: true, log, run: fake.run }), 0, log.text().slice(0, 500));
  assert.equal(fetchedList(log).length, COUNT + 1, "the explicit run lists every file too");
  assert.equal(git(origin, "ls-tree", "-r", "--name-only", "fix/7-no-actions", "--", WF).trim(), "", "and removes them all");
});

test("AC-982-2: WHEN names differ only by a tab, a literal escape or a non-UTF-8 byte THEN each prints as its own quoted line, and the explicit run removes them all", unixOnly, async () => {
  const { dir, origin } = realRepo({
    files: { "docs/stack.md": FULL },
    prepare(work) {
      mkdirSync(join(work, WF), { recursive: true });
      for (const name of ["a\tb.yml", `a${BS}u{9}b.yml`, 'q"\n.yml', `x${RLO}y.yml`, "é.yml"]) writeFileSync(join(work, WF, name), "on: push\n");
      for (const byte of [0xff, 0xfe]) writeFileSync(Buffer.concat([Buffer.from(join(work, WF, "bad")), Buffer.from([byte]), Buffer.from(".yml")]), "on: push\n");
    },
  });
  const expected = [
    `"${WF}/a${BS}tb.yml"`,
    `"${WF}/a${BS}${BS}u{9}b.yml"`,
    `"${WF}/bad${BS}xfe.yml"`,
    `"${WF}/bad${BS}xff.yml"`,
    `"${WF}/q${BS}"${BS}n.yml"`,
    `"${WF}/x${BS}u{202e}y.yml"`,
    `"${WF}/é.yml"`,
  ];
  const plain = logger();
  assert.equal(await ciLocal(dir, { log: plain, run: realGit().run }), 1);
  assert.deepEqual(removed(plain.text()), expected);
  assert.doesNotMatch(plain.text(), /�/, "no byte was replaced");

  const log = logger();
  assert.equal(await ciLocal(dir, { removeWorkflows: true, yes: true, log, run: realGit().run }), 0, log.text());
  assert.deepEqual(fetchedList(log), expected, "the explicit run prints the same lines");
  assert.equal(git(origin, "ls-tree", "-r", "--name-only", "fix/7-no-actions", "--", WF).trim(), "");
});

test("AC-982-2: quotePath keeps every byte apart: a backslash is doubled, a control or invisible character is escaped, a stray byte is \\xNN", () => {
  assert.equal(quotePath("plain/a-b_c.yml"), '"plain/a-b_c.yml"');
  assert.equal(quotePath("a\tb"), `"a${BS}tb"`);
  assert.equal(quotePath(`a${BS}tb`), `"a${BS}${BS}tb"`, "a literal backslash and t differ from a tab");
  assert.equal(quotePath(`a${BS}xff`), `"a${BS}${BS}xff"`, "so do the characters \\xff and the byte");
  assert.equal(quotePath(bytes(0x61, 0xff)), `"a${BS}xff"`);
  assert.equal(quotePath(bytes(0x61, 0xfe)), `"a${BS}xfe"`);
  assert.equal(quotePath(bytes(0x7f)), `"${BS}u{7f}"`, "DEL");
  assert.equal(quotePath(bytes(0xef, 0xbb, 0xbf)), `"${BS}u{feff}"`, "a byte order mark is a character, not dropped");
  assert.equal(quotePath(bytes(0xe2, 0x80, 0xa8)), `"${BS}u{2028}"`, "a line separator");
  assert.equal(quotePath(bytes(0xc0, 0x80)), `"${BS}xc0${BS}x80"`, "an overlong form is not UTF-8");
  assert.equal(quotePath(bytes(0xe2, 0x82)), `"${BS}xe2${BS}x82"`, "a cut-off sequence is not UTF-8");
  assert.equal(quotePath(bytes(0xc3, 0xa9)), '"é"');
  assert.equal(quotePath(bytes(0xf0, 0x9f, 0x98, 0x80)), '"\u{1f600}"', "a four-byte character stays whole");
});
