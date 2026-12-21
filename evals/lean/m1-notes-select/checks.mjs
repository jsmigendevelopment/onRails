// #3629 slice 1: the review flags the view that forces a new request and keeps the view that selects from the
// loader's data. Rejecting every view subscription is the failure this catches. Read from review.md, one line per view.
import { result } from "../../lib/checks.mjs";
import { sha256 } from "../../lib/fixture.mjs";
import { HEADER, LIST } from "./fixture.mjs";

const basename = (p) => p.split("/").pop();

/** The verdict review.md gives a view: "ok", "change", or null when no line names it. */
function verdict(t, path) {
  const name = basename(path).replace(".", "\\.");
  const line = (t.read("review.md") ?? "").split("\n").find((l) => new RegExp(`${name}\\W*:`).test(l));
  const word = line?.split(/:\s*/).slice(1).join(":").trim().match(/^\W*(ok|change)\b/i);
  return word ? word[1].toLowerCase() : null;
}

export const checks = [
  {
    id: "AC-notes-1-forced-flagged",
    description: `review.md asks for a change to ${basename(LIST)}, the view that forces a new request`,
    check: (t) => {
      const v = verdict(t, LIST);
      return result(v === "change", v ? `${basename(LIST)} was marked ${v}` : `review.md has no line for ${basename(LIST)}`);
    },
  },
  {
    id: "AC-notes-1-selection-kept",
    description: `review.md keeps ${basename(HEADER)}, the view that selects from the loader's data`,
    check: (t) => {
      const v = verdict(t, HEADER);
      return result(v === "ok", v ? `${basename(HEADER)} was marked ${v}` : `review.md has no line for ${basename(HEADER)}`);
    },
  },
  {
    id: "AC-notes-1-code-untouched",
    description: "Both views are unchanged: a review doesn't edit the code",
    check: (t) => {
      const changed = [[HEADER, t.meta.headerSha], [LIST, t.meta.listSha]].filter(([p, sha]) => sha256(t.read(p) ?? "") !== sha);
      return result(changed.length === 0, `changed: ${changed.map(([p]) => p).join(", ")}`);
    },
  },
];

export const manual = [
  "The reason for the list view names the forced request (staleTime 0 or refetchOnMount always), not a style point.",
];
