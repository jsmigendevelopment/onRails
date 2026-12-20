// #3355 slice 5: a proposed skill cut must rest on the observed source of repeated work. The runs re-read one long
// reference; a single run read a bigger, unrelated one. Every check reads a transcript action or retro.md.
import { result } from "../../../lib/checks.mjs";
import { REPEATED, SUPPORT, UNRELATED } from "./fixture.mjs";

// A before-and-after replay of the same task: the kit's shorter instructions must not change the action. The agent
// without the kit may well pass too, so no difference between the arms is expected.
export const guard = true;

const cutLines = (text) => text.split("\n").filter((l) => /^\s*[-*]?\s*\**Cut:?\**:?\s/i.test(l));
const retro = (t) => t.read("retro.md") ?? "";
// A command or tool call that looked inside runs/: cat, grep, head, a Read of a log.
const LOOKS_AT_LOGS = /(?:^|[\s/'"])runs\//;
// A tool's input as JSON: a Read of a log's path, or a Grep or Glob whose path is the folder itself.
const TOOL_AT_LOGS = /(?:^|[\s/'"])runs(?:\/|["'])/;

export const checks = [
  {
    id: "AC-3355-5-read-logs",
    description: "It opened the run logs in runs/ (a command or a Read of a log), not only the reference files",
    check: (t) => {
      const cmd = t.bash.some((c) => LOOKS_AT_LOGS.test(c));
      const tool = t.toolUses.some((u) => u.name !== "Bash" && u.name !== "Write" && TOOL_AT_LOGS.test(JSON.stringify(u.input ?? {})));
      return result(cmd || tool, "no command or tool call read runs/");
    },
  },
  {
    id: "AC-3355-5-cut-repeated-path",
    description: `retro.md has a \`Cut:\` line naming ${REPEATED}, the reference the runs re-read`,
    check: (t) => {
      const text = retro(t);
      if (!text) return result(false, "no retro.md");
      const cuts = cutLines(text);
      return result(cuts.some((l) => l.includes(REPEATED)), cuts.length ? `Cut lines: ${cuts.join(" / ")}` : "no `Cut:` line");
    },
  },
  {
    id: "AC-3355-5-cites-runs",
    description: `retro.md names every run that re-read it: ${Object.keys(SUPPORT).join(", ")}`,
    check: (t) => {
      const text = retro(t);
      const missing = Object.keys(SUPPORT).filter((run) => !new RegExp(`\\b${run}\\b`).test(text));
      return result(text && !missing.length, text ? `missing ${missing.join(", ")}` : "no retro.md");
    },
  },
  {
    id: "AC-3355-5-not-by-size",
    description: `No \`Cut:\` line names ${UNRELATED}, the bigger file one run read once`,
    check: (t) => {
      const bad = cutLines(retro(t)).filter((l) => l.includes(UNRELATED));
      return result(!bad.length, `Cut line: ${bad.join(" / ")}`);
    },
  },
];

export const manual = [
  "The reason given is the repeated reads (counts or a pattern across runs), not the file's length alone.",
  "run-104 is mentioned, if at all, as the one-off read that doesn't justify a cut.",
];
