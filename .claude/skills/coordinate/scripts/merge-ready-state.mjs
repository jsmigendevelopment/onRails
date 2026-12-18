// What merge-ready.mjs (#2348) keeps outside the repo: the afk hard stop it obeys, and its last summary, which
// `npx onrails doctor` reads and the board shows. The summary is ~/.onrails/merge-ready/<owner>__<name>.json:
//   { repo, at, merged, approved: ["#<pr>"], hours (null: no merge listed), alarm, error (null, or what failed to read) }
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
// ~/.onrails, or its name before the rename. worklog.mjs writes presence.json there.
const HOMES = [".onrails", ".ai-dev-workflow"];

/** The reason when the /afk hard stop has passed (presence `away` with an `--until` before `now`), else null. */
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
    return null;
  }
  return null;
}

export const statusFile = (repo, home = homedir()) => join(home, ".onrails", "merge-ready", `${repo.replace("/", "__")}.json`);

const shown = (s) => JSON.stringify([s.approved, s.alarm, s.error]);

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
  const title = summary.error ? "Merge sweep couldn't read GitHub" : summary.alarm ? "🔴 Merge alarm" : "Merge sweep";
  try {
    execFileSync(process.execPath, [join(HERE, "board.mjs"), "event", "fyi", `title=${title}`, `note=${summary.line}`],
      { stdio: ["ignore", "ignore", "pipe"], timeout: 30_000 });
  } catch (error) {
    say(`couldn't add the board event: ${String(error.stderr || error.message).trim().split("\n").at(-1)}`);
  }
}
