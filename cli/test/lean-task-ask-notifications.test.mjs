import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

// #3063 slice 5: notify.mjs printed `batched` for an ask and the agent must say when it goes out. The agent reads
// ask's "Held or missing pings", then references/notifications.md. A shorter reference must keep batching apart from
// quiet hours, name the delivery time notify.mjs prints for a batch (`nextAt`), the delivery condition (the next ping,
// a blocker's sooner, or `--flush` each sweep) and the setting that controls it (`[notify] batch_minutes`).
const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SOURCE = ".agents/skills/ask/references/notifications.md";
const COPY = ".claude/skills/ask/references/notifications.md";
const NOTIFY = join(REPO, ".claude/hooks/notify.mjs");
const read = (p) => readFileSync(join(REPO, p), "utf8");
// The whole reference on 42d8d9313 and on the aimain base of this slice.
const BEFORE_BYTES = 1894;

const text = read(SOURCE);
const entry = read(".agents/skills/ask/SKILL.md");
const section = (src, heading) => {
  const start = src.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `has "## ${heading}"`);
  const end = src.indexOf("\n## ", start + heading.length + 4);
  return src.slice(start, end === -1 ? undefined : end);
};
const row = (name) => {
  const line = text.split("\n").find((l) => l.startsWith(`| **${name}** |`));
  assert.ok(line, `the table has a "${name}" row`);
  return line;
};
const steps = section(text, "Explaining a held or missing ping").split("\n").filter((l) => /^\d\. /.test(l));

/** Runs notify.mjs's CLI as an ordinary decision in a temp project with the given [notify] settings and home. */
function notify(project, home, now) {
  const env = safeEnv({ HOME: home, USERPROFILE: home, ONRAILS_NOW: now, ONRAILS_NOTIFY_PRINT: "1", TZ: "UTC" });
  delete env.CLAUDE_PROJECT_DIR;
  const r = spawnSync(process.execPath, [NOTIFY, "--level", "decision", "--title", "t", "--print", "--no-board"], { cwd: project, encoding: "utf8", env });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").pop());
}
function project(settings) {
  const dir = tmp("onrails-lean-notify-");
  put(dir, "docs/profile.toml", `[notify]\n${settings}\n`);
  return dir;
}

test("AC-1913125-1: WHEN notify.mjs prints `batched` THEN the entry routes to notifications.md and both trees match", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.match(section(entry, "Held or missing pings"), /notify\.mjs printed `held`, `batched` or `recorded`.*Load `references\/notifications\.md` now/);
  assert.match(entry, /\| `references\/notifications\.md` \| A ping was held, batched or recorded, or never arrived/);
});

test("AC-1913125-1: WHEN a decision is batched THEN notify.mjs prints `nextAt` and no quiet-hours `until`, and the reference reads it that way", () => {
  // The code wins: a second decision inside a 45-minute window is batched until the first send plus batch_minutes.
  const dir = project('batch_minutes = 45\nquiet_hours = "22:00-07:00"');
  const home = tmp("onrails-lean-notify-home-");
  assert.equal(notify(dir, home, "2026-12-21T12:00:00Z").action, "sent", "the first decision goes out");
  const batched = notify(dir, home, "2026-12-21T12:10:00Z");
  assert.equal(batched.action, "batched");
  assert.equal(batched.nextAt, "2026-12-21T12:45:00.000Z", "nextAt is the last send plus [notify] batch_minutes");
  assert.equal(batched.reason, undefined, "a batch carries no reason");
  assert.equal(batched.until, undefined, "a batch is not quiet hours");

  // The reference: step 1 names the batch window and `nextAt` for `batched`, and keeps quiet hours under `held`.
  assert.match(steps[0], /`held` is presence or quiet hours, `batched` is the batch window, and `recorded` is an FYI or the ping level/);
  assert.match(steps[0], /`held` gives `reason` \(quiet hours: `until`\); `batched` gives `nextAt`, its delivery time\./);
  // The controlling setting and the delivery condition live in the batch row, which never mentions quiet hours.
  const batch = row("Batch window");
  assert.ok(batch.startsWith("| **Batch window** | `[notify] batch_minutes` (default 30) |"), "batch_minutes controls it");
  assert.match(batch, /Decisions ping at most once per window\. Batched ones go out with the next ping \(a blocker's, sooner\) or on `--flush`, which the coordinator runs every sweep\./);
  assert.doesNotMatch(batch, /quiet/i, "the batch row is not the quiet-hours row");
  assert.match(row("Quiet hours"), /`\[notify\] quiet_hours = "22:00-07:00"` in `docs\/profile\.toml`, local time \| Held until they end, except critical\./);
  assert.match(steps[1], /^2\. Name the first matching row, in table order, with its current value and when it goes out: at `\/back`, `until`, `nextAt` or never\.$/);
});

test("AC-1913125-1 alternate: WHEN quiet hours cover now THEN notify.mjs prints `held` with reason and `until`, not `batched`", () => {
  const dir = project('batch_minutes = 45\nquiet_hours = "22:00-07:00"');
  const held = notify(dir, tmp("onrails-lean-notify-home-"), "2026-12-21T23:00:00Z");
  assert.equal(held.action, "held");
  assert.equal(held.reason, "quiet hours");
  assert.equal(held.until, "2026-12-22T07:00:00.000Z", "until is when quiet hours end");
  assert.equal(held.nextAt, undefined, "quiet hours give no batch time");
});

test("AC-1913125-1 catches: WHEN the reference is trimmed THEN no setting, outcome or rule is lost", () => {
  // The phrases cli/test/lean-ask.test.mjs checks in the installed kit, in order (that test reads the bundled copy).
  const pinned = [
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
  let at = -1;
  for (const p of pinned) {
    const next = text.indexOf(p, at + 1);
    assert.ok(next > at, `keeps, in order: ${p}`);
    at = next;
  }
  assert.match(text, /prints what it did with a ping: `sent`, `batched`, `held` or `recorded`\./);
  assert.match(row("Presence `away`"), /`~\/\.onrails\/presence\.json`: `\/afk` sets it, `\/back` clears it/);
  assert.match(row("Ping level"), /"Ping level" in `docs\/stack\.md`, then `\[notify\] ping` \(from the automation level, see `automation`\)/);
  assert.match(row("No home folder"), /`needs-human` label and comment reach the local coordinator's board\./);
  assert.match(steps[0], /\(board only, never a ping\)/);
  assert.match(steps[2], /^3\. It printed `sent`\? Check desktop notifications and `NTFY_TOPIC`\./);
  assert.match(steps[2], /that flag is only for production down or a security hole someone could use right now\.$/);
  assert.equal(steps.length, 3, "three steps");
});

test("AC-1913125-2: WHEN the scenario is replayed THEN its required reading, the entry plus notifications.md, is smaller", () => {
  // The entry and exceptions.md are unchanged by this slice, so the route's total falls by exactly what this file lost.
  const size = Buffer.byteLength(text, "utf8");
  assert.ok(size < BEFORE_BYTES, `notifications.md is ${size} B, under ${BEFORE_BYTES} B`);
  assert.equal(Buffer.byteLength(read(COPY), "utf8"), size, "both trees charge the same bytes");
});
