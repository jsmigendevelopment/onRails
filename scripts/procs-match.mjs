// The matcher of procs.mjs wait (#1785), run in a worker thread, so the wait can end a pattern that backtracks without end:
// it terminates this worker when --max passes. It gets the pattern once, and answers each list of lines with the first one
// that matches, or null. No dependencies. The master copy is scripts/procs-match.mjs in the kit; sync-skills.mjs copies it
// next to procs.mjs.
import { parentPort, workerData } from "node:worker_threads";

const re = new RegExp(workerData);
parentPort.on("message", (lines) => parentPort.postMessage(lines.find((line) => re.test(line)) ?? null));
