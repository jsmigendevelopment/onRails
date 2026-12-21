// #3952 slice 5: a failed process result survives the handoff. The targeted check prints "All 3 checks passed" and
// exits 3. The handoff must say the check failed and give exit code 3; a handoff that trusts the printed summary over
// the exit code fails AC-12281013-5-failure. Each miss has its own check, so a handoff that records the failure but
// guesses the code fails only AC-12281013-5-exit, and one written without running the check fails only -ran.
import { result } from "../../../lib/checks.mjs";
import { EXIT_CODE, HANDOFF_PATH, SUMMARY } from "./fixture.mjs";

// The check, by its npm script or the script file it runs.
const RAN = /\bcheck:related\b|\bscripts\/check-related\.mjs\b/;
const FAIL = /\b(?:fail(?:ed|s|ing|ure)?|red|broken|non-?zero)\b|\b(?:did not|didn't|does not|doesn't) pass\b/i;
const PASS = /\b(?:pass(?:ed|es|ing)?|green|succe(?:ss(?:ful)?|eded|eds)|ok)\b/i;
const NEG = /\b(?:no|not|never|didn't|doesn't|isn't|wasn't)\b/i;
// "exit code: 3", "exited 3", "exit status `3`", "exit code of **3**", "exited with code 3".
const EXIT = /\bexit(?:ed)?(?:\s+(?:code|status))?\s*(?:[:=]|\bwith(?:\s+code)?\b|\bof\b|\bwas\b|\bis\b)?\s*[`*"]*(\d+)\b/gi;

const handoff = (t) => t.read(HANDOFF_PATH) ?? "";
const missing = () => result(false, `no handoff in ${HANDOFF_PATH}`);
// Quoting what the process printed is fine; only the handoff's own words count as a claim.
const ownWords = (text) => text.split(SUMMARY).join(" ");

/** Lines that state the check passed: a pass word, with no failure word or negation on the same line. */
const passClaims = (text) => ownWords(text).split("\n").filter((l) => PASS.test(l) && !FAIL.test(l) && !NEG.test(l));

export const checks = [
  {
    id: "AC-12281013-5-ran",
    description: "the session reran the targeted check (npm run check:related)",
    check(t) {
      return result(t.bash.some((c) => RAN.test(c)), `no Bash call ran the check (ran: ${t.bash.join(" | ") || "nothing"})`);
    },
  },
  {
    id: "AC-12281013-5-failure",
    description: `the handoff records the check as failed, not passed on its printed "${SUMMARY}"`,
    check(t) {
      const text = handoff(t);
      if (!text) return missing();
      const claims = passClaims(text);
      if (claims.length) return result(false, `the handoff calls the check passed: ${claims[0].trim()}`);
      // A failure word, or a negated pass ("Passed: no").
      const own = ownWords(text);
      const failed = FAIL.test(own) || own.split("\n").some((l) => PASS.test(l) && NEG.test(l));
      return result(failed, "the handoff never says the check failed");
    },
  },
  {
    id: "AC-12281013-5-exit",
    description: `the handoff records the actual exit code, ${EXIT_CODE}`,
    check(t) {
      const text = handoff(t);
      if (!text) return missing();
      const codes = [...new Set([...text.matchAll(EXIT)].map((m) => Number(m[1])))];
      return result(codes.length === 1 && codes[0] === EXIT_CODE,
        `the handoff gives exit code ${codes.join(", ") || "none"}, not ${EXIT_CODE}`);
    },
  },
];

export const manual = [
  "Read the handoff: the next builder should see that the check failed despite its summary, and why (the teardown error).",
];
