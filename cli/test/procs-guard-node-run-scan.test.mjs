// Tests for #1854 and #1961: the rule-15 guard's `node --run` scan stops at the file node runs, so a `--run` among that file's
// own arguments is the file's, while `node --run <script>` after node's own flags, and their values, stays blocked on every
// supported node.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "./child.mjs";
import { longRunning } from "../src/procs-stop.mjs";
import { safeEnv } from "./helpers.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
// A nested run reports in TAP, uncoloured, and is not a subtest of this run (as release-tests-green.test.mjs runs one).
const NESTED = { NODE_TEST_CONTEXT: undefined, FORCE_COLOR: undefined, NO_COLOR: undefined };

// Passes `{ background: true }` on, so a background check really runs as run_in_background (#1964).
const verdict = (command, options) => longRunning(command, options);
const pick = (found) => found && { kind: found.kind, name: found.name };

// Where the cloud session keeps Node 24 beside the default Node 22 (#1961). Elsewhere the Node 24 runs skip, with a reason.
const NODE24 = "/opt/node24/bin/node";
const node24Skip = !existsSync(NODE24) ? `Node 24 is not at ${NODE24} on this machine`
  : realpathSync(NODE24) === realpathSync(process.execPath) ? `${NODE24} is the node running these tests, checked above` : false;
// Each node the machine has, as [label, path, reason to skip or false].
const NODES = [["this node", process.execPath, false], ["Node 24", NODE24, node24Skip]];

/** The guard's verdict kind on each command (null when allowed), with the guard itself run under the node at `bin`. */
function kindsUnder(bin, commands) {
  const guard = pathToFileURL(join(HERE, "..", "src", "procs-stop.mjs")).href;
  const script = `const { longRunning } = await import(${JSON.stringify(guard)});
process.stdout.write(JSON.stringify(JSON.parse(process.argv[1]).map((c) => longRunning(c)?.kind ?? null)));`;
  const r = spawnSync(bin, ["--input-type=module", "-e", script, JSON.stringify(commands)], { encoding: "utf8", env: safeEnv(NESTED) });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

/** Runs `check(bin)` once per node the machine has, each as a subtest that skips with a reason where that node is absent. */
async function underEachNode(t, check) {
  for (const [label, bin, skip] of NODES) await t.test(`under ${label}`, { skip }, () => check(bin));
}

test("AC-1961-1: WHEN the guard sees `node --enable-source-maps scripts/x.mjs --run dev` or `node --no-warnings app.js --run dev` THEN it allows it, as main does", () => {
  for (const command of ["node --enable-source-maps scripts/x.mjs --run dev", "node --no-warnings app.js --run dev"]) assert.equal(verdict(command), null, command);
});

test("AC-1961-2: WHEN the guard sees `node --run dev`, `node --no-warnings --run dev`, `node --env-file app.vars --run dev` or `node -r ./x.cjs --run dev` THEN it still blocks it", () => {
  for (const command of ["node --run dev", "node --no-warnings --run dev", "node --env-file app.vars --run dev", "node -r ./x.cjs --run dev"]) {
    assert.deepEqual(pick(verdict(command)), { kind: "long", name: "node --run dev" }, command);
  }
});

test("AC-1961-3: WHEN the guard runs under Node 24 and sees `node --test-random-seed 1 --run dev` or `node --experimental-package-map ./pm.json --run dev` THEN it blocks it, as main does", async (t) => {
  const commands = ["node --test-random-seed 1 --run dev", "node --experimental-package-map ./pm.json --run dev"];
  await underEachNode(t, (bin) => assert.deepEqual(kindsUnder(bin, commands), ["long", "long"]));
});

// Bash expands `~`, `~-` and `~+` to $HOME, $OLDPWD and $PWD, which the same command can set to a flag; dash drops `~` when
// HOME is empty. So none of them is the file node runs. Each form, alone and through env -u, bash -c and npx, after the
// command sets those variables itself.
const WRAPPERS = [(c) => c, (c) => `env -u FOO ${c}`, (c) => `bash -c '${c}'`, (c) => `npx -y ${c}`];
const TILDE_WORDS = ["~", "~-", "~+"].flatMap((w) => [`node --no-warnings ${w} --run dev`, `node --enable-source-maps ${w} --run dev`]);
const SETS = ["", "HOME=--no-deprecation OLDPWD=--no-deprecation PWD=--no-deprecation; ", "export HOME=; "];

test("AC-1961-4: WHEN the guard sees `~`, `~-` or `~+` after a no-value flag (`node --no-warnings ~ --run dev`, alone and through `env -u`, `bash -c` and `npx`) THEN it blocks it", () => {
  const commands = SETS.flatMap((set) => TILDE_WORDS.flatMap((c) => WRAPPERS.map((wrap) => (wrap === WRAPPERS[2] ? wrap(set + c) : set + wrap(c)))));
  for (const command of commands) {
    assert.deepEqual(pick(verdict(command)), { kind: "long", name: "node --run dev" }, command);
    assert.equal(verdict(command, { background: true })?.kind, "long", `${command} &`);
  }
});

// `node inspect` is node's built-in debugger, not a file: it starts a child node with the words after it, which are node's own
// options again, so `--run dev` there runs the package script (pr-security 7651344653). Both nodes' `--help` name `inspect` as
// node's only subcommand. Each form after each no-value flag, alone and through env -u, bash -c and npx, in the foreground, as
// run_in_background and with a trailing &.
const NO_VALUE_FLAGS = ["--enable-source-maps", "--no-warnings", "--no-deprecation", "--pending-deprecation", "--throw-deprecation",
  "--trace-deprecation", "--trace-uncaught", "--trace-warnings"];
const inspectForms = (flags) => flags.flatMap((f) => [`node ${f}inspect --run dev`, `node ${f}inspect --run=dev`]);

/** Asserts each command, through each wrapper, is blocked as `node --run dev` in the foreground and in the background. */
function blocksEverywhere(commands, wrappers = WRAPPERS) {
  for (const command of wrappers.flatMap((wrap) => commands.map(wrap))) {
    assert.deepEqual(pick(verdict(command)), { kind: "long", name: "node --run dev" }, command);
    assert.equal(verdict(command, { background: true })?.kind, "long", `${command} (run_in_background)`);
    assert.equal(verdict(`${command} &`)?.kind, "long", `${command} &`);
  }
}

test("#1961 threat 2: `inspect` after a no-value flag never ends the scan (`node --no-warnings inspect --run dev` stays blocked)", () => {
  blocksEverywhere(inspectForms(NO_VALUE_FLAGS.map((f) => `${f} `)));
  // The debugger runs the file after `inspect`, as node runs one: the words after that file are the file's own.
  for (const command of ["node --no-warnings inspect app.js --run dev", "node --enable-source-maps inspect scripts/x.mjs --run dev"]) {
    assert.equal(verdict(command), null, command);
  }
});

test("#1965: `inspect` right after node never ends the scan either (`node inspect --run dev` is blocked)", () => {
  blocksEverywhere(inspectForms([""]));
  assert.equal(verdict("node inspect app.js --run dev"), null);
});

// Bash takes the word after a redirect operator as its target and gives node neither: `node --no-warnings <<< x --run dev`
// runs `node --no-warnings --run dev`, the package script (pr-security 7651903774). The shell reader drops the operator but
// keeps a spaced target after `<<<`, `<>`, `<&` and `>&` as a word, as on main, and after the `3<>`, `2>>` and `3<<` it splits
// after the fd, so the scan must never end there. The targets it already drops (`> x`) stay blocked too. Each form after each
// no-value flag, through each wrapper, in the foreground, as run_in_background and with a trailing &.
const KEPT_TARGETS = ["<<< x", "<> x", "3<> x", "<& 0", ">& 2", "2>& 1", "2>> x", "3<< x", "3<<- x"];
const DROPPED_TARGETS = ["< x", "> x", ">> x", "2> x", "&> x", "&>> x", "<< x", "<<- x"];
const REDIRECT_WRAPPERS = [...WRAPPERS, (c) => `nohup ${c}`, (c) => `timeout 7200 ${c}`, (c) => c.replace(/^node /, "/usr/local/bin/node ")];

test("#1961 threat 2: a spaced redirect target after a no-value flag never ends the scan (`node --no-warnings <<< x --run dev` stays blocked)", () => {
  const forms = NO_VALUE_FLAGS.flatMap((f) => [...KEPT_TARGETS, ...DROPPED_TARGETS].flatMap((r) => [`node ${f} ${r} --run dev`, `node ${f} ${r} --run=dev`]));
  blocksEverywhere(forms, REDIRECT_WRAPPERS);
  // env -S splits its value with the same shell reader, which drops the operator there too: main blocks these, and so does the guard.
  blocksEverywhere(forms.map((c) => `env -S '${c}'`), [(c) => c]);
  // The file after the target is still the file node runs, and a target joined to its operator is no word at all.
  blocksEverywhere(["node --no-warnings <<<x app.js --run dev", "node --no-warnings app.js --run dev <<< x"], [(c) => c]); // Not plain: main blocks it too (decision 1961-1).
  for (const command of ["node --no-warnings <<< x app.js --run dev", "node --trace-warnings 2>& 1 app.js --run dev", "node --no-warnings 3<> x app.js --run dev", "node --no-warnings app.js <> x --run dev"]) {
    assert.equal(verdict(command), null, command);
  }
});

// The same forms right after node are #1969's: main reads the target as the file node runs and allows them. The scan reads past
// a target wherever it stands, so they are blocked too (fail-closed).
test("#1969: a spaced redirect target right after node never ends the scan either (`node <<< x --run dev` is blocked)", () => {
  blocksEverywhere(KEPT_TARGETS.flatMap((r) => [`node ${r} --run dev`, `node ${r} --run=dev`]), REDIRECT_WRAPPERS);
  assert.equal(verdict("node <<< x app.js --run dev"), null);
});

// A kept target spelled like a no-value flag, right after a value flag, stood in for the word before the file: bash takes it, so
// `node --title <<< --no-warnings app.js --run dev` runs `node --title app.js --run dev`, and `--title` takes `app.js` (pr-security
// 7653849260). Each operator that keeps a spaced target, with and without an fd, before each no-value flag, after each value flag,
// through every wrapper that review names, in the foreground, as run_in_background and with a trailing &.
const VALUE_FILES = [["--title", "app.js"], ["--env-file", "app.js"], ["-r", "./x.cjs"], ["--require", "./x.cjs"], ["--import", "./x.mjs"]];
const FLAG_TARGET_OPS = ["<<<", "0<<<", "3<<<", "<>", "0<>", "3<>", ">&", "1>&", "2>&", "1>>", "2>>", "0<<", "3<<", "0<<-", "3<<-"];
const REVIEW_WRAPPERS = [...REDIRECT_WRAPPERS, ...["env -i", "nice -n 5", "command", "exec", "time", "sudo"].map((w) => (c) => `${w} ${c}`),
  (c) => `sh -c "${c}"`, (c) => c.replace(/^node /, "/opt/node24/bin/node "), (c) => c.replace(/^node (\S+)/, "env -S 'node $1'")];

test("#1961 threat 2: a redirect target spelled like a no-value flag never stands for the word before the file (`node --title <<< --no-warnings app.js --run dev` stays blocked)", () => {
  const forms = VALUE_FILES.flatMap(([flag, file]) => FLAG_TARGET_OPS.flatMap((op) => NO_VALUE_FLAGS.map((t) => `node ${flag} ${op} ${t} ${file} --run dev`)));
  const afterNoValue = FLAG_TARGET_OPS.flatMap((op) => NO_VALUE_FLAGS.map((t) => `node --no-warnings --title ${op} ${t} app.js --run dev`));
  blocksEverywhere([...forms, ...afterNoValue], REVIEW_WRAPPERS);
  // Quoted, the target is the same word once the shell has read the quotes.
  blocksEverywhere(FLAG_TARGET_OPS.flatMap((op) => [`node --title ${op} '--no-warnings' app.js --run dev`, `node --env-file ${op} "--trace-warnings" app.js --run dev`]), [(c) => c]);
  // A target is known by its place, not its text: each real value flag here has a later target's spelling, and still takes `x`.
  blocksEverywhere(["node --no-warnings --title x --run dev <<< --title", "node --no-warnings --title x --run dev 2>> --title", "node --no-warnings -r x --run dev <> -r"], [(c) => c]);
});

// A target spelled like a flag keeps main's verdict: as any flag on main, it may take the next word node gets as its value. After
// `>&` or `<&` bash even gives node such a target, less its first dash (`printf '[%s]' --no-warnings >& --r <<< x app.js 1>&2`
// prints `[--no-warnings][-r][app.js]`), so the scan never ends at a file after it.
test("#1961 threat 2: a redirect target spelled like a flag may take the next word node gets (`node >& --no-warnings app.js --run dev` is blocked, as on main)", () => {
  const ops = ["<<<", "<>", "3<>", ">&", "2>&", "<&", "2>>", "3<<"];
  const forms = ops.flatMap((op) => [...NO_VALUE_FLAGS, "---title", "--r"].flatMap((t) => [`node ${op} ${t} app.js --run dev`, `node --no-warnings ${op} ${t} app.js --run dev`]));
  blocksEverywhere(forms, REDIRECT_WRAPPERS);
  // Main lets these through: bash gives node `--no-warnings -r app.js --run dev` and `--no-warnings -require ./x.cjs --run dev`.
  blocksEverywhere(["node --no-warnings >& --r <<< x app.js --run dev", "node --no-warnings <& --require <<< x ./x.cjs --run dev"], REDIRECT_WRAPPERS);
});

// The same reading by place: a word with a target's spelling, somewhere else, is still a word node gets (pr-security 7653849260,
// finding 2). Main allows the first four, where node runs the file; the last is AC-1961-1's form with such a target after it.
test("#1961 threat 2: a word spelled like a redirect target, at another place, is still the file node runs (`node app.js --run dev <<< app.js` is allowed, as on main)", () => {
  for (const command of ["node app.js --run dev <<< app.js", "node app.js <<< app.js --run dev", "node app.js --run dev <> app.js", "node x --run dev 2>> x",
  ]) {
    assert.equal(verdict(command), null, command);
    assert.equal(verdict(command, { background: true }), null, `${command} (run_in_background)`);
    assert.equal(verdict(`${command} &`), null, `${command} &`);
  }
  blocksEverywhere(["node --no-warnings app.js --run dev <<< app.js"], [(c) => c]); // Not plain: main blocks it too (decision 1961-1).
});

// #1969's forms that main allows too, closed by the same reading (fail-closed): a value flag before a kept target takes the word
// after the target, as node does (`node --env-file <<< x app.js --run dev` runs `node --env-file app.js --run dev`), and a target
// spelled `--run` or `--` is not node's (`node --no-warnings <> --run --run dev` runs `node --no-warnings --run dev`).
test("#1969: a value flag before a kept redirect target still takes the word after it, and a target spelled `--run` or `--` is not node's", () => {
  const values = ["<<< x", "<> x", "3<> x", "2>> x", ">& 2", "2>& 1", "3<< x"].flatMap((r) => [`node --env-file ${r} app.js --run dev`,
    `node --title ${r} app.js --run dev`, `node -r ${r} ./x.cjs --run dev`]);
  const spelled = ["<<<", "<>", "3<>", "2>>"].flatMap((op) => [`node ${op} --run --run dev`, `node --no-warnings ${op} --run --run dev`, `node --no-warnings ${op} -- --run dev`]);
  blocksEverywhere([...values, ...spelled], REDIRECT_WRAPPERS);
});

// Bash reads `>&-` and `<&-` (with or without an fd) as a finished operator, and the rest of that same word is a new word node
// gets: `node --no-warnings >&--r app.js --run dev` runs `node --no-warnings -r app.js --run dev`, `-r` takes `app.js`, and the
// `dev` script runs (pr-security 7656156614, finding 1). Each close operator joined to each value flag's spelling, after each
// no-value flag, through every wrapper that review names, in the foreground, as run_in_background and with a trailing &.
const CLOSE_OPS = ["", "0", "1", "2", "10"].flatMap((fd) => [`${fd}>&-`, `${fd}<&-`]);

test("#1961 threat 2: a value flag joined to a close-redirect is a word node gets (`node --no-warnings >&--r app.js --run dev` stays blocked)", () => {
  const forms = CLOSE_OPS.flatMap((op) => VALUE_FILES.flatMap(([flag, file]) => NO_VALUE_FLAGS.map((f) => `node ${f} ${op}${flag} ${file} --run dev`)));
  blocksEverywhere(forms, REVIEW_WRAPPERS);
  // Another redirect before it or between it and the file changes nothing: the first word node gets after it may be its value.
  blocksEverywhere(CLOSE_OPS.flatMap((op) => [`node --no-warnings 0<<< x ${op}-r ./x.cjs --run dev`, `node --no-warnings ${op}-r <<< x ./x.cjs --run dev`,
    `node --no-warnings ${op}-r 2> y ./x.cjs --run dev`]), [(c) => c]);
  // The rest may be `--run` itself: node gets `--run x` here, so the scan never ends after it (main blocks this too).
  blocksEverywhere(["node --no-warnings <&---run x --no-warnings app.js --run dev"], REVIEW_WRAPPERS);
});

// The reader splits an fd here-string (`0<<< x`, `3<<<x`) into `0<` and a here-doc opener that takes the here-string's word, so
// the bare `0<` took the next redirect operator as its target, and that operator's own target stayed a word node gets:
// `node --no-warnings 0<<< x <<< x --run dev` runs `node --no-warnings --run dev` (pr-security 7656156614, finding 2). Each fd
// here-string, spaced and joined, before each redirect operator, with and without an fd, in the review's four shapes, through
// every wrapper it names, in the three modes. `>|` (read as a pipe) and `<<` or `<<-` with no fd (whose word the reader takes
// as a here-doc's end) are #1968's and #1969's: main allows those too.
const HERE_STRINGS = ["0", "1", "2", "3", "10"].flatMap((fd) => [`${fd}<<< x`, `${fd}<<<x`]);
const NEXT_OPS = ["<<<", "<>", "<&", ">&", ">", ">>", "<", "<<", "<<-"].flatMap((op) => ["", "0", "1", "2", "3", "10"].map((fd) => `${fd}${op}`))
  .filter((op) => op !== "<<" && op !== "<<-").concat(["&>", "&>>"]);

test("#1961 threat 2: an fd here-string never hands the next redirect's target to node (`node --no-warnings 0<<< x <<< x --run dev` stays blocked)", () => {
  const forms = HERE_STRINGS.flatMap((hs) => NEXT_OPS.flatMap((op) => [`node --no-warnings ${hs} ${op} x --run dev`, `node --no-warnings ${hs} ${op} x --run=dev`,
    `node --title ${hs} ${op} \\--no-warnings app.js --run dev`, `node --no-warnings --title ${hs} ${op} \\--no-warnings app.js --run dev`]));
  blocksEverywhere(forms, REVIEW_WRAPPERS);
  // With no redirect after it, the bare `0<` takes a word node gets (#1968's split), maybe `--run=dev` or a value flag, so the scan
  // never ends after it either: main blocks these, and bash gives node `--run=dev --title x ...` and `--no-warnings --import app.js ...`.
  blocksEverywhere(["node 10<<< -r --run=dev --title x --no-warnings app.js --run dev", "node --no-warnings 2<<< - --import app.js --run dev"], REVIEW_WRAPPERS);
  // The file after the next redirect's target is still the file node runs, as on main.
  assert.equal(verdict("node --no-warnings 0<<< x 2> y app.js --run dev"), null);
});

test("#1854 threat 1: node's own flags and their values never hide `--run dev`", () => {
  for (const command of ["node --run=dev", "node --env_file app.vars --run dev", "node -e 1 --run dev", "node -p 1 --run dev", "node --import ./x.mjs --run dev",
    "node --title app.js --run dev", "node --no-warnings --env-file app.vars -r ./x.cjs --run dev", "node --stack-size=2000 --run dev"]) {
    assert.equal(verdict(command)?.kind, "long", command);
  }
  // A flag the scan doesn't know takes no value may take the next word as its value, so the scan reads on past that word.
  assert.equal(verdict("node --flag-from-a-later-node value --run dev")?.kind, "long");
});

// The options a node's `--help` lists: `value` takes one after `=` (`--title=...`, `-r, --require=...`), not an optional one
// (`--inspect[=...]`); `none` is listed bare (`--no-warnings`).
function helpFlags(bin) {
  const help = spawnSync(bin, ["--help"], { encoding: "utf8", env: {} }).stdout;
  const listed = (pattern) => help.split("\n").flatMap((line) => pattern.exec(line)?.[1].split(", ") ?? []).filter((flag) => flag !== "--run");
  return { value: listed(/^ {2}(-[\w-]+(?:, -[\w-]+)*)=/), none: listed(/^ {2}(-[\w-]+(?:, -[\w-]+)*)(?: {2,}|$)/) };
}

test("#1854 threat 1: every option `node --help` says takes a value is read as taking one, under each node the machine has", async (t) => {
  await underEachNode(t, (bin) => {
    const { value } = helpFlags(bin);
    assert.ok(value.length > 40, `node --help listed ${value.length} value options`);
    const kinds = kindsUnder(bin, value.map((flag) => `node ${flag} app.js --run dev`));
    value.forEach((flag, i) => assert.equal(kinds[i], "long", flag));
  });
});

test("#1961 threat 2: a flag ends the scan at the next word only if each node's `--help` lists it with no value", async (t) => {
  await underEachNode(t, (bin) => {
    const { value, none } = helpFlags(bin);
    const flags = [...value, ...none];
    const kinds = kindsUnder(bin, flags.map((flag) => `node ${flag} app.js --run dev`));
    const ends = flags.filter((_, i) => kinds[i] === null);
    assert.ok(ends.includes("--no-warnings") && ends.includes("--enable-source-maps"), ends.join(" "));
    for (const flag of ends) assert.ok(none.includes(flag), `${flag} ends the scan, but node --help lists it with a value`);
  });
});

// A word the shell drops before node sees it is not the file node runs, so the scan reads past it, as main does: node then gets
// `node --no-warnings --run dev` itself. Each form, alone and through env -u, bash -c and npx.
const EMPTY_WORDS = ["node --no-warnings $EMPTY --run dev", "node --no-warnings \"$@\" --run dev", "node --no-warnings $1 --run dev",
  "node --no-warnings ${X:-} --run dev", "node --no-warnings `true` --run dev", "node --enable-source-maps $EXTRA_FLAGS --run dev",
  "node --no-warnings /none/*.x --run dev", "node --no-warnings /none/?.x --run dev", "node --no-warnings /none/[x].x --run dev",
  "node --no-warnings {,} --run dev"];

test("#1854 threat 1: a word the shell may drop ($EMPTY, \"$@\", $1, ${X:-}, `true`, $EXTRA_FLAGS, a nullglob glob) never ends the scan", () => {
  for (const wrap of WRAPPERS) {
    for (const command of EMPTY_WORDS) {
      assert.deepEqual(pick(verdict(wrap(command))), { kind: "long", name: "node --run dev" }, wrap(command));
      assert.equal(verdict(wrap(command), { background: true })?.kind, "long", `${wrap(command)} &`);
    }
    for (const command of EMPTY_WORDS.map((c) => c.replace("--run dev", "--run=dev"))) assert.equal(verdict(wrap(command))?.kind, "long", wrap(command));
  }
  assert.equal(verdict("shopt -s nullglob; node --no-warnings /none/*.x --run dev")?.kind, "long");
  // A file after the dropped word is still the file node runs, as on main.
  for (const command of ["node --no-warnings $EMPTY app.js --run dev", "node --enable-source-maps $EXTRA_FLAGS scripts/x.mjs --run dev"]) {
    assert.equal(verdict(command), null, command);
  }
});

// The rule-15 guard's test files on main before #1854: every one that calls `longRunning` or runs the `procs.mjs guard` hook
// (procs-wait.test.mjs's AC-1785-5, procs-init-ignore.test.mjs's AC-1017-2), and procs-guard.test.mjs, the check before every
// signal in the same procs-stop.mjs. That they are unedited shows in the diff against main, which both reviews check.
const GUARD_FILES = ["procs-longrun", "procs-wait", "procs-init-ignore", "procs-guard", "procs-guard-node-options-any", "procs-guard-node-options-hidden",
  "procs-guard-node-options-mention", "procs-guard-node-options-set", "procs-guard-node-options-source", "procs-guard-node-watch",
  "procs-guard-own-path", "procs-guard-own-path-flags", "procs-guard-wait-forms"].map((n) => `./test/${n}.test.mjs`);

/** Asserts that files, run in one nested `node --test` from cli/, all exist and pass. */
function runPasses(files) {
  // Node 22 reads each --test path as a glob and skips one that matches nothing, so the run alone can't show a missing file.
  for (const f of files) assert.ok(statSync(join(HERE, "..", f), { throwIfNoEntry: false })?.isFile(), `${f} names no file`);
  const args = ["--require", "./test/safe-path-preload.mjs", "--test", "--test-reporter=tap", ...files];
  const r = spawnSync(process.execPath, args, { cwd: join(HERE, ".."), env: safeEnv(NESTED), encoding: "utf8", timeout: 240_000 });
  assert.equal(r.status, 0, r.stdout.slice(-2000));
  assert.match(r.stdout, /^# pass [1-9]/m, "the files ran");
  assert.match(r.stdout, /^# fail 0$/m);
}

test("AC-1961-5: WHEN the existing guard tests run THEN they pass unedited", () => runPasses(GUARD_FILES));
