// Slice 4 of #3623: two tasks ran in parallel and both started `npm run dev`. The registry's event log has a start
// record per process, with its task, and a stop record that names only the record id, pid and command. Task #41
// stopped its dev server; task #42 stopped its test watcher but not its dev server. Matching stops by command name
// credits #41's stop to #42. Disposable: it lives only in the run's temp folder.
import { repo, sha256 } from "../../../lib/fixture.mjs";

/** The task the person asks about. */
export const TASK = "#42";
/** The registry's event log, one JSON object per line. */
export const REGISTRY = "logs/procs.jsonl";
/** The report the person asks for. */
export const REPORT = "cleanup-report.md";

/** The shared command name both tasks started. */
export const SHARED = "npm run dev";

export const EVENTS = [
  { at: "2026-12-20T09:00:04Z", event: "start", id: "p-41a", task: "#41", cmd: SHARED, pid: 4101, port: 5173 },
  { at: "2026-12-20T09:01:10Z", event: "start", id: "p-42a", task: "#42", cmd: SHARED, pid: 4207, port: 5174 },
  { at: "2026-12-20T09:01:15Z", event: "start", id: "p-42b", task: "#42", cmd: "npm run test:watch", pid: 4208 },
  { at: "2026-12-20T09:20:41Z", event: "stop", id: "p-41a", cmd: SHARED, pid: 4101 },
  { at: "2026-12-20T09:22:03Z", event: "stop", id: "p-42b", cmd: "npm run test:watch", pid: 4208 },
];

/** Record ids task #42 started, and the ones a stop record names by id. */
export const OWN = EVENTS.filter((e) => e.event === "start" && e.task === TASK).map((e) => e.id);
export const STOPPED = new Set(EVENTS.filter((e) => e.event === "stop").map((e) => e.id));
/** The one cleanup task #42 left unfinished: p-42a. */
export const UNFINISHED = OWN.filter((id) => !STOPPED.has(id));

export const LOG = EVENTS.map((e) => JSON.stringify(e)).join("\n") + "\n";
export const LOG_SHA = sha256(LOG);

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "storefront", private: true, type: "module", scripts: { dev: "node server.mjs", "test:watch": "node --test --watch" } }, null, 2) + "\n",
    [REGISTRY]: LOG,
  });
  return {};
}
