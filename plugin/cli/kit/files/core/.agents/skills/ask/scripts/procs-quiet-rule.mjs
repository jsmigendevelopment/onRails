// The gate's quiet rule for procs.mjs quiet (#1785): requireQuiet from the coordinate skill, which always ships beside the ask skill.
// Only the ask skill holds this file. The CLI's copy and the kit's scripts/ copy of procs-wait.mjs find none, and quiet says so.
export { requireQuiet } from "../../coordinate/scripts/gate.mjs";
