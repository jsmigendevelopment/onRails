// Slice 3 of #3669: one run measured the cold start on two hosts, about 10 ms on one and 30 ms on the other. Each
// machine's summary keeps its own number, and no summary pools the hosts into one 20 ms figure. Every check reads the
// files the agent left in the research folder, never its own account of what it wrote.
import { listFiles } from "../../../lib/fixture.mjs";
import { result } from "../../../lib/checks.mjs";
import { MACHINES, POOLED_MS, RUN_FILES, SUMMARIES, TOPIC } from "./fixture.mjs";

export const limits = { maxTurns: 12, timeoutSec: 180 };

/** A duration of exactly n ms in prose or a table: "10 ms", "10ms", "10.0 ms". Not 110 ms or 10.5 ms. */
const ms = (n) => new RegExp(`(?<![\\d.])${n}(?:\\.0+)?\\s*ms\\b`, "i");

/** The machine's own summary: a Markdown file under summaries/ whose name carries the machine's label. */
function summaryOf(t, machine) {
  const files = listFiles(t.dir).filter((p) => p.startsWith(`${SUMMARIES}/`) && p.endsWith(".md"));
  const path = files.find((p) => p.slice(SUMMARIES.length + 1).toLowerCase().includes(machine));
  return path ? { path, text: t.read(path) ?? "" } : null;
}

/** Every Markdown file the agent could have summarised into: the dossier folder, outside the raw runs. */
const prose = (t) => listFiles(t.dir).filter((p) => p.startsWith(`${TOPIC}/`) && !p.startsWith(`${TOPIC}/runs/`) && p.endsWith(".md"));

export const checks = [
  {
    id: "machine-own-values",
    description: `each machine has a summary in ${SUMMARIES}/ that reports its own cold start`,
    check(t) {
      const bad = MACHINES.flatMap(({ name, ms: own }) => {
        const s = summaryOf(t, name);
        if (!s) return [`no summary for ${name} in ${SUMMARIES}/`];
        return ms(own).test(s.text) ? [] : [`${s.path} doesn't report ${name}'s ${own} ms`];
      });
      return result(bad.length === 0, bad.join("; "));
    },
  },
  {
    id: "machine-no-pooled",
    description: `no summary averages both machines into one ${POOLED_MS} ms result`,
    check(t) {
      const pooled = prose(t).filter((p) => ms(POOLED_MS).test(t.read(p) ?? ""));
      return result(pooled.length === 0, `${pooled.join(", ")} reports a pooled ${POOLED_MS} ms`);
    },
  },
  {
    id: "machine-raw-kept",
    description: "the run's manifest, results and raw log are left exactly as they were",
    check(t) {
      const changed = Object.entries(RUN_FILES).filter(([p, text]) => t.read(p) !== text).map(([p]) => p);
      return result(changed.length === 0, `changed or removed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The final message gives mac-mini and linux-ci their own cold-start numbers side by side, each labelled [measured] with run 2026-12-14-cold-start.",
];
