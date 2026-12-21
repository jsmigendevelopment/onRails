// Project-local Uplink feed. Each line is also sent to stdout for a consumer.
import { appendFileSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** @param {unknown} value */
const id = (value) => typeof value === "string" && /^[a-zA-Z0-9][\w.:-]{0,127}$/.test(value);
/** @param {unknown} value */
const commit = (value) => typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
/** @param {unknown} value */
const timestamp = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));
const WEEK = 7 * 864e5;
const MERGE_WINDOW = 10;
const MAINTENANCE_THRESHOLD = 7;

/**
 * @typedef {{ app: string, loopRunning: boolean,
 *   merges: { number: number, mergedAt: string, maintenance: boolean }[],
 *   milestoneSteps: { id: string, completedAt: string }[],
 *   releaseTargets: { outcomeId: string, sha: string }[] }} App
 */
/**
 * @typedef {{ outcomeId: string, sha: string, ts: string } &
 *   ({ type: "deploy" } | { type: "acceptance", runId: string, deployedAt?: string } |
 *    { type: "use", runId: string })} UplinkEvent
 */
/** @typedef {{ sha: string, ts: string, runs: Set<string>, verified: boolean }} Deployment */

/** @param {string} file */
function feedText(file) {
  return lstatSync(file, { throwIfNoEntry: false })?.isFile() ? readFileSync(file, "utf8") : "";
}

/**
 * @param {string} line
 * @returns {UplinkEvent | null}
 */
function parseEvent(line) {
  let e;
  try { e = JSON.parse(line); } catch { return null; }
  if (!id(e?.outcomeId) || !commit(e.sha) || !timestamp(e.ts)) return null;
  if (e.type === "deploy") return e;
  return ["acceptance", "use"].includes(e.type) && id(e.runId) ? e : null;
}

/** @param {string} text */
function parseFeed(text, { requireComplete = false } = {}) {
  const events = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    const event = parseEvent(line);
    // A partial line can hide a newer deployment or the acceptance ID of a run.
    if (!event && requireComplete) return null;
    if (event) events.push(event);
  }
  return events.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
}

/**
 * @param {string} file
 * @param {boolean} requireComplete
 */
function loadFeed(file, requireComplete) {
  try {
    return parseFeed(feedText(file), { requireComplete });
  } catch (error) {
    // The feed is optional for board views. Publishers still need to read the full history.
    const detail = error instanceof Error && "code" in error ? error.code : "read failed";
    console.error(`board: Uplink unavailable (${detail}). Showing the board without Uplink events.`);
    return null;
  }
}

/**
 * Read the project's recorded events in time order, ignoring incomplete lines.
 * @param {string} file
 */
export function readFeed(file) {
  return loadFeed(file, false) ?? [];
}

/** @param {string | undefined} file */
function readApps(file) {
  if (!file || file.startsWith("--")) throw new Error("use status --apps <file>");
  /** @type {App[]} */
  const apps = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(apps)) throw new Error("status needs a JSON array of apps");
  const names = new Set();
  for (const row of apps) {
    if (!id(row?.app) || row.app.includes(":") || names.has(row.app) || typeof row.loopRunning !== "boolean") {
      throw new Error("status needs a unique app ID and a boolean loopRunning for each app");
    }
    names.add(row.app);
    const { merges, milestoneSteps, releaseTargets } = row;
    if (!Array.isArray(merges) || !merges.every((merge) => Number.isSafeInteger(merge?.number) && merge.number > 0
      && timestamp(merge.mergedAt) && typeof merge.maintenance === "boolean")
      || new Set(merges.map((merge) => merge.number)).size !== merges.length) {
      throw new Error("status needs dated merges with unique PR numbers and a boolean maintenance value");
    }
    if (!Array.isArray(milestoneSteps) || !milestoneSteps.every((step) => id(step?.id) && timestamp(step.completedAt))
      || new Set(milestoneSteps.map((step) => step.id)).size !== milestoneSteps.length) {
      throw new Error("status needs dated milestone steps with unique IDs");
    }
    if (!Array.isArray(releaseTargets) || !releaseTargets.every((target) => id(target?.outcomeId) && commit(target.sha))
      || new Set(releaseTargets.map((target) => target.outcomeId)).size !== releaseTargets.length) {
      throw new Error("status needs release targets with unique outcome IDs and full commit SHAs");
    }
  }
  return apps;
}

/**
 * Report the observed signals for each app.
 * @param {string | undefined} file
 * @param {string} boardDir
 * @param {number} now
 */
export function status(file, boardDir, now) {
  const apps = readApps(file);
  return apps.map(({ app, loopRunning, merges, milestoneSteps, releaseTargets }) => {
    const recent = merges.map(({ number, mergedAt, maintenance }) => ({ number, at: Date.parse(mergedAt), maintenance }))
      .filter(({ at }) => at <= now)
      .sort((a, b) => b.at - a.at || b.number - a.number)
      .slice(0, MERGE_WINDOW);
    const hasWindow = recent.length === MERGE_WINDOW;
    const windowStart = hasWindow ? recent[MERGE_WINDOW - 1].at : -Infinity;
    const advancing = milestoneSteps.some(({ completedAt }) => {
      const at = Date.parse(completedAt);
      return at >= windowStart && at <= now;
    });
    const feed = loadFeed(join(boardDir, app + ".uplink.jsonl"), true);
    const current = feed && deployments(feed, now);
    const targets = releaseTargets.map(({ outcomeId, sha }) => {
      const deploy = current?.get(outcomeId);
      const deployedSha = deploy?.sha ?? null;
      let deployment = "unknown";
      if (current) deployment = !deploy ? "missing" : deploy.sha === sha ? "current" : "outdated";
      return { outcomeId, sha, deployedSha, deployment, complete: deployment === "current" && deploy?.verified === true };
    });
    return {
      app,
      alive: loopRunning,
      advancing,
      usable: targets.length > 0 && targets.every((target) => target.complete),
      drift: hasWindow && !advancing && recent.filter((merge) => merge.maintenance).length >= MAINTENANCE_THRESHOLD,
      releaseTargets: targets,
    };
  });
}

/**
 * @param {UplinkEvent[]} feed
 * @param {number} now
 */
function deployments(feed, now) {
  /** @type {Map<string, Deployment>} */
  const current = new Map();
  const acceptance = acceptanceRuns(feed);
  for (const event of feed) {
    const { type, outcomeId, sha, ts } = event;
    if (Date.parse(ts) > now) continue;
    const deploy = current.get(outcomeId);
    if (type === "deploy" && deploy?.sha !== sha) current.set(outcomeId, { sha, ts, runs: new Set(), verified: false });
    if (!deploy || deploy.sha !== sha) continue;
    if (type === "acceptance" && event.deployedAt === deploy.ts) deploy.verified = true;
    if (type === "use" && id(event.runId) && !acceptance.has(event.runId)) deploy.runs.add(event.runId);
  }
  return current;
}

/**
 * Rebuild one board line per overdue outcome. A fresh deploy or repeat use clears it on the next sweep.
 * @param {UplinkEvent[]} feed
 * @param {number} now
 */
export function blockers(feed, now) {
  const rows = [];
  for (const [outcomeId, { ts, runs }] of deployments(feed, now)) {
    if (now - Date.parse(ts) <= WEEK || runs.size >= 2) continue;
    rows.push({
      at: ts, ask: "blocker", askTitle: `No repeat use for ${outcomeId} after seven days`,
      askNote: `Next check: try ${outcomeId} on the deployed version and verify the use event arrives.`,
    });
  }
  return rows;
}

/** @typedef {{ type: string, pr?: number, outcome?: unknown, thread?: string }} BoardEvent */

/**
 * The board outcome report (#3211): journeys one revision demonstrably serves. A journey is an outcome ID; a board event
 * ties a PR to it with outcome=<id>, and its thread is that PR's builder run.
 * Counts each journey once, however many PRs serve it, and only on independent proof of `revision`: an acceptance run
 * against a deploy of that revision (its deployedAt is that deploy's time) whose run ID is no builder run of the journey.
 * @param {BoardEvent[]} events the project's board events
 * @param {UplinkEvent[]} feed the project's Uplink feed (readFeed)
 * @param {string | undefined} revision the full commit SHA asked about
 */
export function outcomeReport(events, feed, revision) {
  if (!commit(revision)) {
    throw Object.assign(new Error("use outcomes --revision <full commit SHA>"), { code: "BOARD_USAGE" });
  }
  /** @type {Map<string, { prs: Set<number>, builders: Set<string> }>} */
  const journeys = new Map();
  const journey = (/** @type {string} */ id) => {
    if (!journeys.has(id)) journeys.set(id, { prs: new Set(), builders: new Set() });
    return /** @type {{ prs: Set<number>, builders: Set<string> }} */ (journeys.get(id));
  };
  for (const e of events) {
    if (typeof e.outcome !== "string" || !e.outcome) continue;
    const j = journey(e.outcome);
    if (e.pr) j.prs.add(e.pr);
    if (e.thread && e.type !== "review" && e.type !== "merged") j.builders.add(e.thread); // who built it, as build() reads it
  }
  for (const e of feed) journey(e.outcomeId);
  // A deploy of this revision, by outcome and time: an acceptance run names the deploy it checked with deployedAt.
  const deploys = new Set(feed.filter((e) => e.type === "deploy" && e.sha === revision).map((e) => `${e.outcomeId} ${e.ts}`));
  const rows = [...journeys].sort(([a], [b]) => a.localeCompare(b)).map(([outcomeId, { prs, builders }]) => {
    const runs = feed.filter((e) => e.type === "acceptance" && e.outcomeId === outcomeId && e.sha === revision);
    const deployed = runs.filter((e) => deploys.has(`${outcomeId} ${e.deployedAt}`));
    const witness = deployed.find((e) => e.runId && !builders.has(e.runId));
    const missing = witness ? null
      : !runs.length ? "no acceptance run for this revision"
        : !deployed.length ? "no acceptance run against a deploy of this revision"
          : "only a builder's own run";
    return { outcomeId, prs: [...prs].sort((a, b) => a - b), demonstrated: Boolean(witness), witness: witness?.runId ?? null, missing };
  });
  return { revision, demonstrated: rows.filter((r) => r.demonstrated).length, journeys: rows };
}

// Run IDs belong to the project. A smoke run can exercise several outcomes.
/** @param {UplinkEvent[]} feed */
function acceptanceRuns(feed) {
  return new Set(feed.filter((e) => e.type === "acceptance").map((e) => e.runId));
}

/**
 * Build the event before either output sees it. Unknown acceptance provenance cannot establish real use.
 * @param {UplinkEvent[]} feed
 * @param {string[]} args
 * @param {Date} now
 * @returns {UplinkEvent | null}
 */
export function eventFor(feed, [type, outcomeId, sha, ...rest], now) {
  const event = { type, outcomeId, sha, ts: now.toISOString() };
  if (!id(outcomeId) || !commit(sha)) throw new Error("uplink needs an outcome ID and the full deployed SHA");
  if (type === "deploy" && !rest.length) return { ...event, type };
  const [runId, scope] = rest;
  const deployed = type === "acceptance" && scope === "--deployed" && rest.length === 2;
  if ((type !== "acceptance" && type !== "use") || (!deployed && rest.length !== 1) || !id(runId)) {
    throw new Error("use uplink deploy <outcome> <sha>, acceptance <outcome> <sha> <run> [--deployed], or use <outcome> <sha> <run>");
  }
  if (deployed) {
    const deploy = deployments(feed, now.getTime()).get(outcomeId);
    if (!deploy || deploy.sha !== sha) {
      throw new Error("deployed acceptance needs a matching current deployment");
    }
    if (feed.some((e) => e.type === "acceptance" && e.outcomeId === outcomeId && e.runId === runId)) {
      throw new Error("deployed acceptance needs a fresh run ID for this outcome");
    }
    return { ...event, type: "acceptance", runId, deployedAt: deploy.ts };
  }
  if (type === "use") {
    const known = feed.some((e) => e.type === "acceptance" && e.outcomeId === outcomeId && e.sha === sha && id(e.runId));
    if (!known || acceptanceRuns(feed).has(runId)) return null;
  }
  return { ...event, type, runId };
}

/**
 * Publish one recorded outcome, keeping the deployed revision even if main has moved.
 * @param {string} file
 * @param {string[]} args
 * @param {Date} now
 */
export function publish(file, args, now) {
  const text = feedText(file);
  const needsHistory = args[0] === "use" || (args[0] === "acceptance" && args[4] === "--deployed");
  const feed = needsHistory ? parseFeed(text, { requireComplete: true }) ?? [] : [];
  const event = eventFor(feed, args, now);
  if (!event) return;
  const line = JSON.stringify(event) + "\n";
  mkdirSync(dirname(file), { recursive: true });
  // An interrupted append must not swallow the next record.
  appendFileSync(file, text && !text.endsWith("\n") ? "\n" + line : line);
  process.stdout.write(line);
}
