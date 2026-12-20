import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3062 slice 1: references/dispatch.md puts step 5 ("Act when something reports back") first and ends it with a stop
// line, so a coordinator handling a returning remote builder reads only step 5. The new-app check and steps 2 to 4
// (pick, claim, start) read on. A shorter first read must not lose the remote proof, any of its follow-up branches, or
// a destination the file named before.
const SOURCE = ".agents/skills/coordinate/references/dispatch.md";
const COPY = ".claude/skills/coordinate/references/dispatch.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain eada98c9), which a returning-builder reader had to read in full.
const BEFORE_BYTES = 22499;
const STOP = /^\*\*End of step 5\.\*\* Starting work reads on\.$/m;

const text = read(SOURCE);
const stop = text.match(STOP);
const cut = stop ? stop.index + stop[0].length : -1;
const first = text.slice(0, cut);
const rest = text.slice(cut);

test("AC-1913111-1: WHEN a remote builder reports success THEN the first read reaches the remote proof and its branches without new-app setup", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "dispatch.md has the step 5 stop line");
  // The opening says where a report back starts and stops.
  assert.match(first, /at step 5 when something reports back, is stuck or the machine is short\. Step 5 comes first: a report back stops at its end\./);
  assert.match(first, /^5\. \*\*Act when something reports back:\*\* a finished agent, a new pull request, or a check result\./m);
  // The required remote proof: the forge, never the exit code.
  assert.match(first, /\*\*A remote job's "ok" is no proof\*\* \(#2432\)\. After every cloud or remote job, check the forge, never its exit code\./);
  // Its follow-up branches, every one.
  assert.match(first, /A build: `node \.agents\/skills\/coordinate\/scripts\/remote-proof\.mjs build --issue <n> --repo <owner>\/<repo> --app <project>`\./);
  assert.match(first, /Exit 0 means an open pull request from `feat\/<n>-\*` exists\./);
  assert.match(first, /Exit 1 means none: the script records the job as failed, releases the claim, puts the issue back in ready and comments why\./);
  assert.match(first, /A fix round: `remote-proof\.mjs fix --pr <n> --start <head sha before the job> --repo <owner>\/<repo>`\. Exit 1 is a no-op, never a fix round\./);
  assert.match(first, /Before each remote build, `remote-proof\.mjs route --app <project>`: `local` means more than 30% of its remote builds failed proof in the last hour \(6 or more runs\), so start it in a local lane instead\./);
  assert.match(first, /Exit 2 is an API or usage error: no proof either way, so check again\./);
  // The look on a finished build still goes to the person, and the other step 5 branches stay with it.
  assert.match(first, /Pass those links to the person now and ask \*"Anything you'd change\?"\*/);
  assert.match(first, /\*\*Stuck isn't stopped\.\*\*/);
  assert.match(first, /\*\*Short on memory, disk or CPU\*\*/);
  assert.match(first, /\*\*You own the person's dev server and the fixed port\.\*\*/);
  // No new-app setup, and no pick, claim or start, before the stop line.
  assert.doesNotMatch(first, /bootstrap-check|bootstrap-receipt|ready-queue\.mjs|2\. \*\*Pick work\.\*\*|3\. \*\*Claim it\.\*\*|4\. \*\*Start one fresh builder/);
  assert.ok(Buffer.byteLength(first, "utf8") < BEFORE_BYTES / 4, `the first read is under a quarter of ${BEFORE_BYTES} B`);
});

test("AC-1913111-1: WHEN work is starting instead THEN the rest keeps the new-app check and steps 2 to 4 in order", () => {
  const at = (s) => {
    const i = rest.indexOf(s);
    assert.ok(i >= 0, `the rest still has ${s}`);
    return i;
  };
  const order = [
    "**New app, no merged slice yet** (#2087): before the first builder, run `npx onrails bootstrap-check` from the repo root.",
    "2. **Pick work.**",
    "3. **Claim it.**",
    "4. **Start one fresh builder per issue** on the branch its claim names",
  ].map(at);
  assert.deepEqual([...order].sort((a, b) => a - b), order, "new-app check, then steps 2, 3 and 4");
  assert.match(rest, /Exit 1\? Start no builder: fix what it names, or record each missing item as a "Setup step for you" \(`ask`\)\./);
  assert.match(rest, /\*\*Dispatching a cloud job\?\*\* Load \[cloud-packet\.md\]\(cloud-packet\.md\) first/);
  assert.match(rest, /\*\*Every brief is a handoff\*\* \(`\.\.\/ask\/references\/handoffs\.md`\)/);
  // Step 5 appears once, before the stop line only.
  assert.doesNotMatch(rest, /Act when something reports back/);
});

test("AC-1913111-1: WHEN the file is reordered THEN every destination it named before survives", () => {
  const destinations = [
    "`npx onrails bootstrap-check`", "`docs/bootstrap-receipt.json`", "`ask`", "`issues`", "`routing`", "`build`", "`back`",
    "`afk`", "`docs/pyramid.md`", "`docs/stack.md`", "`docs/profile.toml`", "[cloud-packet.md](cloud-packet.md)",
    "[required fields](board.md#launch-ledger)", "[operation key](board.md#operation-keys)",
    "[ledger recovery](board.md#launch-ledger)", "[sub-agents doc](https://code.claude.com/docs/en/sub-agents)",
    "`../ask/references/handoffs.md`", "remote-proof.mjs route", "ready-queue.mjs", "stop-switch.mjs", "overlap.mjs",
    "check-issue-readiness.mjs", "machine.mjs", "procs.mjs", "ledger.mjs", "session-mode.mjs", "launch-op.mjs",
    "research-dispatch.mjs", "research-lookup.mjs packet", "`scripts/spawn-guard.mjs`", "\"Try before you block\"",
    "\"End of a pass\"", "\"Go easy on the GitHub API\"", "\"After a restart\"", "\"Where a job runs\"", "`references/accounts.md`",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `dispatch.md still names ${d}`);
  assert.match(text, /^# Pick, claim and start builders \(steps 2 to 5\)$/m);
  // Every step-5 bullet and every step 2-4 rule is moved, not cut: the file is the old one plus the router lines.
  assert.ok(Buffer.byteLength(text, "utf8") - BEFORE_BYTES < 200, "only the router and stop lines are added");
});
