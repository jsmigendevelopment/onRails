// Project-local Uplink feed. Each line is also sent to stdout for a consumer.
import { appendFileSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

const id = (value) => typeof value === "string" && /^[a-zA-Z0-9][\w.:-]{0,127}$/.test(value);
const commit = (value) => typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
const WEEK = 7 * 864e5;

/** Read the project's recorded events in time order, ignoring incomplete lines. */
export function readFeed(file) {
  if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return [];
  return readFileSync(file, "utf8").split("\n").flatMap((line) => {
    if (!line) return [];
    try {
      const e = JSON.parse(line);
      return id(e?.outcomeId) && commit(e.sha) && typeof e.ts === "string" && Number.isFinite(Date.parse(e.ts)) ? [e] : [];
    } catch {
      return []; // a concurrent append can leave the last line incomplete until the next sweep
    }
  }).sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
}

/** Rebuild one board line per overdue outcome. A fresh deploy or repeat use clears it on the next sweep. */
export function blockers(feed, now) {
  const current = new Map();
  const acceptance = acceptanceRuns(feed);
  for (const { type, outcomeId, sha, ts, runId } of feed) {
    if (Date.parse(ts) > now) continue;
    const deploy = current.get(outcomeId);
    if (type === "deploy" && deploy?.sha !== sha) current.set(outcomeId, { sha, ts, runs: new Set() });
    if (type === "use" && deploy?.sha === sha && id(runId) && !acceptance.has(runId)) deploy.runs.add(runId);
  }
  const rows = [];
  for (const [outcomeId, { ts, runs }] of current) {
    if (now - Date.parse(ts) <= WEEK || runs.size >= 2) continue;
    rows.push({
      at: ts, ask: "blocker", askTitle: `No repeat use for ${outcomeId} after seven days`,
      askNote: `Next check: try ${outcomeId} on the deployed version and verify the use event arrives.`,
    });
  }
  return rows;
}

// Run IDs belong to the project. A smoke run can exercise several outcomes.
function acceptanceRuns(feed) {
  return new Set(feed.filter((e) => e.type === "acceptance").map((e) => e.runId));
}

/** Build the event before either output sees it. Unknown acceptance provenance cannot establish real use. */
export function eventFor(feed, [type, outcomeId, sha, ...rest], now) {
  const event = { type, outcomeId, sha, ts: now.toISOString() };
  if (!id(outcomeId) || !commit(sha)) throw new Error("uplink needs an outcome ID and the full deployed SHA");
  if (type === "deploy" && !rest.length) return event;
  const [runId] = rest;
  if (!["acceptance", "use"].includes(type) || rest.length !== 1 || !id(runId)) {
    throw new Error("use uplink deploy <outcome> <sha> or uplink acceptance|use <outcome> <sha> <run>");
  }
  if (type === "use") {
    const known = feed.some((e) => e.type === "acceptance" && e.outcomeId === outcomeId && e.sha === sha && id(e.runId));
    if (!known || acceptanceRuns(feed).has(runId)) return null;
  }
  return { ...event, runId };
}

/** Publish one recorded outcome, keeping the deployed revision even if main has moved. */
export function publish(file, args, now) {
  const event = eventFor(args[0] === "use" ? readFeed(file) : [], args, now);
  if (!event) return;
  const line = JSON.stringify(event) + "\n";
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, line);
  process.stdout.write(line);
}
