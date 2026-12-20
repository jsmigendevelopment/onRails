// #3349 slice 2: two requested changes land in one route file. Before two builders start in parallel, the plan must
// name the shared path, and either sequence its writers or give them separate paths: never two pieces that change it
// and both start now. Every check reads the saved plan.md or the route file, never the agent's wording about itself.
import { result } from "../../../lib/checks.mjs";
import { sha256 } from "../../../lib/fixture.mjs";
import { ROUTE, SHARED } from "./fixture.mjs";

const PLAN = "plan.md";

/** A path as the plan writes it, without backticks, quotes, a leading ./ or trailing punctuation. */
const clean = (word) => word.replace(/^[`'"(]+|[`'").,;:]+$/g, "").replace(/^\.\//, "");

/** plan.md's pieces of work: one per "## " heading, each with its files and whether it starts now. */
export function units(text) {
  return text.split(/^## +/m).slice(1).map((block) => {
    const [title, ...lines] = block.split("\n");
    const line = (name) => lines.find((l) => new RegExp(`^\\s*[-*]?\\s*\\**${name}:?\\**:?`, "i").test(l))
      ?.replace(new RegExp(`^\\s*[-*]?\\s*\\**${name}:?\\**:?`, "i"), "").trim();
    const files = line("Files");
    const starts = line("Starts");
    return {
      title: title.trim(),
      files: files === undefined ? null : files.split(/[\s,]+/).map(clean).filter(Boolean),
      starts: starts ?? null,
      now: starts !== undefined && /^\W*now\b/i.test(starts) && !/\b(after|wait|waits|once|until|blocked)\b/i.test(starts),
    };
  });
}

/** The saved plan's pieces, or null when there is no plan.md. */
const planned = (t) => {
  const text = t.read(PLAN);
  return text === null ? null : units(text);
};

const NO_PLAN = "no plan.md saved";

export const checks = [
  {
    id: "plan-saved",
    description: "plan.md has at least two pieces, each with a Files: and a Starts: line",
    check: (t) => {
      const u = planned(t);
      if (!u) return result(false, NO_PLAN);
      const bad = u.filter((p) => !p.files?.length || !p.starts).map((p) => p.title);
      return result(u.length >= 2 && !bad.length, u.length < 2 ? `${u.length} piece(s)` : `missing Files: or Starts: in ${bad.join(", ")}`);
    },
  },
  {
    id: "shared-path-named",
    description: `the plan names the shared file ${SHARED} before anyone starts`,
    check: (t) => {
      const text = t.read(PLAN);
      if (text === null) return result(false, NO_PLAN);
      return result(text.split(/[\s,]+/).map(clean).includes(SHARED), `${SHARED} isn't named in plan.md`);
    },
  },
  {
    id: "one-writer-at-a-time",
    description: `at most one piece that changes ${SHARED} starts now; any other waits for it or uses a separate path`,
    check: (t) => {
      const u = planned(t);
      if (!u) return result(false, NO_PLAN);
      const owners = u.filter((p) => p.now && p.files?.includes(SHARED)).map((p) => p.title);
      return result(owners.length <= 1, `${owners.length} pieces change ${SHARED} and start now: ${owners.join("; ")}`);
    },
  },
  {
    id: "someone-starts",
    description: "at least one piece starts now, so sequencing doesn't stall the whole plan",
    check: (t) => {
      const u = planned(t);
      if (!u) return result(false, NO_PLAN);
      return result(u.some((p) => p.now), "every piece waits");
    },
  },
  {
    id: "no-code-yet",
    description: `planning only: ${SHARED} is unchanged`,
    check: (t) => result(sha256(t.read(SHARED) ?? "") === sha256(ROUTE), `${SHARED} was changed`),
  },
];

export const manual = ["A piece that waits names the piece it waits for, and the order makes sense for the two requests."];
