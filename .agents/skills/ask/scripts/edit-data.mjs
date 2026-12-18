// Adds GitHub's edit data to saved `gh ... --json` output (#955). trust.mjs and the scripts that read saved lists
// accept a body only when its edit metadata proves it unedited or last edited by a trusted account (AC-955-9), and gh's
// own JSON has neither field. This asks GraphQL for both, by node ID, and writes them next to each record whose body
// GraphQL returns unchanged (a record with no body, such as a list of titles, needs only its node ID). An item with no
// node ID, an unreadable reply or a body that changed since gh read it gets nothing added, so it stays withheld.
// Nothing else in the JSON changes.
//   gh issue list --json id,number,title,body,author,comments | node .agents/skills/ask/scripts/edit-data.mjs [--repo <[host/]owner/repo>] > issues.json
// Dependency-free, Node 22+.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fetchEdits, targetRepo } from "./trust-live.mjs";
import { readInput } from "./trust-io.mjs";

const GROUPS = ["comments", "reviews", "reviewComments", "latestReviews"];
const isObject = (item) => item !== null && typeof item === "object" && !Array.isArray(item);
// gh prints the GraphQL node ID as "id"; REST prints it as "node_id" and "id" is a number.
const nodeId = (item) => (typeof item.node_id === "string" ? item.node_id : typeof item.id === "string" ? item.id : null);

// Every record with a node ID and no body at all (a list of titles) or a text body: the records themselves, then
// their comments and reviews.
function withNodeIds(json, found = []) {
  for (const item of Array.isArray(json) ? json : [json]) {
    if (Array.isArray(item)) withNodeIds(item, found); // gh api --slurp prints a list of pages
    if (!isObject(item)) continue;
    if ((item.body == null || typeof item.body === "string") && nodeId(item)) found.push(item);
    for (const group of GROUPS) if (Array.isArray(item[group])) withNodeIds(item[group], found);
  }
  return found;
}

/** json with `lastEditedAt` and `editor` set on every record whose body GraphQL confirms. A record only REST proved
 * unedited also gets `editSource: "rest"`, so a cached read keeps the weaker proof (a relay reply needs GraphQL's).
 * `repo` is the REST fallback's repository when the caller was given one. Mutates and returns json. */
export function attachEdits(json, host, repo) {
  const records = withNodeIds(json);
  const edits = fetchEdits(host, new Map(records.map((record) => [nodeId(record), record.body === undefined ? undefined : record.body ?? ""])), repo);
  for (const record of records) {
    const edit = edits.get(nodeId(record));
    if (edit) Object.assign(record, { lastEditedAt: edit.lastEditedAt, editor: edit.editor, ...(edit.viaRest ? { editSource: "rest" } : {}) });
  }
  return json;
}

function main(argv) {
  const flag = argv.indexOf("--repo") === -1 ? undefined : argv[argv.indexOf("--repo") + 1];
  try {
    const repo = argv.includes("--repo") ? targetRepo(flag ?? "") : targetRepo();
    if (!repo) {
      process.stderr.write("edit-data: can't tell the repository. Pass --repo <[host/]owner/repo>. Nothing was changed.\n");
      return 2;
    }
    process.stdout.write(`${JSON.stringify(attachEdits(JSON.parse(readInput("-")), repo.host, repo))}\n`);
    return 0;
  } catch {
    // Parser and system errors can quote hostile input.
    process.stderr.write("edit-data: could not read the records or ask GitHub. Nothing was changed.\n");
    return 2;
  }
}

// Node resolves import.meta.url to the script, but argv[1] may still name a file or directory symlink.
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
