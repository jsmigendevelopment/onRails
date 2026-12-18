// `onrails claim` (#2430): one live job per PR or issue. A claim is keyed by repo and number, never by head SHA, so a
// fix that pushes a new head mid-run still holds it. It is a lease: the holder beats before the lease runs out, and a
// claim that stops beating can be taken by one other lane. Local files only, no GitHub call.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homeDir } from "./home.mjs";

const USAGE = `Usage: npx onrails claim <take|beat|check|release> <owner/repo> <number> --holder <id> [--lease <seconds>] [--sha <sha>] [--dir <folder>]`;
const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const NUMBER = /^[1-9]\d*$/;
const HOLDER = /^[A-Za-z0-9._:@-]{1,100}$/;
export const DEFAULT_LEASE_S = 600;

class UsageError extends Error {}

/** Where the claims live: --dir, else ~/.onrails/claims. */
export const claimsDir = (dir) => dir ?? join(homeDir(), "claims");

const claimPath = (dir, repo, number) => join(dir, repo.replace("/", "__"), `${number}.json`);

function readClaim(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    // A half-written or broken file holds nothing: it counts as expired, so one stealer replaces it.
    if (error instanceof SyntaxError) return { id: "broken", holder: "?", expiresAt: 0 };
    throw error;
  }
}

const expired = (claim, now) => !(claim.expiresAt > now);

function create(path, claim) {
  try {
    writeFileSync(path, `${JSON.stringify(claim)}\n`, { flag: "wx" });
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
}

// Only one lane may replace a given expired claim: the steal token is named after the claim's own id and made with
// O_EXCL. The stealer then checks the file still holds that claim before removing it, and makes its own with O_EXCL,
// so a fresh taker that slips in between wins instead, and there is still exactly one holder.
function steal(path, stale, now, fresh) {
  const token = `${path}.steal-${String(stale.id).replace(/[^A-Za-z0-9]/g, "")}`;
  if (!create(token, { holder: fresh.holder, at: now })) return false;
  try {
    const current = readClaim(path);
    if (current && (current.id !== stale.id || !expired(current, now))) return false;
    if (current) {
      try { unlinkSync(path); } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    return create(path, fresh);
  } finally {
    rmSync(token, { force: true });
  }
}

/**
 * Takes the claim on repo#number for holder. Returns { ok: true, claim } when holder now holds it (taken, renewed, or
 * taken over from an expired lease), or { ok: false, claim } with the live claim of another lane.
 */
export function take({ dir, repo, number, holder, leaseS = DEFAULT_LEASE_S, sha = null, now = Date.now() }) {
  const path = claimPath(dir, repo, number);
  mkdirSync(join(path, ".."), { recursive: true });
  const fresh = { id: randomBytes(8).toString("hex"), repo, number, holder, sha, takenAt: now, beatAt: now, expiresAt: now + leaseS * 1000 };
  for (let attempt = 0; attempt < 3; attempt++) {
    if (create(path, fresh)) return { ok: true, claim: fresh };
    const current = readClaim(path);
    if (!current) continue;
    if (current.holder === holder && !expired(current, now)) return beat({ dir, repo, number, holder, leaseS, sha, now });
    if (!expired(current, now)) return { ok: false, claim: current };
    if (steal(path, current, now, fresh)) return { ok: true, claim: fresh };
  }
  return { ok: false, claim: readClaim(path) };
}

/** Extends holder's lease. { ok: false } when the claim is gone, expired or held by another lane: the job lost it. */
export function beat({ dir, repo, number, holder, leaseS = DEFAULT_LEASE_S, sha, now = Date.now() }) {
  const path = claimPath(dir, repo, number);
  const current = readClaim(path);
  if (!current || current.holder !== holder || expired(current, now)) return { ok: false, claim: current };
  const next = { ...current, sha: sha ?? current.sha, beatAt: now, expiresAt: now + leaseS * 1000 };
  const temp = `${path}.${next.id}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(next)}\n`);
  renameSync(temp, path);
  return { ok: true, claim: next };
}

/** Whether holder still holds a live claim: run it before a push. */
export function check({ dir, repo, number, holder, now = Date.now() }) {
  const current = readClaim(claimPath(dir, repo, number));
  return { ok: Boolean(current && current.holder === holder && !expired(current, now)), claim: current };
}

/** Frees holder's claim. Another lane's claim is left alone. */
export function release({ dir, repo, number, holder }) {
  const path = claimPath(dir, repo, number);
  const current = readClaim(path);
  if (!current) return { ok: true, claim: null };
  if (current.holder !== holder) return { ok: false, claim: current };
  unlinkSync(path);
  return { ok: true, claim: null };
}

function parseArgs(argv) {
  const [action, repo, number, ...rest] = argv;
  if (!["take", "beat", "check", "release"].includes(action)) throw new UsageError(`Unknown claim command: ${action ?? ""}`);
  if (!REPO.test(repo ?? "")) throw new UsageError("Give the repo as owner/repo.");
  if (!NUMBER.test(number ?? "")) throw new UsageError("Give the PR or issue number.");
  const opts = { action, repo, number: Number(number) };
  for (let i = 0; i < rest.length; i++) {
    const name = rest[i];
    const value = rest[++i];
    if (!["--holder", "--lease", "--sha", "--dir"].includes(name)) throw new UsageError(`Unknown option: ${name}`);
    if (value === undefined || value.startsWith("--")) throw new UsageError(`${name} needs a value.`);
    opts[name.slice(2)] = value;
  }
  if (!HOLDER.test(opts.holder ?? "")) throw new UsageError("Give --holder <id>: letters, digits and . _ : @ - only.");
  if (opts.lease !== undefined && !NUMBER.test(opts.lease)) throw new UsageError("--lease is a whole number of seconds.");
  return opts;
}

const describe = (claim) => claim ? `${claim.holder} until ${new Date(claim.expiresAt).toISOString()}` : "nobody";

/** CLI entry. Exit 0: holder holds it (or released it), 1: refused or lost, 2: usage. */
export function claim(argv, { out = console.log, err = console.error } = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    err(`${error.message}\n${USAGE}`);
    return 2;
  }
  const args = { dir: claimsDir(opts.dir), repo: opts.repo, number: opts.number, holder: opts.holder,
    leaseS: opts.lease === undefined ? DEFAULT_LEASE_S : Number(opts.lease), sha: opts.sha };
  const run = { take, beat, check, release }[opts.action];
  const result = run(args);
  const what = `${opts.repo}#${opts.number}`;
  if (result.ok) out(opts.action === "release" ? `released ${what}` : `held ${what} by ${describe(result.claim)}`);
  else err(`${opts.action === "take" ? "refused" : "lost"} ${what}: held by ${describe(result.claim)}`);
  return result.ok ? 0 : 1;
}
