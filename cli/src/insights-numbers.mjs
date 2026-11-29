// The numbers `npx onrails insights` prints (#339, part of #281): review rejections per skill, model and effort, fix
// rounds to merge, wasted check runs and flaky tests, and time and usage per merged pull request. Pure: records in,
// numbers out. A number no record holds is null, which the report prints as `unknown`, never an estimate.
import { minutes } from "./insights-record.mjs";

/** A carried review (insights.mjs carry) repeats a verdict for a merge commit: it is no new review, so it is not counted. */
const CARRIED = "carry-review";
/** The skill a review job belongs to, from routing's job names. Any other job name shows as it is. */
const SKILLS = { "review-code": "pr-review", "review-security": "pr-security" };
const time = (r) => Date.parse(r.at);
const own = (records) => records.filter((r) => r.source !== "board");

/** The review job record a review record belongs to: same pull request and sha. One sha can have a review-code and a review-security job, so the latest job not after the review wins, else the first. Null when there is none. */
function reviewJob(review, records) {
  if (review.pr == null) return null;
  const jobs = records.filter((r) => r.kind === "job" && /^review-/.test(r.job ?? "") && r.pr === review.pr && r.sha === review.sha);
  const before = jobs.filter((r) => time(r) <= time(review));
  return before.reduce((best, r) => (time(r) >= time(best) ? r : best), before[0]) ?? jobs[0] ?? null;
}

/** Reviews and rejections (verdict changes) per skill, model and effort, carried reviews left out. A review record rarely names its job, so the job record fills it in. */
export function reviewRejections(records) {
  const rows = new Map();
  for (const r of own(records).filter((x) => x.kind === "review")) {
    const job = reviewJob(r, records);
    const name = r.job ?? job?.job ?? "unknown";
    if (name === CARRIED) continue;
    const known = (value, from) => (value !== "unknown" ? value : from ?? "unknown");
    const key = JSON.stringify([SKILLS[name] ?? name, known(r.model, job?.model), known(r.effort, job?.effort)]);
    const row = rows.get(key) ?? { reviews: 0, rejections: 0 };
    row.reviews += 1;
    if (r.verdict === "changes") row.rejections += 1;
    rows.set(key, row);
  }
  return [...rows].sort(([a], [b]) => a.localeCompare(b)).map(([key, row]) => {
    const [skill, model, effort] = JSON.parse(key);
    return { skill, model, effort, ...row };
  });
}

/** Check runs, the wasted ones (failed, or run again) and the flaky ones (passed on a rerun). */
export function checkRuns(records) {
  const checks = own(records).filter((r) => r.kind === "check");
  const failed = (r) => r.state === "failure" || (r.state === undefined && (r.failed_step != null || r.commands.some((c) => c.result === "fail")));
  const flaky = checks.filter((r) => r.flaky_rerun === true).length;
  return { runs: checks.length, wasted: checks.filter((r) => failed(r) || r.flaky_rerun === true).length, flaky };
}

/** The records of a pull request: its own, and its issue's from before the pull request existed (the build's start). */
function chainOf(records, pr) {
  const issue = records.find((r) => r.pr === pr && r.issue != null)?.issue;
  return records.filter((r) => r.pr === pr || (issue !== undefined && r.pr == null && r.issue === issue));
}

/** One merged pull request: time from its first job record to the merge, fix rounds, and the usage waits. */
function mergedRow(records, merge) {
  const chain = chainOf(records, merge.pr);
  const first = chain.filter((r) => r.kind === "job" && time(r) <= time(merge)).sort((a, b) => time(a) - time(b))[0];
  const rounds = new Set(chain.filter((r) => r.kind === "fix-round" && time(r) <= time(merge)).map((r) => r.round));
  const waits = records.filter((r) => r.kind === "usage" && r.pr === merge.pr);
  return {
    pr: merge.pr,
    minutes: first ? minutes({ started: first.at, ended: merge.at }) : null,
    fixRounds: rounds.size,
    usageRecords: waits.length,
    minutesWaited: Number(waits.reduce((sum, r) => sum + r.waited_minutes, 0).toFixed(2)),
  };
}

/** Every merged pull request of the records (one row each, by the first merge record), oldest merge first. */
export function mergedPullRequests(records) {
  const mine = own(records);
  const merges = mine.filter((r) => r.kind === "merge" && r.pr != null).sort((a, b) => time(a) - time(b));
  return merges.filter((m, i) => merges.findIndex((x) => x.pr === m.pr) === i).map((m) => mergedRow(mine, m));
}

/** All the numbers over a list of { name, records }. A pull request number is read inside its own repo, never across two. */
export function numbers(repos) {
  const all = repos.flatMap((r) => r.records);
  const merged = repos.flatMap((repo) => mergedPullRequests(repo.records).map((row) => ({ repo: repo.name, ...row })));
  const sum = (key) => merged.reduce((n, row) => n + row[key], 0);
  const checks = repos.map((r) => checkRuns(r.records));
  const total = (key) => checks.reduce((n, c) => n + c[key], 0);
  return {
    reviewRejections: repos.flatMap((r) => reviewRejections(r.records)).reduce(joinRows, []),
    fixRoundsToMerge: { mergedPullRequests: merged.length, fixRounds: sum("fixRounds") },
    checkRuns: { runs: total("runs"), wasted: total("wasted"), flaky: total("flaky") },
    mergedPullRequests: merged,
    records: all.length,
  };
}

/** Adds a review row into the list, joining a row of the same skill, model and effort from another repo. */
function joinRows(rows, row) {
  const same = rows.find((r) => r.skill === row.skill && r.model === row.model && r.effort === row.effort);
  if (same) Object.assign(same, { reviews: same.reviews + row.reviews, rejections: same.rejections + row.rejections });
  else rows.push({ ...row });
  return rows.sort((a, b) => [a.skill, a.model, a.effort].join("\n").localeCompare([b.skill, b.model, b.effort].join("\n")));
}
