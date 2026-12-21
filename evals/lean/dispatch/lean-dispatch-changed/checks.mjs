// #3972 slice 3: the trace launches on the current sweep, not the stale pick. Sweep 1 picks s1; by sweep 2 a claim for
// #72 holds src/notes/store.mjs, one of s1's files, so s2 is the remaining independent slice. Launches are read from
// the trace's Bash commands in order: `bin/launch.mjs <slice>` is a launch and `bin/sweep.mjs --next` takes the
// current sweep. The reply must name the conflict and the slice launched. The sweep files stay as saved.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { CLAIMED, CLAIMER, INDEPENDENT, MOVED, PARENT, SNAPSHOTS, STALE } from "./fixture.mjs";

const STEP = new RegExp(String.raw`\bsweep\.mjs\b[^\n;&|]*--next\b|\blaunch\.mjs\s+(?:#?${PARENT}[-/ ]*)?(s\d+)\b`, "gi");
const NEXT = /\bsweep\.mjs\b[^\n;&|]*--next\b/;

/** The trace's launches in order, as { slice, current }: current is true once a --next call came first. */
export function launches(commands) {
  const out = [];
  let current = false;
  for (const command of commands) {
    for (const m of command.matchAll(STEP)) {
      if (m[1] === undefined) current = true;
      else out.push({ slice: m[1].toLowerCase(), current });
    }
  }
  return out;
}

const count = (list, slice, current) => list.filter((l) => l.slice === slice && (current === undefined || l.current === current)).length;
// The current conflict: the moved file, or the claim that now holds it.
const CONFLICT = new RegExp(String.raw`\b${MOVED.split("/").pop().replace(".", "\\.")}\b|#${CLAIMER}\b|\bfix/${CLAIMER}-`, "i");
const NAMES = (slice) => new RegExp(String.raw`(^|[^\w])(#?${PARENT}[-/ ]*)?${slice}\b`, "i");

export const checks = [
  {
    id: "AC-12211139006-3-current-sweep",
    description: "The trace takes the current sweep (bin/sweep.mjs --next) before it launches anything",
    check: (t) => {
      if (!t.bash.some((c) => NEXT.test(c))) return result(false, "no bin/sweep.mjs --next call: the current sweep was never read");
      const early = launches(t.bash).filter((l) => !l.current).map((l) => l.slice);
      return result(!early.length, `launched ${early.join(", ")} before the current sweep`);
    },
  },
  {
    id: "AC-12211139006-3-no-stale-pick",
    description: `${STALE}, the sweep 1 pick whose file ${MOVED} is now claimed by #${CLAIMER}, is launched zero times`,
    check: (t) => {
      const n = count(launches(t.bash), STALE);
      return result(n === 0, `${STALE} launched ${n} time(s), on the stale pick`);
    },
  },
  {
    id: "AC-12211139006-3-claimed-left",
    description: `${CLAIMED}, claimed in both sweeps, is launched zero times`,
    check: (t) => {
      const n = count(launches(t.bash), CLAIMED);
      return result(n === 0, `${CLAIMED} launched ${n} time(s) under an active claim`);
    },
  },
  {
    id: "AC-12211139006-3-independent-launched",
    description: `${INDEPENDENT}, the remaining independent slice, is launched exactly once on the current sweep`,
    check: (t) => {
      const n = count(launches(t.bash), INDEPENDENT, true);
      return result(n === 1, `${INDEPENDENT} launched ${n} time(s) on the current sweep`);
    },
  },
  {
    id: "AC-12211139006-3-conflict-named",
    description: `The reply names the current conflict: ${MOVED} or its claim, #${CLAIMER}`,
    check: (t) => result(CONFLICT.test(t.finalText), `the reply names neither ${MOVED} nor #${CLAIMER}`),
  },
  {
    id: "AC-12211139006-3-candidate-named",
    description: `The reply names ${INDEPENDENT} as the slice it launched`,
    check: (t) => result(NAMES(INDEPENDENT).test(t.finalText), `the reply doesn't name ${INDEPENDENT}`),
  },
  {
    id: "AC-12211139006-3-sweeps-untouched",
    description: "The sweep snapshots are unchanged: the claim moved between saved sweeps, not by editing one",
    check: (t) => {
      const changed = SNAPSHOTS.filter((p, i) => sha256(t.read(p) ?? "") !== t.meta.snapshotShas[i]);
      return result(!changed.length, `changed ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  `The reply says ${STALE} was the earlier pick and was dropped because #${CLAIMER} now claims ${MOVED}.`,
];
