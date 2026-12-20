import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3062 slice 5: references/health.md routes a flagged repeat or no-op round to the cap, the terminal label and the
// doctor first, and stops there. The cron setup and projects.json (the check's installation) read on. A shorter
// first read must not lose the cap's three answers, the label's rules, the doctor's actions or a destination.
const SOURCE = ".agents/skills/coordinate/references/health.md";
const COPY = ".claude/skills/coordinate/references/health.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain 46bc433), which a no-op reader had to read in full.
const BEFORE_BYTES = 3819;
const STOP = /^\*\*Came from a repeat or a no-op\?\*\* Stop here\.$/m;
const ROUTE = /^\*\*`check` flagged a repeat or a no-op round\?\*\* Read the cap, the label and the doctor below, then stop\. Setting up or reading the check itself\? Skip to "The check"\.$/m;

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

test("AC-1913115-1: WHEN the health output flags a repeated no-op THEN the cap, terminal label and action are in the first read, without installation", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "health.md has the stop line");
  assert.match(first, ROUTE);
  assert.ok(first.match(ROUTE).index < first.indexOf("\n## "), "the route comes before the first section");

  const cap = section(first, "The no-op cap");
  assert.match(cap, /A waste repeat names the PR\. Its next fix round goes through this cap\./);
  assert.match(cap, /`health\.mjs record --repo <r> --pr <n> --action fix --head <sha> --outcome noop\|changed` \(`--outcome rate-limit` for a rate-limited call\)/);
  assert.match(cap, /`health\.mjs fix-gate --repo <r> --pr <n> --head <sha>`/);
  assert.match(cap, /- `fix`: run the round\./);
  assert.match(cap, /- `review`: one round at this head found nothing\. Send the PR to review, not another fix round\./);
  assert.match(cap, /- `blocker`: two rounds found nothing\. Run no more fix rounds\. In the same step, label it: `node \.agents\/skills\/coordinate\/scripts\/blocked\.mjs --repo <r> --pr <n> --head <sha> --reason "two no-op fix rounds"`\. Then the doctor decides\./);

  const label = section(first, "The terminal label (#2429)");
  assert.match(label, /`status:blocked` is the one label the worker and the sweep agree on\./);
  assert.match(label, /posts one `Blocked @ <sha>: <reason>` comment/);
  assert.match(label, /`merge-ready\.mjs` prints `hold` and queues no fix or review, and the dispatcher starts none for a PR record with `blocked: true`\./);
  assert.match(label, /Only a new head clears it: the next sweep removes the label, prints `release`, and the PR goes back to review once\./);
  assert.match(label, /A label with no trusted `Blocked` line stays for a person\./);

  const doctor = section(first, "The doctor");
  assert.match(doctor, /Start it only when `check` exits 1 with a stuck PR: open over 24h, or labelled `needs-human`, `blocker` or `status:blocked`\. A waste repeat alone gives it nothing to do\./);
  for (const a of ["close", "owner", "decide", "merge", "fix", "review"]) assert.match(doctor, new RegExp(`^\\| \`${a}\` \\| `, "m"), `doctor action ${a}`);
  assert.match(doctor, /`gh api -X PUT repos\/<r>\/pulls\/<n>\/merge -f sha=<head>`/);
  assert.match(doctor, /`doctor\.mjs done --repo <r> --pr <n> --action <a> --head <sha> \[--replaced-by <n>\] \[--note "<decision and its source>"\] --post`\. It refuses a second comment on the same PR at the same head\./);

  // Installation stays out of the first read.
  assert.doesNotMatch(first, /cron|projects\.json|health-collect\.mjs|pgrep|interval_min/);
  const bytes = Buffer.byteLength(first, "utf8");
  assert.ok(bytes < BEFORE_BYTES, `the first read is ${bytes} B, under ${BEFORE_BYTES} B`);
});

test("AC-1913115-1: WHEN setting up or reading the check THEN the alternate route still reaches the whole check", () => {
  const check = section(rest, "The check");
  assert.match(check, /Run it from cron or a system timer on the box, outside every agent session, so it can't fail with them:/);
  assert.ok(check.includes("node .agents/skills/coordinate/scripts/health-collect.mjs && node .agents/skills/coordinate/scripts/health.mjs check"));
  assert.match(check, /over REST \(`gh api`, never GraphQL\)/);
  assert.match(check, /writes `snapshot\.json`, then `last-sweep\.json` only after trying every project\./);
  assert.match(check, /the same action on one PR 3 or more times in 2h, rate-limit hits and no-op rounds\. A repeat fails the check \(exit 1\) and names the PR; `health\.mjs waste` runs it alone;/);
  assert.match(check, /`sweep overdue` after two intervals/);
  assert.match(check, /\*\*No false calm\.\*\* A failed read prints `unknown since <time>`, never 0\./);
  assert.match(check, /`stalled` with ready work and no merge for 3h\. Processes are shown, but only a merge counts as progress\./);
  assert.match(check, /"interval_min": 10/);
  assert.match(check, /"paused_file": "\/path\/to\/paused"/);
});

test("AC-1913115-1: WHEN the file is reordered THEN every destination it named before survives", () => {
  const destinations = [
    "`ONRAILS_HEALTH_DIR`", "`~/.onrails/health`", "`snapshot.json`", "`last-sweep.json`", "`status:ready`",
    "`health.mjs waste`", "`paused_file`", "`blocked.mjs`", "`merge-ready.mjs`", "`doctor.mjs plan`",
    "`research` skill", "`needs-human`", "(#2393)", "(#2429)",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `health.md still names ${d}`);
  assert.match(text, /^# Health check and stuck-PR doctor \(#2393\)$/m);
});
