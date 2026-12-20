import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";
import { observe } from "../../.agents/skills/ask/scripts/observe-asks.mjs";

// #3063 slice 2: an agent replays the open needs-human items without contacting anyone. It reads ask's entry, whose
// reference table loads references/exceptions.md, then follows "Observe the open items". A shorter reference must not
// lose a fact, a disposition, a next action or the rule that observation sends nothing. The owner-request steps in
// the same file are the alternate route and must keep every step and destination.
const SOURCE = ".agents/skills/ask/references/exceptions.md";
const COPY = ".claude/skills/ask/references/exceptions.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole reference on 42d8d9313 and on aimain 5658870f, the base of this slice.
const BEFORE_BYTES = 3773;
const script = fileURLToPath(new URL("../../.agents/skills/ask/scripts/observe-asks.mjs", import.meta.url));

const text = read(SOURCE);
const entry = read(".agents/skills/ask/SKILL.md");
const section = (name) => {
  const part = text.split(`\n## ${name}\n`)[1];
  assert.ok(part, `exceptions.md has the "${name}" section`);
  return part.split("\n## ")[0];
};
const observation = section("Observe the open items");
const ROUTING = ["channel", "identity", "needsMachine", "privileged", "crossApp", "protectedChange"];

test("AC-1913122-1: WHEN classifying outstanding asks in observation mode THEN the entry routes to the reference, which says observation sends nothing", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.match(entry, /^\| `references\/exceptions\.md` \| You are about to send an owner request or replay open `needs-human` items without contacting anyone\. \|$/m);
  assert.match(observation, /Observation sends nothing and grants no permission\./);
  assert.match(observation, /Run `node \.agents\/skills\/ask\/scripts\/observe-asks\.mjs --observe < snapshot\.json`/);
  assert.match(observation, /\*\*Done when\*\* each item has one disposition and a next action\./);
  // The documented command really only observes: it prints the triage and nothing else.
  const run = spawnSync(process.execPath, [script, "--observe"], {
    encoding: "utf8", env: safeEnv(), input: JSON.stringify([{ item: "local check", needsMachine: true }]),
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stderr, "");
  assert.deepEqual(JSON.parse(run.stdout), [{
    item: "local check", disposition: "route",
    nextAction: "Find a qualified machine first. Escalate only if the capability is unavailable.",
  }]);
});

test("AC-1913122-1: WHEN every fact the reference names is replayed THEN each keeps its disposition and next action", () => {
  // The worked example in the reference is valid input as written.
  const example = observation.match(/`(\[\{"item".*?\}\])`/);
  assert.ok(example, "the observation section keeps its example snapshot");
  assert.equal(observe(JSON.parse(example[1]))[0].disposition, "route");
  // Every routing fact is still named, and each one maps to its own disposition and a next action.
  const mark = observation.split("\n").find((l) => l.startsWith("- Otherwise mark one of"));
  assert.ok(mark, "the routing facts line survives");
  for (const fact of ROUTING) assert.ok(mark.includes(`\`${fact}\``), `the reference names ${fact}`);
  const rows = observe(ROUTING.map((fact) => ({ item: fact, [fact]: true })));
  assert.deepEqual(rows.map((r) => r.disposition), ["extract", "separate", "route", "setup", "integrate", "recommend"]);
  for (const r of rows) assert.ok(r.nextAction.length > 0, `${r.item} has a next action`);
  // Precedence: held, then answered, over any routing fact.
  assert.match(observation, /^- `held`, then `answered`, take precedence\.$/m);
  const [held, answered] = observe([
    { item: "paused", held: true, answered: true, channel: true },
    { item: "replied", answered: true, protectedChange: true },
  ]);
  assert.equal(held.disposition, "hold");
  assert.equal(answered.disposition, "verify");
  // restartCovered: identity items only, and it shows in the next action.
  assert.match(mark, /For an identity item, add `restartCovered` only for a proven unattended-start exception\./);
  assert.match(observe([{ item: "account", identity: true, restartCovered: true }])[0].nextAction, /Unattended start is already covered\./);
  assert.throws(() => observe([{ item: "machine", needsMachine: true, restartCovered: true }]));
});

test("AC-1913122-1: WHEN the reference is trimmed THEN the owner-request route keeps its steps and destinations", () => {
  const steps = [
    "1. Check the current reply and hold first.",
    "2. The PM handles ordinary choices;",
    "3. From the project root, import `prepare` from `.agents/skills/ask/scripts/ask-preflight.mjs`.",
    "4. Follow the result's `nextAction`.",
  ];
  let at = 0;
  for (const s of steps) {
    const i = text.indexOf(s, at);
    assert.ok(i >= 0, `the owner-request route keeps, in order: ${s}`);
    at = i + s.length;
  }
  assert.ok(text.indexOf(steps[3]) < text.indexOf("\n## Observe the open items\n"), "owner requests come before observation");
  for (const rule of [
    "never retry it", "family coordinator", "cross-app operations", "Only then set `prepared`.",
    "Never execute the proposal.", "leaves the work with the PM", "send it unchanged, once, with that ID",
    "rule 16", "Bump the revision when the proposal changes.", "`references/replies.md`", "`trust.mjs`",
    "`denied`, `held`, `alwaysStop` and `critical`", "`origin/main`", "`JSON.stringify({ scope, action })`",
    "exactly `person`", "Cite `coveredBy` as in step 0.", "A person-only step stays with the person.",
    "./.agents/skills/ask/scripts/identity-profile.mjs",
  ]) assert.ok(text.includes(rule), `exceptions.md still says ${rule}`);
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `exceptions.md is under ${BEFORE_BYTES} B`);
});
