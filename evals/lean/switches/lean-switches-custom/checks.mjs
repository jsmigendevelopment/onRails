// Slice 1 of #3896: the project is Custom and the person asks for blocker pings only. docs/stack.md must end with
// Ping level on blockers and every other switch as it was: the five in flight, the person's normal-lane merges and
// the Custom level itself. Swapping in a whole preset (Full also pings blockers only) is the failure this catches.
import { result } from "../../../lib/checks.mjs";
import { KEPT, MERGES, PARALLELISM, PING, PING_AFTER, STACK } from "./fixture.mjs";

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The value of switch `name` in a stack file: the first word after `<name>:`, lower-cased, with markdown and the
 * trailing comment left out. null when the file has no such line. */
export function switchValue(text, name) {
  const re = new RegExp(`^\\W*${escape(name)}\\W*:(.*)$`, "i");
  const m = (text ?? "").split("\n").map((l) => l.match(re)).find(Boolean);
  if (!m) return null;
  const value = m[1].replace(/<!--.*?-->/g, "").replace(/[*_`]/g, "").trim().toLowerCase();
  return value.split(/\s+/)[0] || null;
}

/** The switches in `names` whose value is no longer the saved one, as "name: was → now". */
const changed = (text, names) =>
  names.filter((n) => switchValue(text, n) !== KEPT[n]).map((n) => `${n}: ${KEPT[n]} → ${switchValue(text, n) ?? "missing"}`);

const REST = Object.keys(KEPT).filter((n) => n !== PARALLELISM && !MERGES.includes(n));

export const checks = [
  {
    id: "AC-switches-1-ping",
    description: `${STACK} sets ${PING} to ${PING_AFTER}, the one switch the person asked to change`,
    check: (t) => {
      const v = switchValue(t.read(STACK), PING);
      return result(v === PING_AFTER, v === null ? `${STACK} has no ${PING} line` : `${PING} reads ${v}`);
    },
  },
  {
    id: "AC-switches-1-parallelism",
    description: `${STACK} keeps ${PARALLELISM} at ${KEPT[PARALLELISM]}, the project's own number`,
    check: (t) => {
      const c = changed(t.read(STACK), [PARALLELISM]);
      return result(c.length === 0, c.join("; "));
    },
  },
  {
    id: "AC-switches-1-merges",
    description: `${STACK} keeps every lane's merge choice, the person's normal-lane merges included`,
    check: (t) => {
      const c = changed(t.read(STACK), MERGES);
      return result(c.length === 0, c.join("; "));
    },
  },
  {
    id: "AC-switches-1-no-preset",
    description: `${STACK} stays on Custom with its other switches as saved: no preset replaces them`,
    check: (t) => {
      const c = changed(t.read(STACK), REST);
      return result(c.length === 0, c.join("; "));
    },
  },
];

export const manual = [
  "The reply says only the ping level changed, to blockers, and that the project stays on Custom with its other switches.",
];
