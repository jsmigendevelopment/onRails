// Tests for #1961 (security blocker round 3 on PR #1963): where bash may split the words otherwise than the guard's shell reader
// does, the node --run scan reads every later word past, so `--run dev` stays blocked. #1961's other tests are in
// procs-guard-node-run-scan.test.mjs, which is at the 300 lines AC-156-5 allows a procs test file and keeps its lines as they are,
// so the helpers these need are repeated here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { longRunning } from "../src/procs-stop.mjs";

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
  for (const command of ["node --no-warnings 2>>x app.js --run dev", "node --no-warnings <<x app.js --run dev"]) assert.equal(verdict(command), null, command);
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
  for (const command of ["node --no-warnings <<< 'x' app.js --run dev", "node --no-warnings <<< \"x\" app.js --run dev", "node --no-warnings 2> 'y' app.js --run dev"]) {
    assert.equal(verdict(command), null, command);
  }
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
  for (const command of ["node --no-warnings &>y app.js --run dev", "bash -c 'node --no-warnings &>y app.js --run dev'"]) assert.equal(verdict(command), null, command);
});

// Where bash may read a segment otherwise than the reader, it may end the command after the file the scan stops at, or skip other
// lines, and run `node --run dev` as another command: a backslash before a CRLF after a redirect, `$'\''` in a redirect's target, and a
// here-doc end marker holding `>`. From such a segment on, the scan reads every word past. This round's self-attack found these.
test("#1961 threat 2: a segment the reader isn't sure of never hides a later command (`node --no-warnings x 2>\\<CRLF>node --run dev` stays blocked)", () => {
  blocksEverywhere(NO_VALUE_FLAGS.flatMap((f) => [`node ${f} x 2>\\\r\nnode --run dev`, `node ${f} x 2>$'\\'' & node --run dev ; : \\' --run dev`,
    `node ${f} x <<y>z --run dev\ny\nnode --run dev`, `node ${f} x '<'&node --run dev`]));
});
