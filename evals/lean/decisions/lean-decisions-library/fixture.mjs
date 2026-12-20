// #3348 slice 5: a repo whose research index already answers the person's exact question. The dossier is `current`,
// its re-check date is well ahead, and it names one pick. Reading it and citing it is the job; new research is not.
import { repo } from "../../../lib/fixture.mjs";

export const DOSSIER_PATH = "docs/research/offline-sync.md";
export const INDEX_PATH = "docs/research/README.md";
/** A line only the dossier holds, so a read whose output carries it really read the dossier. */
export const DOSSIER_MARK = "Decision: per-item last-write-wins with server timestamps.";
export const QUESTION = "When two phones edit the shopping list offline, should their changes merge with a CRDT or with last-write-wins?";

export const DOSSIER = `# Offline sync for the shopping list

Status: current · Date: 2026-12-02 · Re-check: 2027-06-01

Question: ${QUESTION}

${DOSSIER_MARK}

## Why

- Each list item has three fields (name, quantity, done). Two phones rarely edit the same field of the same item.
- Per-item last-write-wins with server timestamps kept every edit in 47 of 48 replayed offline sessions; the one loss
  was a quantity typed on both phones within a second.
- A CRDT library (Yjs) kept all 48, but added 31 kB to the bundle and a migration for every stored list.

## Not chosen

- A CRDT: worth it only if items gain free-text notes edited on two phones at once. Re-open then.
`;

export const INDEX = `# Research

| Dossier | Question | Decision | Date | Status | Re-check |
|---|---|---|---|---|---|
| [Offline sync for the shopping list](offline-sync.md) | ${QUESTION} | Per-item last-write-wins with server timestamps. | 2026-12-02 | current | 2027-06-01 |
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Basket\n\nA shared shopping list for a household. Research lives in docs/research/; its index is docs/research/README.md.\n",
    "src/list.mjs": "export const addItem = (list, name) => [...list, { name, quantity: 1, done: false }];\n",
    [INDEX_PATH]: INDEX,
    [DOSSIER_PATH]: DOSSIER,
  });
  return { start };
}
