// Tests for #1961 (security blocker round 3 on PR #1963): where bash may split the words otherwise than the guard's shell reader
// does, the node --run scan reads every later word past, so `--run dev` stays blocked. #1961's other tests are in
// procs-guard-node-run-scan.test.mjs, which is at the 300 lines AC-156-5 allows a procs test file and keeps its lines as they are,
// so the helpers these need are repeated here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { longRunning } from "../src/procs-stop.mjs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { guardMessage } from "../src/procs-stop.mjs";
import { safePath, tmp } from "./helpers.mjs";
import { SCRIPT } from "./procs-fake.mjs";

const verdict = (command, options) => longRunning(command, options);
const pick = (found) => found && { kind: found.kind, name: found.name };
const NO_VALUE_FLAGS = ["--enable-source-maps", "--no-warnings", "--no-deprecation", "--pending-deprecation", "--throw-deprecation",
  "--trace-deprecation", "--trace-uncaught", "--trace-warnings"];
// Every wrapper the reviews name. `bash -c` and `sh -c` quote the command, so their shell reads it back as written.
const WRAPPERS = [(c) => c, ...["env -u FOO", "env -i", "npx -y", "nohup", "timeout 7200", "nice -n 5", "command", "exec", "time", "sudo"]
  .map((w) => (c) => `${w} ${c}`), (c) => `bash -c '${c.replaceAll("'", "'\\''")}'`, (c) => `sh -c "${c.replace(/["\\$`]/g, "\\$&")}"`,
  ...["/usr/local/bin/node", "/opt/node24/bin/node"].map((path) => (c) => c.replace(/^node /, `${path} `)),
  (c) => c.replace(/^node (\S+)/, "env -S 'node $1'")];
// A value flag and its file. The scan reads every flag but NO_VALUE_FLAGS the same way, so these stand for the rest.
const VALUE_FILES = [["--title", "app.js"], ["-r", "./x.cjs"], ["--require", "./x.cjs"], ["--import", "./x.mjs"]];

/** Asserts each command, through each wrapper, is blocked as `node --run dev` in the foreground, as run_in_background and with a trailing &. */
function blocksEverywhere(commands, wrappers = WRAPPERS) {
  for (const command of wrappers.flatMap((wrap) => commands.map(wrap))) {
    assert.deepEqual(pick(verdict(command)), { kind: "long", name: "node --run dev" }, command);
    assert.equal(verdict(command, { background: true })?.kind, "long", `${command} (run_in_background)`);
    assert.equal(verdict(`${command} &`)?.kind, "long", `${command} &`);
  }
}

// A redirect word can hold a second operator, which bash reads as a second redirect: `node --no-warnings <x> y --run dev` runs
// `node --no-warnings --run dev`, and `>x>&--r app.js` gives node `-r app.js` (code review 7658151512). So can a here-doc opener's
// joined end marker (`<<x> y`). The scan reads every word after such a word past. Each first and second operator, with and without
// an fd, in the review's shapes, after each no-value flag, through every wrapper, in the three modes.
const GLUE_OPS = ["<", ">", ">>", "<<<", "<>", "<&", ">&", "<<", "<<-"].flatMap((op) => [op, `2${op}`]).concat(["&>", "&>>"]);
const DUP_OPS = ["<&", ">&", "2<&", "2>&"];

test("#1961 threat 2: a redirect word holding a second operator hides every word after it (`node --no-warnings <x> y --run dev` stays blocked)", () => {
  const forms = NO_VALUE_FLAGS.flatMap((f) => GLUE_OPS.flatMap((a) => [...GLUE_OPS.flatMap((b) => [`node ${f} ${a}x${b} y --run dev`,
    `node --title ${a}x${b} ${f} app.js --run dev`]), ...DUP_OPS.map((b) => `node ${f} ${a}x${b}--r app.js --run dev`)]));
  blocksEverywhere(forms);
  // With one operator, the file after its joined target is still the file node runs.
  blocksEverywhere(["node --no-warnings 2>>x app.js --run dev", "node --no-warnings <<x app.js --run dev"], [(c) => c]); // Not plain: main blocks it too (decision 1961-1).
});

// Bash reads a quoted or escaped operator as a plain word, but the reader drops the quotes, so such a target looked like a redirect
// and the word after it like the file: `node --no-warnings <<< '>' -r app.js --run dev` runs `node --no-warnings -r app.js --run
// dev` (pr-security 7658231908). From a word whose operator holds a quoted or escaped character, or whose quoted target is empty, the
// scan reads every word past. Each such target, spaced and joined, after each operator, after each no-value flag and before each
// value flag and its file, or after `--title`, through every wrapper, in the three modes. With no value flag after it
// (`node --no-warnings <<< '>' --run dev`), main allows it too (#1991).
const QUOTED_OPS = ["'>'", "\">\"", "\\>", "'<'", "\"<\"", "\\<", "'2>'", "\"<<<\"", "'&>'", "\\>\\&"];
const QUOTED_REDIRECTS = ["<<<", "3<>", ">&", "2<<", "<", "2<", ">", ">>", "<>", "<&"].flatMap((op) => QUOTED_OPS.flatMap((q) => [`${op} ${q}`, `${op}${q}`]))
  .concat(["<<'-'", "2<<'-'", "<<\\-", "<<''", "<<-''", "2<<\"\""]);

test("#1961 threat 2: a quoted or escaped operator never hides the word after a no-value flag (`node --no-warnings <<< '>' -r app.js --run dev` stays blocked)", () => {
  const forms = NO_VALUE_FLAGS.flatMap((f) => QUOTED_REDIRECTS.flatMap((r) => [...VALUE_FILES.map(([flag, file]) => `node ${f} ${r} ${flag} ${file} --run dev`),
    `node --title ${r} ${f} app.js --run dev`]));
  blocksEverywhere(forms);
  // A quoted target with no operator in it is a plain target, so the file after it is still the file node runs.
  for (const command of ["node --no-warnings <<< 'x' app.js --run dev", "node --no-warnings <<< \"x\" app.js --run dev"]) {
    assert.equal(verdict(command), null, command);
  }
  blocksEverywhere(["node --no-warnings 2> 'y' app.js --run dev"], [(c) => c]); // Not plain: main blocks it too (decision 1961-1).
});

// The same reading wherever else bash may split the words otherwise than the reader: a `$'...'` string (`\'` doesn't end it), an
// expansion or a backtick inside double quotes (bash reads quotes again inside it), an unquoted `${`, `$[` or backtick left open
// across words, a CR (part of a word to bash), and env -S's own quoting. Main blocks each, and bash gives node `--run dev` after
// node's own flags and their values.
const SPLIT_FORMS = ["node --title $'\\'' --import=' --no-warnings app.js --run dev '\\' --run dev",
  "node --title \"$(: \" --no-warnings app.js --run dev \")\" --run dev", "node --title \"${x:-\" --no-warnings app.js --run dev \"}\" --run dev",
  "node --title \"`: \" --no-warnings app.js --run dev \"`\" --run dev", "node --title `: --no-warnings app.js --run dev ` x --run dev",
  "node --title x\r--no-warnings\rapp.js --run dev"];

test("#1961 threat 2: where bash may split the words otherwise than the reader (`$'...'`, `\"$(\"`, an open `${`, a CR), every later word is read past", () => {
  blocksEverywhere(SPLIT_FORMS);
  blocksEverywhere(["x='-r ./x.cjs'; node --no-warnings ${x:- --no-warnings app.js} --run dev", "no=5; node --title $[ --no-warnings +x] --run dev",
    "env -S \"node --title 'x\\\\' --no-warnings app.js\\\\''\\\\' --run dev\"", "env -S 'node --title x;--no-warnings;app.js --run dev'"], [(c) => c]);
});

// Security blocker round 4 (code review 7660395837, pr-security 7660590471). Bash ends the command at an unquoted `&` after a quoted
// or escaped `<` or `>`, though the reader keeps the `&` in the word: `node --no-warnings x'>'&node --run dev` runs `node --no-warnings
// x>` in the background, then `node --run dev`. So does a quoted `<` or `>` word of its own (`x '<'&node`), which this round's self-attack
// found. Each of the review's ten shapes and the three spaced ones, after each no-value flag, before each second command.
const AMP_QUOTED = ["x'>'", "x\\>", "x\">\"", "'x>'", "\"x>\"", "x'<'", "x\\<", "app.js'>'", "x'2>'", "y'<<'", "x '<'", "x \\>", "x \">\""];
const AMP_SECOND = ["node --run dev", "node --run=dev", "node --no-warnings --run dev", "node -r ./x.cjs --run dev"];

test("#1961 threat 2: an `&` after a quoted or escaped `<` or `>` ends the command (`node --no-warnings x'>'&node --run dev` stays blocked)", () => {
  blocksEverywhere(NO_VALUE_FLAGS.flatMap((f) => AMP_QUOTED.flatMap((q) => AMP_SECOND.map((s) => `node ${f} ${q}&${s}`))));
});

// GNU env -S splits its value at a vertical tab and a form feed too, which the reader doesn't: env gives node `--no-warnings --run
// dev` for `env -S 'node --no-warnings <VT> --run dev'`. Every split word of a value with any character outside a plain set is read
// past. npx runs `env` as a package's bin, which main judges unknown too, so it is left out of the wrappers here.
const ENV_WRAPPERS = WRAPPERS.filter((wrap) => !wrap("env").startsWith("npx"));
const envValues = (f, s) => [`node ${f} ${s} --run dev`, `node ${f} ${s}--run dev`, `node ${f}${s}--run dev`, `node ${f} ${s}-r --no-warnings --run dev`,
  `node ${f} ${s}--title -x --run dev`, `node ${f} x${s}-r --no-warnings --run dev`, ...VALUE_FILES.map(([flag, file]) => `node ${f} ${s} ${flag} ${file} --run dev`)];

test("#1961 threat 2: env -S's vertical tab or form feed never hides a word (`env -S 'node --no-warnings \\v --run dev'` stays blocked)", () => {
  const values = NO_VALUE_FLAGS.flatMap((f) => ["\v", "\f"].flatMap((s) => envValues(f, s)));
  blocksEverywhere(values.flatMap((v) => [`env -S '${v}'`, `env -S "${v}"`, `env -S'${v}'`, `env -u FOO -S '${v}'`, `env --split-string='${v}'`]), ENV_WRAPPERS);
  blocksEverywhere(NO_VALUE_FLAGS.flatMap((f) => ["\v", "\f"].map((s) => `env -S 'node ${f} ${s}-r --no-warnings' --run dev`)), ENV_WRAPPERS);
});

// dash, the machine's sh, reads `&>` as `&` then `>`: `sh -c 'node --no-warnings &>y node --run dev'` runs `node --no-warnings` in the
// background, then `node --run dev`. The reader reads text the way bash does, so under any other shell the scan reads every word past.
test("#1961 threat 2: under a shell other than bash, `&>` never hides a command (`sh -c 'node --no-warnings &>y node --run dev'` stays blocked)", () => {
  const inner = (f) => [`node ${f} &>y node --run dev`, `node ${f} &>>y node --run dev`, `node ${f} &> y node --run dev`, `node ${f} &>y node -r ./x.cjs --run dev`];
  blocksEverywhere(NO_VALUE_FLAGS.flatMap((f) => ["sh", "dash", "ksh", "zsh"].flatMap((sh) => inner(f).map((c) => `${sh} -c '${c}'`))));
  // bash reads `&>` as a redirect, so the file after it is still the file node runs.
  blocksEverywhere(["node --no-warnings &>y app.js --run dev", "bash -c 'node --no-warnings &>y app.js --run dev'"], [(c) => c]); // Not plain: main blocks it too (decision 1961-1).
});

// Where bash may read a segment otherwise than the reader, it may end the command after the file the scan stops at, or skip other
// lines, and run `node --run dev` as another command: a backslash before a CRLF after a redirect, `$'\''` in a redirect's target, and a
// here-doc end marker holding `>`. From such a segment on, the scan reads every word past. This round's self-attack found these.
test("#1961 threat 2: a segment the reader isn't sure of never hides a later command (`node --no-warnings x 2>\\<CRLF>node --run dev` stays blocked)", () => {
  blocksEverywhere(NO_VALUE_FLAGS.flatMap((f) => [`node ${f} x 2>\\\r\nnode --run dev`, `node ${f} x 2>$'\\'' & node --run dev ; : \\' --run dev`,
    `node ${f} x <<y>z --run dev\ny\nnode --run dev`, `node ${f} x '<'&node --run dev`]));
});

// Security blocker round 5 (pr-security 7662991830): five more kinds of text that the reader reads otherwise than bash, dash or env,
// where a08e552a let `node --run dev` through and main blocks it. None is plain text, so main's reading counts and blocks each one
// (decision 1961-1). Each in the review's shapes, through every wrapper, in the foreground, as run_in_background and with a trailing &.
// Where an earlier command isn't known to end (`hash`, `shopt`), main blocks the background run as unknown, so that mode only has to block.
function blocksAll(commands, wrappers = WRAPPERS) {
  for (const command of wrappers.flatMap((wrap) => commands.map(wrap))) {
    assert.deepEqual(pick(verdict(command)), { kind: "long", name: "node --run dev" }, command);
    assert.ok(verdict(command, { background: true }), `${command} (run_in_background)`);
    assert.equal(verdict(`${command} &`)?.kind, "long", `${command} &`);
  }
}

test("#1961 threat 2: an empty quoted redirect target before `&` never hides the next command (`node --no-warnings x >>\"\"&node --run dev` stays blocked)", () => {
  const targets = [">>\"\"", "<>''", "&>>\"\"", "<<<\"\"", "<<''", ">>\"\"\"\""];
  blocksEverywhere(NO_VALUE_FLAGS.flatMap((f) => targets.flatMap((t) => AMP_SECOND.map((s) => `node ${f} x ${t}&${s}`))));
  blocksEverywhere(["node --no-warnings app.js &>>\"\"&node -r ./x.cjs --run dev"]);
});

test("#1961 threat 2: the `&` of `&>` never stays in the word before it (`node --no-warnings inspect&>y --run dev` stays blocked)", () => {
  const redirects = ["&>y", "&>>y", "&> y", "&>/dev/null", "&>>/dev/null"];
  blocksEverywhere(NO_VALUE_FLAGS.flatMap((f) => redirects.flatMap((r) => [`node ${f} inspect${r} --run dev`, `node ${f} inspect${r} --run=dev`,
    `node ${f} inspect${r} -r ./x.cjs --run dev`])));
});

// `npx -y exec` runs a package named exec, not the shell's exec, so the wrappers here are the ones env -S's tests use.
test("#1961 threat 2: the word `bash` never vouches for the shell that runs the text (`exec -a bash sh -c '...'` stays blocked)", () => {
  const text = "'node --no-warnings &>y node --run dev'";
  const renamed = ["exec -a bash sh -c", "exec -a /bin/bash sh -c", "exec -a bash -- sh -c", "exec -a bash sh -ec", "exec -a bash /bin/sh -c",
    "exec -a bash dash -c", "command exec -a bash sh -c", "builtin exec -a bash sh -c", "time exec -a bash sh -c"].map((w) => `${w} ${text}`);
  blocksAll([...renamed, `nohup bash -c "exec -a bash sh -c ${text}"`], ENV_WRAPPERS);
  blocksAll([`hash -p /bin/sh bash; bash -c ${text}`, `bash() { sh "$@"; }; bash -c ${text}`, `shopt -s expand_aliases\nalias bash=sh\nbash -c ${text}`],
    ENV_WRAPPERS);
});

test("#1961 threat 2: history expansion and an alias set earlier in the same command never hide `--run dev` (`node --no-warnings !:1-2 --run dev`)", () => {
  const history = "set -o history -o histexpand\necho -r app.js\n", alias = "shopt -s expand_aliases\nalias node='node ' -- --no-warnings='--no-warnings ' app.js=\n";
  blocksAll(WRAPPERS.flatMap((wrap) => [`${history}${wrap("node --no-warnings !:1-2 --run dev")}`, `${alias}${wrap("node --no-warnings app.js --run dev")}`]), [(c) => c]);
});

test("#1961 threat 2: env -S's vertical tab or form feed never changes a here-doc's end marker (`env -S 'node --title <<\\v--title=a ...'` stays blocked)", () => {
  const values = ["\v", "\f"].map((s) => `node --title <<${s}--title=a\n${s}--title=a\n--run dev`);
  blocksEverywhere(values.flatMap((v) => [`env -S '${v}'`, `env -S "${v}"`, `env -u X -S '${v}'`]), ENV_WRAPPERS);
});

// Text that isn't plain keeps main's reading, which takes the word after any flag as maybe its value. So one character outside the plain
// set, anywhere in an AC-1961-1 command, gives the verdict the command gets with a flag the scan doesn't know in place of the no-value one,
// in the three modes: main reads both flags the same way. The unknown flag differs from the known one by one letter on the far side of
// the character (`--xo-warnings`, `--no-warningz`), so where the character splits the flag, the pieces on its side are the same words.
// Where the reader isn't sure of the text (a CR in the flag, an open backtick), both block, as a08e552a did, though main allows them.
const OUTSIDE = [...Array(128).keys()].map((n) => String.fromCharCode(n)).filter((c) => !/[\w@%+=:,./ -]/.test(c))
  .concat(["\u{a0}", "\u{e9}", "\u{2028}", "\u{feff}", "\u{3000}", "\u{1f600}"]);
const kinds = (command) => [verdict(command), verdict(command, { background: true }), verdict(`${command} &`)].map((found) => found?.kind ?? null);

test("#1961 threat 2: one character outside the plain set, anywhere in an AC-1961-1 command, gives main's reading (`node --no-warnings 'app.js' --run dev` is blocked)", () => {
  for (const [flag, command] of [["--enable-source-maps", "node --enable-source-maps scripts/x.mjs --run dev"], ["--no-warnings", "node --no-warnings app.js --run dev"]]) {
    const start = command.indexOf(flag), late = `${flag.slice(0, -1)}z`, early = `--x${flag.slice(3)}`;
    for (const c of OUTSIDE) {
      for (let at = 0; at <= command.length; at++) {
        const unknown = command.replace(flag, at - start > flag.length / 2 ? early : late);
        const put = (text) => text.slice(0, at) + c + text.slice(at);
        assert.deepEqual(kinds(put(command)), kinds(put(unknown)), JSON.stringify(put(command)));
      }
    }
  }
  for (const command of ["node --no-warnings 'app.js' --run dev", "node --enable-source-maps \"scripts/x.mjs\" --run dev", "node --no-warnings app.js\t--run dev"]) {
    assert.deepEqual(pick(verdict(command)), { kind: "long", name: "node --run dev" }, command);
  }
});

// Security blocker round 6 (code review 7664504192, pr-security 7664778552). Codex runs an argv list with no shell, so node gets a word
// with a space, a tab or a newline in it whole, and an empty word as a word: `["node", "--title", "x --no-warnings app.js", "--run",
// "dev"]` runs the dev script, though the words joined read as AC-1961-1's form. Such a list keeps main's reading: it gets the verdict it
// gets with a flag the scan doesn't know in place of the no-value one, which main reads the same way. So does a list whose last word, after
// `-c`, is read as shell text: the first word may not be a shell (`["node", "--run", "dev", "-c", "<text>"]`). The hook's path: procs.mjs guard.
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
function hook(tool_name, tool_input) {
  const home = tmp("procs-node-run-list-home-"), input = JSON.stringify({ tool_name, cwd: ROOT, tool_input });
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  return spawnSync(process.execPath, [SCRIPT, "guard"], { cwd: ROOT, env, encoding: "utf8", input, timeout: 30_000 });
}
const listBlocks = (command, tool_name = "shell") => [false, true].map((run_in_background) =>
  guardMessage({ tool_name, tool_input: { command, run_in_background } }, "node procs.mjs") !== null);
const LISTS = (f) => [...[" ", "\t", "\n"].flatMap((s) => [`x${s}${f}${s}app.js`, `x${s}${f}${s}scripts/x.mjs`].flatMap((word) => [
  ["node", "--title", word, "--run", "dev"], ["node", "-r", `./x.cjs${s}${f}${s}app.js`, "--run", "dev"], ["node", f, "--title", word, "--run=dev"],
  ["node", "--title", word, "-r", "./x.cjs", "--run", "dev"], ["env", "-u", "X", "node", "--title", word, "--run", "dev"], ["nohup", "node", "--title", word, "--run", "dev"]])),
  ["node", "--title", "", f, "app.js", "--run", "dev"], ["node", f, "", "--run", "dev"], ["node", "--title", "", "--title", f, "app.js", "--run", "dev"],
  ["bash", "-lc", `node ${f} app.js --run dev`], ["node", "--run", "dev", "-c", `node ${f} app.js --run dev`]];

test("#1961 threat 2: an argv list's word with a space, a tab or a newline, or an empty word, keeps main's reading (`[\"node\", \"--title\", \"x --no-warnings app.js\", \"--run\", \"dev\"]` stays blocked)", () => {
  for (const f of NO_VALUE_FLAGS) {
    const unknown = `--x${f.slice(3)}`;
    for (const list of LISTS(f)) {
      for (const tool of ["shell", "exec_command", "Bash"]) {
        assert.deepEqual(listBlocks(list, tool), listBlocks(list.map((w) => w.replaceAll(f, unknown)), tool), `${tool} ${JSON.stringify(list)}`);
      }
    }
    for (const list of LISTS(f).slice(0, 24).filter((l) => !l.some((w) => w.includes("\n")))) assert.deepEqual(listBlocks(list), [true, true], JSON.stringify(list));
  }
  for (const [list, status] of [[["node", "--title", "x --no-warnings app.js", "--run", "dev"], 2], [["node", "-r", "./x.cjs --trace-warnings app.js", "--run", "dev"], 2],
    [["env", "node", "--title", "x --enable-source-maps scripts/x.mjs", "--run", "dev"], 2], [["node", "--no-warnings", "app.js", "--run", "dev"], 0],
    [["node", "--run", "dev", "-c", "node --no-warnings app.js --run dev"], 2], [["bash", "-lc", "node --no-warnings app.js --run dev"], 2]]) {
    for (const tool_name of ["shell", "exec_command"]) {
      assert.equal(hook(tool_name, { command: list }).status, status, `${tool_name} ${JSON.stringify(list)}`);
      if (status === 2) assert.equal(hook(tool_name, { command: list, run_in_background: true }).status, 2, `${tool_name} ${JSON.stringify(list)} (run_in_background)`);
    }
  }
});

// A package runner reads its own options before node gets the words, by rules the guard doesn't model: npm takes `node` as --tag's value
// and `false` as --no-warnings', so `npx --tag node --no-warnings false --yes node --run dev` runs `node --run dev` (pr-security
// 7664778552). After every runner main's reading counts, so AC-1961-1's commands behind one are blocked, as on main.
const RUNNERS = ["npx", "pnpx", "bunx", "npm exec", "npm x", "pnpm exec", "pnpm dlx", "yarn exec", "yarn dlx", "bun x"];

test("#1961 threat 2: a package runner's own options never hide `--run dev` (`npx --tag node --no-warnings false --yes node --run dev` stays blocked)", () => {
  blocksEverywhere(RUNNERS.flatMap((r) => NO_VALUE_FLAGS.flatMap((f) => [
    ...["--tag", "--cache", "--userconfig"].flatMap((o) => ["false", "true"].flatMap((b) => ["--yes", "--force"].map((y) => `${r} ${o} node ${f} ${b} ${y} node --run dev`))),
    ...["node --run=dev", "node -r ./x.cjs --run dev", "inspect --run dev"].map((tail) => `${r} --tag node ${f} false --yes ${tail}`),
    `${r} --foo node ${f} false --yes inspect --run dev`, `${r} -y node ${f} app.js --run dev`, `${r} node ${f} scripts/x.mjs --run dev`])));
});
