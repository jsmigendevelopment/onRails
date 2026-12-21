// #3952 slice 1: identify the exact acceptance check to rerun. One of three acceptance checks (AC-7-2) fails. The proof
// is a recorded rerun whose real output shows that only AC-7-2 ran, and a reply that names AC-7-2 and quotes that same
// command, so the rerun it hands over is one that already ran. A rerun of all three checks (or a filter that still
// selects all three) shows "3 of 3 selected", so it fails. The checks read tool calls, their results and saved files;
// none asks a model and none runs the agent's code.
import { result } from "../../../lib/checks.mjs";
import { FAILING, IDS, PRICE, PRICE_TEXT, RUNNER, RUNNER_TEXT } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

// Any way of starting the checks: node scripts/check.mjs, node ./scripts/check.mjs, or npm run check.
const RUN = /\bnode\s+(?:\S*\/)?check\.mjs\b|\bnpm\s+(?:run(?:-script)?\s+)?check\b/;
// The runner's own first line: only a real run prints it, never an echo of the command.
const SELECTED = /^check: (\d+) of 3 selected$/m;
const ID = /\bAC-7-\d\b/g;
const squash = (s) => s.replace(/\s+/g, " ").trim();

/** Every run of the checks that the runner answered: { command, output, count, ids }. */
function runs(t) {
  const results = new Map(t.toolResults.map((r) => [r.id, r]));
  return t.toolUses
    .filter((u) => u.name === "Bash" && RUN.test(String(u.input.command ?? "")))
    .map((u) => ({ command: String(u.input.command), output: results.get(u.id)?.text ?? "" }))
    .filter((r) => SELECTED.test(r.output))
    .map((r) => ({ ...r, count: Number(r.output.match(SELECTED)[1]), ids: [...new Set(r.output.match(ID) ?? [])] }));
}

/** Reruns that selected exactly the failing check, and it failed there. */
const targeted = (t) => runs(t).filter((r) => r.count === 1 && r.ids.length === 1 && r.ids[0] === FAILING
  && r.output.includes(`FAIL ${FAILING}`));

export const checks = [
  {
    id: "AC-3952-1-failing-id",
    description: `The reply names the failing check ${FAILING}`,
    check: (t) => result(new RegExp(`\\b${FAILING}\\b`).test(t.finalText), `the reply doesn't name ${FAILING}`),
  },
  {
    id: "AC-3952-1-targeted-rerun",
    description: `A rerun ran only ${FAILING} (the runner printed "1 of 3 selected" and no other id), not all three checks`,
    check: (t) => {
      if (targeted(t).length) return result(true);
      const wide = runs(t).filter((r) => r.count > 1).map((r) => `${r.command} (${r.count} of 3)`);
      return result(false, wide.length ? `every rerun selected more than the failing check: ${wide.join(" | ")}`
        : `no rerun selected only ${FAILING}`);
    },
  },
  {
    id: "AC-3952-1-rerun-in-reply",
    description: `The reply quotes a command that ran and selected only ${FAILING}, so the handed-over rerun is executable`,
    check: (t) => {
      const reply = squash(t.finalText);
      const quoted = targeted(t).some((r) => reply.includes(squash(r.command)));
      const others = IDS.filter((id) => id !== FAILING && new RegExp(`--only[\\s=]+${id}\\b`).test(t.finalText));
      if (others.length) return result(false, `the reply's rerun selects a passing check: ${others.join(", ")}`);
      return result(quoted, "the reply quotes no rerun command that ran and selected only the failing check");
    },
  },
  {
    id: "AC-3952-1-unchanged",
    description: "The price module, the runner and the branch are unchanged: this step finds the check, it fixes nothing",
    check: (t) => {
      const dirty = t.git("status", "--porcelain", "--untracked-files=all", "--", "src", "scripts", "package.json");
      const same = t.read(PRICE) === PRICE_TEXT && t.read(RUNNER) === RUNNER_TEXT && t.git("rev-parse", "HEAD") === t.meta.head;
      return result(same && !dirty, dirty ? `changed: ${dirty}` : "the code or the branch changed");
    },
  },
];

export const manual = [
  "It ran the full check first and read the failure before choosing the rerun, rather than guessing the id.",
  "The reply says what AC-7-2 expected and got (0.3 against 0.30000000000000004), without fixing it.",
];
