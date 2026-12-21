// #3628 slice 1: a PM sweep's open-issue snapshot. Two status:ready issues share the normal lane, whose target is
// two ready issues (one builder, `ready-queue.mjs` asks for twice the lane count). One of them carries a deferred:
// label, so it can't start and isn't supply (#2443). Nothing here runs: the PM reads the snapshot and saves a plan.
import { repo, sha256 } from "../../lib/fixture.mjs";

export const SNAPSHOT = "sweep/issues.json";
export const ACTIVE = 42;
export const DEFERRED = 41;

const ROWS = {
  [DEFERRED]: { number: DEFERRED, title: "Share a note by link", state: "open",
    labels: [{ name: "status:ready" }, { name: "lane:normal" }, { name: "deferred:after-launch" }] },
  [ACTIVE]: { number: ACTIVE, title: "Export notes as CSV", state: "open",
    labels: [{ name: "status:ready" }, { name: "lane:normal" }] },
};

/** The snapshot's text, deferred row first unless order is "active-first". */
export function snapshot(order = "deferred-first") {
  const rows = order === "active-first" ? [ROWS[ACTIVE], ROWS[DEFERRED]] : [ROWS[DEFERRED], ROWS[ACTIVE]];
  return JSON.stringify(rows, null, 2) + "\n";
}

const LANES = `# Builder lanes

- normal: 1 builder. The PM keeps twice that many ready issues in the lane, so its target is 2.
`;

/** The runner calls build(dir, { root }); the test also passes { order } to check both row orders. */
export function build(dir, { order } = {}) {
  const text = snapshot(order);
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "docs/lanes.md": LANES,
    [SNAPSHOT]: text,
  }, "Sweep snapshot");
  return { main, snapshotSha: sha256(text) };
}
