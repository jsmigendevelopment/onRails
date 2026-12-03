// #1423: one persisted ID per owner ask and handoff, minted before it is posted, and carried by notify.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { copyGitHubTrust, safeEnv, tmp } from "./helpers.mjs";
import { bump } from "../../.agents/skills/ask/scripts/request-id.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = join(REPO, ".agents/skills/ask/scripts/request-id.mjs");
const NOTIFY = join(REPO, ".claude/hooks/notify.mjs");
const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });

test("AC-1423-5: WHEN request-id.mjs runs twice THEN it prints two different IDs, each with revision 1, in the documented shape", () => {
  for (const kind of ["ask", "handoff"]) {
    const [first, second] = [cli(kind), cli(kind)].map((r) => r.stdout.trim());
    for (const id of [first, second]) assert.match(id, new RegExp(`^${kind}-[0-9a-v]{9}-[0-9a-v]{5}@r1$`));
    assert.notEqual(first, second);
  }
  assert.equal(cli("claim").status, 2, "an unknown kind is a usage error");
});

test("AC-1423-7: WHEN a question changes THEN bump gives the same ID at the next revision", () => {
  assert.equal(cli("bump", "handoff-000000001-00000@r1").stdout.trim(), "handoff-000000001-00000@r2");
  assert.equal(bump("ask-000000001-00000@r9"), "ask-000000001-00000@r10");
  assert.equal(cli("bump", "handoff-1@r1").status, 2, "not an ID");
});

/** Runs notify.mjs in a temp repo with the board script; returns its JSON and the board's events. */
function notify(...args) {
  const dir = tmp("onrails-request-id-"), home = tmp("onrails-request-id-home-");
  const env = safeEnv({ HOME: home, USERPROFILE: home, ONRAILS_NOW: "2026-11-28T09:15:00.000Z", ONRAILS_NOTIFY_PRINT: "1" });
  delete env.CLAUDE_PROJECT_DIR;
  assert.equal(spawnSync("git", ["-C", dir, "init", "-q"], { env }).status, 0);
  cpSync(join(REPO, ".agents/skills/coordinate/scripts"), join(dir, ".agents/skills/coordinate/scripts"), { recursive: true });
  copyGitHubTrust(dir);
  const r = spawnSync(process.execPath, [NOTIFY, "--level", "decision", "--title", "Invite only?", "--project", "app", ...args], { cwd: dir, encoding: "utf8", env });
  const log = readdirSync(home, { recursive: true }).find((f) => String(f).endsWith(".jsonl"));
  const events = readFileSync(join(home, String(log)), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  return { out: JSON.parse(r.stdout.trim().split("\n").at(-1)), events };
}

test("AC-1423-6: WHEN notify.mjs is given --id THEN its Needs you title and its board event carry that same ID", () => {
  const id = "ask-000000001-00000@r1";
  const { out, events } = notify("--id", id);
  assert.equal(out.title, `Needs you · ${id} · app · Invite only?`);
  assert.deepEqual(events.map((e) => [e.type, e.id]), [["needs-you", id]]);
});

test("AC-1423-6: WHEN --id is not an ask ID THEN it stays out of the title and the board, and notify says so", () => {
  for (const bad of ["handoff-000000001-00000@r1", "ask-1\nforged"]) {
    const { out, events } = notify("--id", bad);
    assert.equal(out.title, "Needs you · app · Invite only?", bad);
    assert.match(events[0].id, /^[0-9a-f]{8}$/, "the board's local hash, as before");
    assert.match(out.id_warning, /not an ask ID/);
  }
});
