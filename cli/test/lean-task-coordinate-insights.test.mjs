import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3062 slice 2: references/insights.md puts what one event needs (the writer, the envelope, the kinds, "Stops, waits and
// asks" and where a record lands) before a stop line. Refusals, harvest and landing, the run line and the cost, usage and
// size records read on. A shorter first read must not lose a common field, an ask field, a destination or a later section.
const SOURCE = ".agents/skills/coordinate/references/insights.md";
const COPY = ".claude/skills/coordinate/references/insights.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain eada98c9), which a coordinator recording a wait had to read in full.
const BEFORE_BYTES = 17198;
const STOP = /^\*\*Recording one event\?\*\* Stop here\. Below: refusals, harvest and landing, the run line, cost, usage and size, examples, the weekly report\.$/m;

const text = read(SOURCE);
const stop = text.match(STOP);
const cut = stop ? stop.index + stop[0].length : -1;
const first = text.slice(0, cut);
const rest = text.slice(cut);
const section = (doc, name) => {
  const i = doc.indexOf(`\n## ${name}\n`);
  assert.ok(i >= 0, `no "## ${name}"`);
  const j = doc.indexOf("\n## ", i + 1);
  return doc.slice(i, j < 0 ? doc.length : j);
};

test("AC-1913112-1: WHEN recording a wait during a sweep THEN the common fields, the ask fields and the destination are in the first read", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "insights.md has the stop line");
  // The route is named before the first section, so the reader knows where to stop.
  assert.ok(first.indexOf("**Recording one event, such as a wait?** Read to the stop line.") < first.indexOf("\n## "));
  // The writer and its exits.
  assert.match(first, /node \.agents\/skills\/coordinate\/scripts\/insights\.mjs write <kind> key=value \.\.\./);
  assert.match(first, /Exit 2 names the bad field and writes nothing\. Exit 1 is any other failed write\. Never make up a value: leave it out\./);
  // Common fields: the whole envelope, the profile's model switch, and the text and number rules.
  const envelope = section(first, "The envelope (every kind)");
  for (const f of ["`v` (1)", "`kind`", "`at`", "`issue`", "`pr`", "`sha` (40 hex or null)", "`job`", "`tool`", "`model`", "`effort`", "`model_from`"]) {
    assert.ok(envelope.includes(f), `the envelope names ${f}`);
  }
  assert.match(envelope, /Never write the one the routing table asked for\./);
  assert.match(envelope, /sets `\[insights\] model = "unknown"` in `docs\/profile\.toml`/);
  assert.match(envelope, /Text is capped at 200 characters\./);
  assert.match(envelope, /A `num` field \(`waited_minutes`, touch's `minutes`/);
  // Event fields: the ask row and both halves of a wait.
  assert.match(section(first, "The kinds"), /\| `ask` \| \*\*rule\*\* \(`<path>:<line>`, `hook:<event>` or `missing`\), \*\*level\*\* \(`blocker`, `decision`, `fyi`\), waited_minutes, full_should_prevent, rule_ok, title \(no control characters\), answered \(the first ask's file name; needs waited_minutes\)\./);
  const waits = section(first, "Stops, waits and asks (#334)");
  assert.match(waits, /`notify\.mjs` writes the first record after it decides the ping/);
  assert.match(waits, /runs `insights\.mjs write ask answered=<the first record's file name>`\. The writer counts `waited_minutes` from the first record's `at`/);
  assert.match(waits, /It refuses a passed `waited_minutes`, a name it can't find, an answer to an answer, and a time before the ask\./);
  // Destination: the folder, who writes where, the size cap and the file name.
  assert.match(first, /in `docs\/insights\/<UTC yyyy-mm-dd>\/`, committed with the work/);
  const lands = section(first, "Where each lands");
  assert.match(lands, /\*\*A builder\*\* writes its own records on its branch/);
  assert.match(lands, /\*\*A reviewer\*\* commits nothing: it runs `line`/);
  assert.match(lands, /\*\*The coordinator\*\* writes the rest in its own checkout of main\. A record file is the writer's exact bytes, at most 16 KB\. Then see "Harvest, land and the merge step"\./);
  assert.match(section(first, "The file name"), /`<hhmm>-<kind>-<n>-<id>\.json`/);
  // Cost records are not in the first read.
  assert.doesNotMatch(first, /\n## (What a run cost|What a run used|A pull request's size)/);
  assert.doesNotMatch(first, /usage\.account_alias|pr-size\.mjs/);
  assert.ok(Buffer.byteLength(first, "utf8") < BEFORE_BYTES / 2, `the first read is under half of ${BEFORE_BYTES} B`);
});

test("AC-1913112-1: WHEN a cost, usage or size record is written THEN its sections are still whole after the stop line", () => {
  assert.match(section(rest, "What a run cost (#380)"), /\| `size` \| `coordinate` 6\.1\.1: `pr-size\.mjs --record`/);
  assert.match(section(rest, "What a run cost (#380)"), /the writer refuses them \(decision 1098-1\)\. So does an old record of kind `usage`\./);
  assert.match(section(rest, "What a run used (#2079)"), /\*\*Nothing in the kit reads it to stop, slow, pace, switch accounts or report a limit\*\*/);
  assert.match(section(rest, "What a run used (#2079)"), /A count the tool didn't report is `null`, never estimated\./);
  assert.match(section(rest, "A pull request's size (#427)"), /A size-check record is the coordinator's own count, not a review run/);
  // The kinds table still points to them by name.
  for (const name of ["What a run used", "What a run cost", "A pull request's size"]) assert.ok(first.includes(`"${name}"`), `the kinds table names "${name}"`);
});

test("AC-1913112-1: WHEN the coordinator lands or merges THEN harvest, land, the merge step and the #749 refusals are reachable and whole", () => {
  const refuse = section(rest, "What `write` and `line` refuse");
  assert.match(refuse, /`write` and `line` refuse three more things a record file on main may still hold \(#749\)/);
  assert.match(refuse, /Pass the full 40-character sha and the pull request's number, and run it again\./);
  const harvest = section(rest, "Harvest, land and the merge step");
  assert.match(harvest, /After each merge, `insights\.mjs harvest --pr <n> --repo <owner>\/<repo>` saves the reviewers' lines/);
  assert.match(harvest, /It trusts the numeric user ID, never the login alone/);
  assert.match(harvest, /A `check` line is kept only from a comment that reports the run \(#441\)/);
  assert.match(harvest, /`insights\.mjs land` holds the records until 12 are pending or the oldest is 90 minutes old/);
  assert.match(harvest, /`insights\.mjs has-records --pr <n> --sha <sha>`/);
  assert.match(harvest, /`insights\.mjs has-records --issue <n> --sha <sha>`/);
  assert.match(harvest, /Never write a missing record by hand: re-run the job that makes it\./);
  // The check row's pointer leads to that section.
  assert.match(section(first, "The kinds"), /harvest keeps it only under the rule in "Harvest, land and the merge step" \(#441\)/);
});

test("AC-1913112-1: WHEN the file is reordered THEN every section and example it had before survives", () => {
  const headings = [
    "The envelope (every kind)", "The kinds", "Stops, waits and asks (#334)", "Where each lands", "The file name",
    "Which model did which job (#129)", "What a run cost (#380)", "What a run used (#2079)", "A pull request's size (#427)",
    "One example per kind", "Weekly report",
  ];
  for (const h of headings) assert.ok(text.includes(`\n## ${h}\n`), `insights.md still has "## ${h}"`);
  assert.match(text, /^# Insights records$/m);
  const examples = section(rest, "One example per kind");
  for (const kind of ["job", "check", "review", "fix-round", "ask", "touch", "merge", "rollback", "block", "gate", "note"]) {
    assert.match(examples, new RegExp(`^insights\\.mjs (write|line) ${kind} `, "m"), `an example for ${kind}`);
  }
  assert.match(section(rest, "Weekly report"), /`node \.agents\/skills\/coordinate\/scripts\/insights-week\.mjs --skip <week>`/);
});
