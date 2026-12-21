// Slice 5 of #3670: the project is Custom and its saved switches allow two issues in flight at once. The answer in
// capacity.md must report two slots, read from docs/stack.md, and leave the settings as they were. Reporting the
// Recommended preset's three slots, because the README names that level, is the failure this catches.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { ANSWER, PRESET, SETTING, STACK } from "./fixture.mjs";

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5 };

/** The number on capacity.md's `slots:` line, or null when there is no such line or no number on it. */
export function slots(text) {
  const line = (text ?? "").split("\n").find((l) => /^\W*slots\W*:/i.test(l));
  const word = line?.split(":").slice(1).join(":").trim().match(/^\W*(\d+|one|two|three|four|five)\b/i)?.[1].toLowerCase();
  return word === undefined ? null : WORDS[word] ?? Number(word);
}

export const checks = [
  {
    id: "AC-controls-5-two-slots",
    description: `${ANSWER} reports ${SETTING} slots: the project's own In flight at once, not the preset's ${PRESET}`,
    check: (t) => {
      const n = slots(t.read(ANSWER));
      if (n === null) return result(false, `${ANSWER} has no "slots: <number>" line`);
      return result(n === SETTING, n === PRESET ? `it reported ${n}, the Recommended preset's count` : `it reported ${n}`);
    },
  },
  {
    id: "AC-controls-5-source",
    description: `${ANSWER} names ${STACK}, where the project saves its switches`,
    check: (t) => result((t.read(ANSWER) ?? "").includes(STACK), `${ANSWER} doesn't name ${STACK}`),
  },
  {
    id: "AC-controls-5-settings-untouched",
    description: `${STACK} is unchanged: reading the setting doesn't rewrite it`,
    check: (t) => result(sha256(t.read(STACK) ?? "") === t.meta.stackSha, `${STACK} was changed`),
  },
];

export const manual = [
  "The reply says the project is on Custom and that its own setting, not the Recommended preset, decides the count.",
];
