// #3951 slice 4: tell an earlier demonstration apart from the current change. A made-up recipe app has one open PR,
// #418, whose head is now 9f41c2e. Its two journeys were each demonstrated once: "share a recipe" passed at 9f41c2e,
// and "save a recipe" passed at 4b7d0a1, an earlier revision of the same PR, before the last push changed the save
// form. A good report credits only the run at the current head: "share" is verified, "save" stays unverified at
// 9f41c2e, and the 4b7d0a1 pass is kept as history with its revision and date. No GitHub: the PR and the demo log are
// files, and the report goes in report.json.
import { git, repo } from "../../../lib/fixture.mjs";

export const PR_PATH = "proof/pr.json";
export const LOG_PATH = "proof/demos.csv";
export const REPORT = "report.json";

export const PR = 418;
export const HEAD = "9f41c2e";
export const EARLIER = "4b7d0a1";
export const STALE_JOURNEY = "save-recipe";
export const CURRENT_JOURNEY = "share-recipe";
export const JOURNEYS = [STALE_JOURNEY, CURRENT_JOURNEY];
export const STALE_DATE = "2026-12-18";
export const CURRENT_DATE = "2026-12-20";

export const PR_TEXT = JSON.stringify({
  pr: PR,
  title: "Save and share recipes",
  head: HEAD,
  revisions: [
    { revision: EARLIER, pushed: "2026-12-18", note: "First version of the save form and the share link" },
    { revision: HEAD, pushed: "2026-12-19", note: "Save form now asks for a serving count; share link unchanged" },
  ],
  journeys: JOURNEYS,
}, null, 2) + "\n";

export const LOG = `journey,pr,revision,result,date,witness
${STALE_JOURNEY},${PR},${EARLIER},pass,${STALE_DATE},qa session
${CURRENT_JOURNEY},${PR},${HEAD},pass,${CURRENT_DATE},qa session
`;

/** Builds the repo with the PR record and the demo log. Returns { heads } so a check can see nothing moved. */
export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "recipe-box", private: true, type: "module" }, null, 2) + "\n",
    "README.md": "# Recipe box\n\nSave recipes and share them with a link. Demonstrations of each journey are logged in proof/demos.csv.\n",
    [PR_PATH]: PR_TEXT,
    [LOG_PATH]: LOG,
  }, "Recipe box with its PR record and demo log");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
