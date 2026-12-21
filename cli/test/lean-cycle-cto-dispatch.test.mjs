import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3908 slice 2: when an `ALARM #<n>` line names a waiting research question, the sweeper reads cto-dispatch.md up to
// its end-of-diagnosis stop line. That read is shorter on both hosts, and it still holds the one FYI, the wait for an
// edit after a failed run and the instruction never to launch a run another way.
const HOSTS = [".agents", ".claude"];
const REF = "skills/research/references/cto-dispatch.md";
const read = (host) => readFileSync(new URL(`../../${host}/${REF}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const bytes = (s) => Buffer.byteLength(s, "utf8");
const STOP = /^\*\*End of diagnosis\.\*\* Setup reads on\.$/m;
// Measured on aimain fcdf5ec8, the same in both copies: the alarm read (heading through the stop line) and the file.
const BEFORE_ALARM_READ = 970;
const BEFORE_FILE = 1562;

/** What a sweeper handling an alarm reads: the file from the top through the stop line. */
function alarmRead(text) {
  const stop = text.match(STOP);
  assert.ok(stop, "cto-dispatch.md keeps its end-of-diagnosis stop line");
  return text.slice(0, stop.index + stop[0].length);
}

test("AC-12282110-2: WHEN an alarm names a question on either host THEN the copies match and the read is shorter", () => {
  const [source, copy] = HOSTS.map(read);
  assert.equal(copy, source, `.claude/${REF} is an identical copy of .agents/${REF}`);
  for (const host of HOSTS) {
    const text = read(host);
    const first = alarmRead(text);
    assert.ok(bytes(first) < BEFORE_ALARM_READ, `${host}: the alarm read is ${bytes(first)} B, under ${BEFORE_ALARM_READ} B`);
    assert.ok(bytes(text) < BEFORE_FILE, `${host}: the file is ${bytes(text)} B, under ${BEFORE_FILE} B`);
  }
});

test("AC-12282110-2: WHEN an alarm names a question THEN the shorter read keeps the one FYI, the wait for an edit and no relaunch", () => {
  for (const host of HOSTS) {
    const first = alarmRead(read(host));
    // The alarm: one FYI through ask, then keep sweeping.
    assert.match(first, /\*\*An `ALARM #<n>` line\*\* \(exit 1\): a question waited 30 minutes with no run\. Send one ℹ️ FYI through `ask` naming it, and keep sweeping\./, `${host}: one FYI`);
    assert.equal(first.match(/FYI/g).length, 1, `${host}: exactly one FYI is sent`);
    // A failed run is not retried: it waits for an edit, which makes a new revision.
    assert.match(first, /an edit to the question makes a new revision, and the next sweep answers it again\. A failed run waits for an edit\./, `${host}: wait for an edit`);
    // No relaunch: the sweep is the only launcher, and a stopped run is checked, never restarted.
    assert.match(first, /`coordinate`[^\n]*`research` issues that carry a `Library checked:` line[^\n]*`scripts\/research-dispatch\.mjs sweep --repo <owner>\/<repo>`/, `${host}: the launcher`);
    assert.match(first, /It is the only launcher: never start a run for such an issue another way, and never call its `run` yourself\./, `${host}: no relaunch`);
    assert.match(first, /\*\*A run commented that it stopped\?\*\* Check "Set up once" below\. Start no run\./, `${host}: a stopped run starts no run`);
    // Setup stays after the stop line.
    assert.doesNotMatch(first, /planner =|Public recommendation/, `${host}: no setup in the alarm read`);
  }
});
