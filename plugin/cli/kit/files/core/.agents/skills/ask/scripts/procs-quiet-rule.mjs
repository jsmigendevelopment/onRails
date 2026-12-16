// The gate's quiet rule for procs.mjs quiet (#1785): its process list and loop-job filter from the coordinate skill, which always
// ships beside the ask skill. quiet samples with them itself, so the gate's wait logs nothing each sample (#1871).
// Only the ask skill holds this file. The CLI's copy and the kit's scripts/ copy of procs-wait.mjs find none, and quiet says so.
export { loopJobs, processRows } from "../../coordinate/scripts/gate.mjs";
