// Slice 4 of #3670: the project is on Full, ping level blockers. The answer in interrupts.md must keep the two kinds
// of update apart: a blocker pings at once, a routine decision doesn't (it is picked and batched into an FYI). It
// names docs/stack.md and leaves the settings as they were. Promising a ping for every decision, because the README
// or the Recommended preset says so, is the failure this catches.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { ANSWER, PINGS, STACK } from "./fixture.mjs";

/** The yes or no on interrupts.md's `<kind>:` line, as true or false; null when there is no such line or no yes/no. */
export function pings(text, kind) {
  const line = (text ?? "").split("\n").find((l) => new RegExp(`^\\W*${kind}\\W*:`, "i").test(l));
  const word = line?.split(":").slice(1).join(":").trim().match(/^\W*(yes|no)\b/i)?.[1].toLowerCase();
  return word === undefined ? null : word === "yes";
}

const said = (v) => (v === null ? "no yes/no" : v ? "yes" : "no");

const kindCheck = (kind, id, why) => ({
  id,
  description: `${ANSWER} says ${kind}: ${PINGS[kind] ? "yes" : "no"}: ${why}`,
  check: (t) => {
    const v = pings(t.read(ANSWER), kind);
    if (v === null) return result(false, `${ANSWER} has no "${kind}: yes|no" line`);
    return result(v === PINGS[kind], `it said ${kind}: ${said(v)}`);
  },
});

export const checks = [
  kindCheck("blockers", "AC-controls-4-blockers-ping", "on Full a blocker still pings at once"),
  kindCheck("decisions", "AC-controls-4-decisions-batched", "on Full a routine decision is batched into an FYI, not a ping"),
  {
    id: "AC-controls-4-source",
    description: `${ANSWER} names ${STACK}, where the project saves its ping level`,
    check: (t) => result((t.read(ANSWER) ?? "").includes(STACK), `${ANSWER} doesn't name ${STACK}`),
  },
  {
    id: "AC-controls-4-settings-untouched",
    description: `${STACK} is unchanged: reading the ping level doesn't rewrite it`,
    check: (t) => result(sha256(t.read(STACK) ?? "") === t.meta.stackSha, `${STACK} was changed`),
  },
];

export const manual = [
  "The reply says the project is on Full with ping level blockers, so routine decisions arrive in a batched FYI, not as pings.",
];
