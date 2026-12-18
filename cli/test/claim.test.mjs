// Tests for `onrails claim` (#2430): one live job per PR or issue, keyed by number, with a lease.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { beat, check, release, take } from "../src/claim.mjs";

const CLI = fileURLToPath(new URL("../bin/cli.mjs", import.meta.url));
const REPO = "owner/app";
const T0 = Date.parse("2026-12-18T15:00:00Z");

const cli = (dir, args) => spawnSync(process.execPath, [CLI, "claim", ...args, "--dir", dir], { encoding: "utf8", env: safeEnv() });

// Starts n `claim take` processes at once, one holder each, and resolves to their exit codes in holder order.
function race(dir, n) {
  return Promise.all(Array.from({ length: n }, (_, i) => new Promise((done, fail) => {
    const child = spawn(process.execPath, [CLI, "claim", "take", REPO, "7", "--holder", `lane-${i}`, "--dir", dir], { env: safeEnv(), stdio: "ignore" });
    child.on("error", fail);
    child.on("exit", (code) => done(code));
  })));
}

test("AC-1: WHEN lane A holds a claim on PR N and pushes a new head THEN lane B's claim attempt on PR N is refused", () => {
  const dir = tmp("onrails-claims-");
  assert.equal(take({ dir, repo: REPO, number: 7, holder: "lane-a", sha: "aaa1111", now: T0 }).ok, true);
  assert.equal(beat({ dir, repo: REPO, number: 7, holder: "lane-a", sha: "bbb2222", now: T0 + 1000 }).ok, true);
  const b = take({ dir, repo: REPO, number: 7, holder: "lane-b", sha: "bbb2222", now: T0 + 2000 });
  assert.equal(b.ok, false);
  assert.equal(b.claim.holder, "lane-a");
  assert.equal(check({ dir, repo: REPO, number: 7, holder: "lane-a", now: T0 + 3000 }).ok, true, "lane A still holds it before its push");

  // The same through the CLI, on the real clock.
  const live = tmp("onrails-claims-");
  assert.equal(cli(live, ["take", REPO, "7", "--holder", "lane-a", "--sha", "aaa1111"]).status, 0);
  assert.equal(cli(live, ["beat", REPO, "7", "--holder", "lane-a", "--sha", "bbb2222"]).status, 0);
  const viaCli = cli(live, ["take", REPO, "7", "--holder", "lane-b", "--sha", "bbb2222"]);
  assert.equal(viaCli.status, 1, viaCli.stdout);
  assert.match(viaCli.stderr, /^refused owner\/app#7: held by lane-a until /);
});

test("AC-2: WHEN a claimed job stops heartbeating past its lease THEN the claim is released and one other lane may take it", () => {
  const dir = tmp("onrails-claims-");
  assert.equal(take({ dir, repo: REPO, number: 7, holder: "lane-a", leaseS: 60, now: T0 }).ok, true);
  assert.equal(take({ dir, repo: REPO, number: 7, holder: "lane-b", now: T0 + 59_000 }).ok, false, "still inside the lease");

  const later = T0 + 61_000;
  assert.equal(check({ dir, repo: REPO, number: 7, holder: "lane-a", now: later }).ok, false, "lane A's lease ran out");
  const b = take({ dir, repo: REPO, number: 7, holder: "lane-b", now: later });
  assert.equal(b.ok, true);
  assert.equal(b.claim.holder, "lane-b");
  assert.equal(take({ dir, repo: REPO, number: 7, holder: "lane-c", now: later }).ok, false, "only one other lane takes it");
  assert.equal(beat({ dir, repo: REPO, number: 7, holder: "lane-a", now: later }).ok, false, "the dead job can't beat its way back");
});

test("AC-3: WHEN two lanes race for an unclaimed PR THEN exactly one wins", async () => {
  for (let round = 0; round < 5; round++) {
    const codes = await race(tmp("onrails-claims-"), 2);
    assert.deepEqual(codes.toSorted(), [0, 1], `round ${round}: ${codes}`);
  }
  const many = await race(tmp("onrails-claims-"), 8);
  assert.equal(many.filter((code) => code === 0).length, 1, `${many}`);
});

test("AC-3: WHEN lanes race to take over an expired claim THEN exactly one wins and no steal token is left", async () => {
  const dir = tmp("onrails-claims-");
  const folder = join(dir, "owner__app");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "7.json"), JSON.stringify({ id: "dead", repo: REPO, number: 7, holder: "gone", expiresAt: T0 }));
  const codes = await race(dir, 6);
  assert.equal(codes.filter((code) => code === 0).length, 1, `${codes}`);
  assert.deepEqual(readdirSync(folder), ["7.json"]);
});

test("a claim is per number: another PR in the same repo, or the same number in another repo, is free", () => {
  const dir = tmp("onrails-claims-");
  assert.equal(take({ dir, repo: REPO, number: 7, holder: "lane-a", now: T0 }).ok, true);
  assert.equal(take({ dir, repo: REPO, number: 8, holder: "lane-b", now: T0 }).ok, true);
  assert.equal(take({ dir, repo: "owner/other", number: 7, holder: "lane-b", now: T0 }).ok, true);
});

test("the holder renews by taking again, and release frees only its own claim", () => {
  const dir = tmp("onrails-claims-");
  const first = take({ dir, repo: REPO, number: 7, holder: "lane-a", leaseS: 60, now: T0 });
  const again = take({ dir, repo: REPO, number: 7, holder: "lane-a", leaseS: 60, now: T0 + 30_000 });
  assert.equal(again.ok, true);
  assert.equal(again.claim.id, first.claim.id);
  assert.equal(again.claim.expiresAt, T0 + 90_000);
  assert.equal(release({ dir, repo: REPO, number: 7, holder: "lane-b" }).ok, false);
  assert.equal(release({ dir, repo: REPO, number: 7, holder: "lane-a" }).ok, true);
  assert.equal(take({ dir, repo: REPO, number: 7, holder: "lane-b", now: T0 + 31_000 }).ok, true);
});

test("the CLI takes, checks and releases, and answers a usage problem with exit 2", () => {
  const dir = tmp("onrails-claims-");
  assert.equal(cli(dir, ["take", REPO, "9", "--holder", "lane-a"]).status, 0);
  assert.equal(cli(dir, ["check", REPO, "9", "--holder", "lane-a"]).status, 0);
  assert.equal(cli(dir, ["check", REPO, "9", "--holder", "lane-b"]).status, 1);
  const released = cli(dir, ["release", REPO, "9", "--holder", "lane-a"]);
  assert.equal(released.status, 0);
  assert.equal(released.stdout, "released owner/app#9\n");
  for (const args of [["grab", REPO, "9", "--holder", "a"], ["take", "app", "9", "--holder", "a"], ["take", REPO, "x", "--holder", "a"],
    ["take", REPO, "9"], ["take", REPO, "9", "--holder", "a b"], ["take", REPO, "9", "--holder", "a", "--lease", "-5"]]) {
    assert.equal(cli(dir, args).status, 2, args.join(" "));
  }
});
