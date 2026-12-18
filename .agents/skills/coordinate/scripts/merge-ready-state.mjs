// What merge-ready.mjs (#2348) keeps outside the repo: the afk hard stop it obeys, and its last summary, which
// `npx onrails doctor` reads and the board shows. The summary is ~/.onrails/merge-ready/<owner>__<name>.json:
//   { repo, at, merged, approved: ["#<pr>"], hours (null: no merge listed), alarm, error (null, or what failed to read) }
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { githubRepo } from "../../ask/scripts/preflight-ci.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
// ~/.onrails, or its name before the rename. worklog.mjs writes presence.json there.
const HOMES = [".onrails", ".ai-dev-workflow"];

const AWAY_HEADING = /^(?:Away \(\/afk\)|\/afk(?: \([^)]*\))?)$/i;
const ENDED = /^[ \t]*(?:[-+][ \t]+)?Ended by \/back\b/i;
const HARD_STOP_TIME = /\b(?:hard stop:[ \t]*|until the hard stop[ \t]+)(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[ \t]+UTC))\b/i;

/** The checkout's /afk note applies on other machines and stays open until /back's closure lands. */
function recordedHardStop(now) {
  let state;
  try {
    state = readFileSync(new URL("../../../../docs/state.md", import.meta.url), "utf8");
  } catch {
    return null; // There is no readable checkout note.
  }
  const sections = state.split(/^##[ \t]+/m).slice(1);
  for (const section of sections) {
    const [heading, ...lines] = section.replace(/[*`]/g, "").split(/\r?\n/);
    if (!AWAY_HEADING.test(heading.trim()) || lines.some((line) => ENDED.test(line))) continue;
    for (const line of lines) {
      const until = line.match(HARD_STOP_TIME)?.[1];
      if (!until) continue;
      const time = Date.parse(until.replace(/[ \t]+UTC$/i, "Z").replace(" ", "T"));
      if (Number.isFinite(time) && time < now) return `the /afk hard stop (${until}) recorded in docs/state.md has passed`;
    }
  }
  return null;
}

/** The reason when a local or recorded /afk hard stop has passed, else null. */
export function hardStop(now) {
  for (const home of HOMES) {
    let presence;
    try {
      presence = JSON.parse(readFileSync(join(homedir(), home, "presence.json"), "utf8"));
    } catch {
      continue; // No presence here (or unreadable, which worklog.mjs reads as "here" too): try the old home.
    }
    const until = Date.parse(presence?.until ?? "");
    if (presence?.status === "away" && Number.isFinite(until) && until < now) return `the /afk hard stop (${presence.until}) has passed`;
    break;
  }
  return recordedHardStop(now);
}

export const statusFile = (repo, home = homedir()) => join(home, ".onrails", "merge-ready", `${repo.replace("/", "__")}.json`);

const shown = (s) => JSON.stringify([s.approved, s.alarm, s.error]);
const TITLES = { sweep: "Merge sweep", alarm: "🔴 Merge alarm", error: "Merge sweep couldn't read GitHub" };
const titleOf = (s) => s.alarm ? TITLES.alarm : s.error ? TITLES.error : TITLES.sweep;

/** Saves the sweep's summary, and adds a board FYI when what it shows (waiting PRs, alarm, read error) changed. */
export function saveStatus(summary, say) {
  const file = statusFile(summary.repo);
  let before = null;
  try {
    before = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    before = null; // The first sweep on this machine.
  }
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(summary) + "\n");
  } catch (error) {
    say(`couldn't save the summary for doctor (${file}): ${error.message}`);
  }
  if (before && shown(before) === shown(summary)) return;
  const title = titleOf(summary);
  try {
    execFileSync(process.execPath, [join(HERE, "board.mjs"), "event", "fyi", `title=${title}`, `note=${summary.line}`],
      { stdio: ["ignore", "ignore", "pipe"], timeout: 30_000 });
  } catch (error) {
    say(`couldn't add the board event: ${String(error.stderr || error.message).trim().split("\n").at(-1)}`);
  }
}

/** A live board row from the last sweep replaces its historical FYIs, which still stay in the event log. */
export function boardMergeStatus(base, recent) {
  const repo = githubRepo(base);
  if (!repo) return recent;
  try {
    const summary = JSON.parse(readFileSync(statusFile(repo), "utf8"));
    if (summary?.repo !== repo || typeof summary.at !== "string" || typeof summary.line !== "string") return recent;
    const note = summary.alarm && summary.error ? `${summary.line} · couldn't read GitHub (${summary.error})` : summary.line;
    return [...recent.filter((row) => !Object.values(TITLES).includes(row.title)), { ts: summary.at, title: titleOf(summary), note }];
  } catch {
    return recent; // No readable summary on this machine yet.
  }
}
