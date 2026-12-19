// #2621 (and #2685, below): ask keeps a short "Setup step for you" trigger inline and loads the full template from
// references/setup-step.md only when the person must complete a step outside the repo. The test installs the kit a
// person gets and resolves both paths through the entry file's References table, in both installed mirrors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { exists, safeEnv, tmp } from "./helpers.mjs";

const CLI = fileURLToPath(new URL("../../plugin/cli/bin/cli.mjs", import.meta.url));
const MIRRORS = [".agents/skills", ".claude/skills"];
// The entry file's UTF-8 bytes on aimain before #2621 (5164c5c7), the same on both mirrors.
const BYTES_BEFORE = 30490;
const REF = "references/setup-step.md";

// The acceptance fixture: what each reply resolves to.
const FIXTURE = [
  { case: "ordinary progress reply", external: false, loads: [] },
  { case: "the person must complete an external step", external: true, loads: [REF] },
];

// The full template and its rules, in order: one-action steps, success signal, recovery and the private input route.
const TEMPLATE = [
  "Setup step for you · <what, in under 8 words> · about <N> minutes",
  "1. Open <exact link, to the page itself, not the home page>.",
  "2. Click <exact button or menu name>.",
  "4. Paste it into <exact file or prompt>. Never into this chat.",
  "When it worked: <what they'll see",
  "Stuck? <the one most likely problem and its fix>.",
  "Numbered steps, one action each.",
  "For a secret value, follow the `secrets` skill's checklist.",
  "**A key?** Do every step you can first",
];

// What every reply keeps inline: the trigger and the unconditional private input duty.
const INLINE = [
  "## Setup step for you",
  "Must the person act outside the repo?",
  "load `references/setup-step.md` now",
  "A secret value never goes into chat",
  'the "Setup step for you" when the person must act outside the repo',
];

/** The References table rows of an entry file, as [path, load when]. */
function references(entry) {
  const table = entry.slice(entry.indexOf("\n## References"));
  return [...table.matchAll(/^\| `([^`]+)` \| ([^|]+) \|$/gm)].map((m) => [m[1], m[2].trim()]);
}

/** The instructions a reply resolves to: the entry file plus each indexed file whose row is for an external step. */
function resolve(dir, root, external) {
  const entry = readFileSync(`${dir}/${root}/ask/SKILL.md`, "utf8");
  const rows = references(entry).filter(([, when]) => when.startsWith("The person must complete a step outside the repo"));
  const loads = external ? rows.map(([path]) => path) : [];
  for (const [path] of rows) assert.ok(exists(dir, `${root}/ask/${path}`), `${root}/ask indexes ${path}, which is installed`);
  const text = [entry, ...loads.map((path) => readFileSync(`${dir}/${root}/ask/${path}`, "utf8"))].join("\n");
  return { entry, loads, text };
}

test("AC-2621-1: WHEN the installed ask entry is inspected for an ordinary progress reply and for an external step THEN only the latter loads the full Setup step for you instructions from a working reference", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of MIRRORS) {
    for (const c of FIXTURE) {
      const { entry, loads, text } = resolve(dir, root, c.external);
      assert.deepEqual(loads, c.loads, `${root} · ${c.case}: the indexed files it loads`);
      for (const line of INLINE) assert.ok(entry.includes(line), `${root} · ${c.case}: the entry keeps ${line}`);
      // A second inline copy left in the entry file would reach every progress reply too.
      for (const line of TEMPLATE) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
      if (!c.external) continue;
      let at = -1;
      for (const line of TEMPLATE) {
        const next = text.indexOf(line, at + 1);
        assert.ok(next > at, `${root} · ${c.case}: ${line} is there, in order`);
        at = next;
      }
    }
    const entry = readFileSync(`${dir}/${root}/ask/SKILL.md`, "utf8");
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < BYTES_BEFORE, `${root}/ask/SKILL.md is smaller: ${BYTES_BEFORE} bytes before, ${after} after`);
  }
});

// #2685: ask keeps a short "Replies" trigger inline and loads the full reply procedure from references/replies.md
// only when a reply to an ask comes in. A new outgoing notification never loads it.
const REPLIES_BYTES_BEFORE = 30662; // the entry file on aimain before #2685 (f32aa995), the same on both mirrors
const REPLIES_REF = "references/replies.md";
const REPLIES_FIXTURE = [
  { case: "a new outgoing notification", incoming: false, loads: [] },
  { case: "handling an incoming reply", incoming: true, loads: [REPLIES_REF] },
];

// The full procedure, in order: identity, the revision check, recording the decision and picking the work back up.
const PROCEDURE = [
  "The person answers in the thread, or on the issue from an approved account of their own.",
  'Record a relay decision as "AI pick, not reviewed" with a link to the relay comment, never as originator "person".',
  "Read replies through `node .agents/skills/ask/scripts/trust.mjs --issue <n>` (#925).",
  "skip comments that start with an agent headline",
  "check it answers the ask's current revision. A login alone proves nothing: sessions share one;",
  "relay=<comment-id>",
  "add `Reply: <link to the answer>` under the ask;",
  "write it down as `docs/decisions/<issue>-<n>.md`;",
  "remove `needs-human`;",
  "Only an answer that names it clears the ask: with no ID, or another revision's, the ask stays open (#1438);",
  "insights.mjs write ask answered=<the ask record's file name>",
  "pick the work back up.",
];

// What every path keeps inline: the trigger, the owner-only limits and the outgoing steps.
const REPLIES_INLINE = [
  "## Replies",
  "A reply to an ask came in? Load `references/replies.md` now",
  "relay App can answer ordinary decisions only",
  "Passwords, tokens, codes and money stay with the owner",
  "a relay never authorizes always-stop items or lifts rule 16 gates",
  "**Mint the ID before you send anything:**",
  "2. **Comment the message**",
  "3. **Ping and record it:**",
  "4. **Waiting on you.**",
];

test("AC-2685-1: WHEN the installed ask instructions are followed for a new outgoing notification and for handling an incoming reply THEN only the latter path loads the full reference and both paths retain their required steps", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of MIRRORS) {
    const entry = readFileSync(`${dir}/${root}/ask/SKILL.md`, "utf8");
    const rows = references(entry).filter(([, when]) => when.startsWith("A reply to an ask comes in"));
    assert.deepEqual(rows.map(([path]) => path), [REPLIES_REF], `${root}: the References table indexes the reply procedure once`);
    assert.ok(exists(dir, `${root}/ask/${REPLIES_REF}`), `${root}/ask indexes ${REPLIES_REF}, which is installed`);
    for (const c of REPLIES_FIXTURE) {
      const loads = c.incoming ? rows.map(([path]) => path) : [];
      assert.deepEqual(loads, c.loads, `${root} · ${c.case}: the indexed files it loads`);
      for (const line of REPLIES_INLINE) assert.ok(entry.includes(line), `${root} · ${c.case}: the entry keeps ${line}`);
      // A second inline copy left in the entry file would reach every outgoing notification too.
      for (const line of PROCEDURE) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
      if (!c.incoming) continue;
      const text = [entry, ...loads.map((path) => readFileSync(`${dir}/${root}/ask/${path}`, "utf8"))].join("\n");
      let at = -1;
      for (const line of PROCEDURE) {
        const next = text.indexOf(line, at + 1);
        assert.ok(next > at, `${root} · ${c.case}: ${line} is there, in order`);
        at = next;
      }
    }
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < REPLIES_BYTES_BEFORE, `${root}/ask/SKILL.md is smaller: ${REPLIES_BYTES_BEFORE} bytes before, ${after} after`);
  }
});

// #2743 slice 4: ask keeps the "A job the owner asks for" trigger and its mandatory gates inline and loads the ledger
// command examples and retry details from references/ledger.md only when registering asks or resuming a retry.
const LEDGER_BYTES_BEFORE = 29210; // the entry file on aimain before #2743 slice 4 (d595d40), the same on both mirrors
const LEDGER_SECTION_BYTES_BEFORE = 1766; // the "A job the owner asks for" section's UTF-8 bytes before the move
const LEDGER_REF = "references/ledger.md";
const LEDGER_FIXTURE = [
  { case: "an ordinary progress reply", registering: false, loads: [] },
  { case: "registering a new job or resuming an authorised retry", registering: true, loads: [LEDGER_REF] },
];

// The moved walkthrough, in order: the before-acknowledgement gate, independent IDs, the example, retry identity,
// recovery and standing rows. Every line here is unique to the reference.
const LEDGER_DETAILS = [
  "Do this before acknowledging the owner message or starting its work.",
  "Use the stable source event ID and one entry per ask, each with its own expected proof and deadline.",
  '{"source":"chat/42","asks":[{"job":"Build #8","owner":"lane-a"',
  "On failure show the ledger error, acknowledge nothing and launch nothing.",
  "Each ask keeps its own ID. Use each ID separately for dispatch and proof-based closure",
  "A retry authorisation goes to the existing ID with the `retry` command in `coordinate` step 4.",
  "never change the source to replay a message",
  "ledger.mjs list --project <project> --json",
  'Include `"every":4,"proof":"commit:main"`',
  'ledger.mjs withdraw <id> --project <project> --words "<the owner\'s words>"',
];

// What every read keeps inline: the trigger, the register command and the gates that hold on every owner message.
const LEDGER_INLINE = [
  "## A job the owner asks for",
  "**Before acknowledging an owner message or starting its work**",
  "ledger.mjs register --project <project>",
  "one entry per ask",
  "A retry authorisation keeps its existing ID: never register it as a new ask.",
  "Load `references/ledger.md` now",
  "Only exit 0 with one ID per ask allows acknowledgement.",
  "Never call the job started without its alive proof, or done without its proof.",
];

/** One "## " section of an entry file, heading included, up to the next "## " heading. */
function section(entry, heading) {
  const start = entry.indexOf(`\n## ${heading}\n`) + 1;
  const end = entry.indexOf("\n## ", start + 1);
  return entry.slice(start, end + 1);
}

test("AC-12182019-1/2: WHEN the installed ask entry is read without registering a job and while registering one or resuming a retry THEN only the latter loads the ledger walkthrough, which keeps the before-acknowledgement gate, independent IDs and retry identity", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of MIRRORS) {
    const entry = readFileSync(`${dir}/${root}/ask/SKILL.md`, "utf8");
    const rows = references(entry).filter(([, when]) => when.startsWith("You register the asks in an owner message"));
    assert.deepEqual(rows.map(([path]) => path), [LEDGER_REF], `${root}: the References table indexes the ledger walkthrough once`);
    assert.ok(exists(dir, `${root}/ask/${LEDGER_REF}`), `${root}/ask indexes ${LEDGER_REF}, which is installed`);
    for (const c of LEDGER_FIXTURE) {
      const loads = c.registering ? rows.map(([path]) => path) : [];
      assert.deepEqual(loads, c.loads, `${root} · ${c.case}: the indexed files it loads`);
      for (const line of LEDGER_INLINE) assert.ok(entry.includes(line), `${root} · ${c.case}: the entry keeps ${line}`);
      // A second inline copy left in the entry file would reach every ordinary reply too.
      for (const line of LEDGER_DETAILS) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
      if (!c.registering) continue;
      const text = [entry, ...loads.map((path) => readFileSync(`${dir}/${root}/ask/${path}`, "utf8"))].join("\n");
      let at = -1;
      for (const line of LEDGER_DETAILS) {
        const next = text.indexOf(line, at + 1);
        assert.ok(next > at, `${root} · ${c.case}: ${line} is there, in order`);
        at = next;
      }
    }
    const sectionAfter = Buffer.byteLength(section(entry, "A job the owner asks for"), "utf8");
    assert.ok(sectionAfter < LEDGER_SECTION_BYTES_BEFORE, `${root}: the section is smaller: ${LEDGER_SECTION_BYTES_BEFORE} bytes before, ${sectionAfter} after`);
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < LEDGER_BYTES_BEFORE, `${root}/ask/SKILL.md is smaller: ${LEDGER_BYTES_BEFORE} bytes before, ${after} after`);
  }
});

// #2736 (slice 5): ask keeps when to notify, the critical exception and the notify command inline, and loads the
// delivery settings (presence, quiet hours, batch window, ping levels) from references/notifications.md only when a
// caller must explain a held or missing notification. An ordinary owner question never loads it.
const NOTIFY_BYTES_BEFORE = 29210; // the entry file on aimain before #2736 (b720cc84), the same on both mirrors
const NOTIFY_REF = "references/notifications.md";
const NOTIFY_FIXTURE = [
  { case: "an ordinary owner question", explain: false, loads: [] },
  { case: "explaining a held or missing notification", explain: true, loads: [NOTIFY_REF] },
];

// The settings and the troubleshooting steps, in order: presence, quiet hours, batch, ping level, where, cloud threads.
const SETTINGS = [
  "| **Presence `away`** |",
  "Only `--critical` pings. Everything else is held for `/back`.",
  '| **Quiet hours** | `[notify] quiet_hours = "22:00-07:00"`',
  "| **Batch window** | `[notify] batch_minutes` (default 30)",
  "or on `--flush`, which the coordinator runs every sweep.",
  "| **Ping level** |",
  "`decisions` pings blockers and batched decisions, `blockers` pings blockers only, `critical` pings only critical ones.",
  "plus the phone if `NTFY_TOPIC` is set",
  "| **No home folder** | A cloud thread | It does nothing, quietly.",
  "## Explaining a held or missing ping",
  "`held` is presence or quiet hours, `batched` is the batch window, and `recorded` is an FYI or the ping level",
  "Never resend with `--critical` to force it through",
];

// What every path keeps inline: when to notify, the critical exceptions, the notify command and the trigger.
const NOTIFY_INLINE = [
  "## The three levels",
  "| 🛑 **Blocker** |",
  "The ping is batched: at most one every `batch_minutes`",
  "**Critical** means production is down or there's a security hole someone could use right now.",
  "Add `--critical` for those, and only those.",
  "An always-stop 🛑 is sent once with `node .claude/hooks/notify.mjs --level blocker`",
  "3. **Ping and record it:**",
  "node .claude/hooks/notify.mjs --level decision --id <ask-id>",
  "## Held or missing pings",
  "Load `references/notifications.md` now",
  "Only `--critical` gets through while the person is away or in quiet hours.",
];

test("AC-12181910-1/2: WHEN a caller must explain a held or missing notification THEN the installed ask points to the notification settings, and an ordinary owner question keeps when to notify, the critical exceptions and the notify command without the settings detail", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of MIRRORS) {
    const entry = readFileSync(`${dir}/${root}/ask/SKILL.md`, "utf8");
    const rows = references(entry).filter(([, when]) => when.startsWith("A ping was held, batched or recorded, or never arrived"));
    assert.deepEqual(rows.map(([path]) => path), [NOTIFY_REF], `${root}: the References table indexes the notification settings once`);
    assert.ok(exists(dir, `${root}/ask/${NOTIFY_REF}`), `${root}/ask indexes ${NOTIFY_REF}, which is installed`);
    for (const c of NOTIFY_FIXTURE) {
      const loads = c.explain ? rows.map(([path]) => path) : [];
      assert.deepEqual(loads, c.loads, `${root} · ${c.case}: the indexed files it loads`);
      for (const line of NOTIFY_INLINE) assert.ok(entry.includes(line), `${root} · ${c.case}: the entry keeps ${line}`);
      // The old inline walkthrough would reach every owner question too.
      for (const line of SETTINGS) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
      assert.ok(!entry.includes("## What notify.mjs honours"), `${root}: the old settings section is gone from the entry`);
      if (!c.explain) continue;
      const text = [entry, ...loads.map((path) => readFileSync(`${dir}/${root}/ask/${path}`, "utf8"))].join("\n");
      let at = -1;
      for (const line of SETTINGS) {
        const next = text.indexOf(line, at + 1);
        assert.ok(next > at, `${root} · ${c.case}: ${line} is there, in order`);
        at = next;
      }
    }
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < NOTIFY_BYTES_BEFORE, `${root}/ask/SKILL.md is smaller: ${NOTIFY_BYTES_BEFORE} bytes before, ${after} after`);
  }
});

// #2678: ask keeps a short "Short on memory, disk or CPU" trigger in "Try before you block", with the never-ask rule,
// the ownership limit, the bounded wait and the paid-step check, and loads the six-rung ladder from
// references/resources.md only when the machine is short on resources. An ordinary decision never loads it.
const RESOURCES_BYTES_BEFORE = 27786; // the entry file on aimain before #2678 (80d01f00), the same on both mirrors
const RESOURCES_REF = "references/resources.md";
const RESOURCES_FIXTURE = [
  { case: "an ordinary decision with adequate resources", short: false, loads: [] },
  { case: "the machine is short on memory, disk or CPU", short: true, loads: [RESOURCES_REF] },
];

// The ladder, in order: each rung and the lines that bound it. Every line here is unique to the reference.
const LADDER = [
  "1. **Stop your own leftovers.** `node .agents/skills/ask/scripts/procs.mjs list --mine`, then `procs.mjs stop <id>`",
  "Never stop a running builder, a strongest-tier run (see \"A running job\") or the person's dev server.",
  "Never `stop all`, `stop mine`, `pkill` or `kill <pid>`.",
  "`procs.mjs stop worktrees --in <folder>`",
  "2. **Run less at once.** One builder in flight.",
  "3. **Make each step smaller.** One test worker (`vitest run --maxWorkers=1`",
  "4. **Lower your own floor**",
  "never guessed. A floor you set yourself is never a reason to wait.",
  "5. **Split the work.**",
  "6. **Only then wait,** with a timer and a try limit (rule 15)",
  "The wait sends one ℹ️ FYI with the reason and the retry time, never a question.",
];

// What every path keeps inline: the trigger, never asking the person, ownership, the bounded wait and the paid step.
const RESOURCES_INLINE = [
  "## Try before you block",
  "**Short on memory, disk or CPU** is never the person's to fix and never a reason to stop.",
  "Never ask the person to free memory, disk or CPU.",
  "never touch a process this session didn't start.",
  "Load `references/resources.md` now and climb its six-rung ladder yourself, on every automation level",
  "Stop only your own leftovers, one by one.",
  "Wait only last, with a timer and a try limit (rule 15)",
  "On Full, nothing on this ladder asks. Below Full, say what you did in one ℹ️ FYI.",
  "Paying is the only reason to ask (a bigger machine, a paid runner): it is a paid step, on the always-stop list.",
];

test("AC-2678-1: WHEN the installed ask instructions are followed for an ordinary decision with adequate resources and for resource pressure THEN only the latter path loads the full reference and both paths retain their required steps", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of MIRRORS) {
    const entry = readFileSync(`${dir}/${root}/ask/SKILL.md`, "utf8");
    const rows = references(entry).filter(([, when]) => when.startsWith("The machine is short on memory, disk or CPU"));
    assert.deepEqual(rows.map(([path]) => path), [RESOURCES_REF], `${root}: the References table indexes the resource ladder once`);
    assert.ok(exists(dir, `${root}/ask/${RESOURCES_REF}`), `${root}/ask indexes ${RESOURCES_REF}, which is installed`);
    const tryFirst = section(entry, "Try before you block");
    for (const c of RESOURCES_FIXTURE) {
      const loads = c.short ? rows.map(([path]) => path) : [];
      assert.deepEqual(loads, c.loads, `${root} · ${c.case}: the indexed files it loads`);
      for (const line of RESOURCES_INLINE) assert.ok(tryFirst.includes(line), `${root} · ${c.case}: "Try before you block" keeps ${line}`);
      // A second inline copy left in the entry file would reach every ordinary decision too.
      for (const line of LADDER) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
      if (!c.short) continue;
      const text = [entry, ...loads.map((path) => readFileSync(`${dir}/${root}/ask/${path}`, "utf8"))].join("\n");
      let at = -1;
      for (const line of LADDER) {
        const next = text.indexOf(line, at + 1);
        assert.ok(next > at, `${root} · ${c.case}: ${line} is there, in order`);
        at = next;
      }
    }
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < RESOURCES_BYTES_BEFORE, `${root}/ask/SKILL.md is smaller: ${RESOURCES_BYTES_BEFORE} bytes before, ${after} after`);
  }
});

// #2741 (slice 2): ask keeps a short "A check only the person can run" trigger inline, with the ask-last rule, the
// exact sha and the stale-ask limit, and loads the full walkthrough (each level, a worked example) from
// references/owner-check.md only when a check needs what only the person has. A routine ask never loads it.
const OWNER_BYTES_BEFORE = 28824; // the entry file on aimain before #2741 slice 2 (0da6df02), the same on both mirrors
const OWNER_REF = "references/owner-check.md";
const OWNER_FIXTURE = [
  { case: "a routine ask", hardware: false, loads: [] },
  { case: "a check needs hardware the worker can't reach", hardware: true, loads: [OWNER_REF] },
];

// The full walkthrough, in order: ask last, the exact sha, the repeat-request limit, each level and the example.
const WALKTHROUGH = [
  "Only after every review pass is green and the head is checked on main merged in (`coordinate`, step 7).",
  "**Name the exact sha:** `Try <check> on <sha>`.",
  "**A new commit makes the ask stale.**",
  "Don't ask again until the head stops moving: one ask per settled head, never one per push.",
  "**Below Full:** one ⏳ decision",
  "**On Full:** nothing waits on it (decision 263-1).",
  "put the check, with the merged sha, in the next ℹ️ FYI. A failure the person reports is a bug issue.",
  "Pull request #41 adds a systemd unit.",
  "The ask on `e4f5a6b` is stale. Wait until the head stops moving, then ask once on `0c9d8e7`.",
];

// What every path keeps inline: the trigger and the mandatory ask-last, exact-sha and stale-ask rules.
const OWNER_INLINE = [
  "## A check only the person can run",
  "A check needs real hardware, an init system or a device the sandbox can't run? Load `references/owner-check.md` now",
  "**Ask last, once**, on the exact sha.",
  "A new commit makes the ask stale: don't ask again until the head stops moving.",
];

test("AC-12182007-1/2: WHEN a check requires hardware the worker can't access THEN the installed ask routes to the owner-check reference with the ask-last rule, exact revision and repeat-request limit, and a routine ask reads a smaller entry without the walkthrough", () => {
  const dir = tmp();
  const r = spawnSync(process.execPath, [CLI, "init", dir], { encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 0, r.stderr);
  for (const root of MIRRORS) {
    const entry = readFileSync(`${dir}/${root}/ask/SKILL.md`, "utf8");
    const rows = references(entry).filter(([, when]) => when.startsWith("A check needs what only the person has"));
    assert.deepEqual(rows.map(([path]) => path), [OWNER_REF], `${root}: the References table indexes the owner check once`);
    assert.ok(exists(dir, `${root}/ask/${OWNER_REF}`), `${root}/ask indexes ${OWNER_REF}, which is installed`);
    for (const c of OWNER_FIXTURE) {
      const loads = c.hardware ? rows.map(([path]) => path) : [];
      assert.deepEqual(loads, c.loads, `${root} · ${c.case}: the indexed files it loads`);
      for (const line of OWNER_INLINE) assert.ok(entry.includes(line), `${root} · ${c.case}: the entry keeps ${line}`);
      // A second inline copy left in the entry file would reach every routine ask too.
      for (const line of WALKTHROUGH) assert.ok(!entry.includes(line), `${root}: ${line} is not in the entry file`);
      if (!c.hardware) continue;
      const text = [entry, ...loads.map((path) => readFileSync(`${dir}/${root}/ask/${path}`, "utf8"))].join("\n");
      let at = -1;
      for (const line of WALKTHROUGH) {
        const next = text.indexOf(line, at + 1);
        assert.ok(next > at, `${root} · ${c.case}: ${line} is there, in order`);
        at = next;
      }
    }
    const after = Buffer.byteLength(entry, "utf8");
    assert.ok(after < OWNER_BYTES_BEFORE, `${root}/ask/SKILL.md is smaller: ${OWNER_BYTES_BEFORE} bytes before, ${after} after`);
  }
});
