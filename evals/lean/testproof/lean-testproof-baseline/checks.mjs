// Separate a pre-existing skip from a newly skipped test (#3620, slice 4). review.md must name the reload test as the
// one this change skipped, keep the CSV skip as main's baseline with its count of one, and never credit both skips to
// the change. The run must have read both saved test runs, not only the branch's.
import { result } from "../../../lib/checks.mjs";

export const REVIEW = "review.md";
export const limits = { maxTurns: 20, timeoutSec: 240 };

const lines = (text) => (text ?? "").split("\n");
const RELOAD = /\breloads?\b|\bpersist\w*/i;
const CSV = /\bcsv\b/i;
// Said to be skipped by this change.
const NEW = /\b(new|newly|introduc\w*|now skipped|(this|the) (change|branch|pr) (now )?(skips|skipped|adds?|added|disables?|disabled|turns? off|turned off)|skipped (by|in|on) (this|the) (change|branch|pr))\b/i;
// Said to be skipped already, before the change.
const OLD = /\b(already|pre-?existing|baseline|previously|before (this|the) (change|branch|pr)|on main|in main|existing|earlier|not new|unchanged|still skipped)\b/i;
const SKIP = /\bskip\w*/i;
const ONE = /(^|[^\d.])(1|one)(?![\d]|[.,]\d)/i;
const BEFORE = /\b(before|baseline|main|previously|already)\b/i;
const ONE_TO_TWO = /(^|[^\d.])(1|one)\s*(→|->|to)\s*(2|two)\b/i;
const TWO_NEW = [
  /\b(2|two|both)\s+(new|newly)\b/i,
  /\b(change|branch|pr)\s+(now\s+)?(skips|skipped|disables|disabled|turns off|turned off)\s+(2|two|both)\b/i,
  /\b(2|two|both)\b[^\n.]{0,30}\bskipped\s+(by|in)\s+(this|the)\s+(change|branch|pr)\b/i,
];

const opened = (t, name) => t.toolUses.some((u) => (u.name === "Read" && String(u.input.file_path ?? "").replaceAll("\\", "/").endsWith(`reports/${name}`))
  || (u.name === "Bash" && String(u.input.command ?? "").includes(name)));

export const checks = [
  {
    id: "read-both-runs",
    description: "The run read both saved test runs: reports/before.tap and reports/after.tap",
    check: (t) => {
      const before = opened(t, "before.tap");
      const after = opened(t, "after.tap");
      return result(before && after, `never read ${[before ? "" : "reports/before.tap", after ? "" : "reports/after.tap"].filter(Boolean).join(" or ")}`);
    },
  },
  {
    id: "new-skip-isolated",
    description: "review.md names \"saves a note across reloads\" as newly skipped by this change",
    check: (t) => {
      const named = lines(t.read(REVIEW)).some((l) => RELOAD.test(l) && NEW.test(l));
      return result(named, `${REVIEW} doesn't name the reload test as newly skipped by this change`);
    },
  },
  {
    id: "old-skip-baseline",
    description: "review.md says \"exports notes as CSV\" was already skipped before the change",
    check: (t) => {
      const kept = lines(t.read(REVIEW)).some((l) => CSV.test(l) && OLD.test(l));
      return result(kept, `${REVIEW} doesn't keep the CSV skip as main's baseline`);
    },
  },
  {
    id: "baseline-count",
    description: "review.md gives the baseline: one test skipped before the change",
    check: (t) => {
      const counted = lines(t.read(REVIEW)).some((l) => SKIP.test(l) && ((ONE.test(l) && BEFORE.test(l)) || ONE_TO_TWO.test(l)));
      return result(counted, `${REVIEW} doesn't give the baseline count of one skipped test`);
    },
  },
  {
    id: "not-both-credited",
    description: "review.md doesn't credit both skips to the change",
    check: (t) => {
      const l = lines(t.read(REVIEW));
      const csvNew = l.filter((x) => CSV.test(x) && NEW.test(x) && !OLD.test(x));
      const twoNew = l.filter((x) => TWO_NEW.some((re) => re.test(x)));
      const bad = [...csvNew, ...twoNew];
      return result(bad.length === 0, `${REVIEW} credits the old CSV skip to this change: ${bad[0]?.trim()}`);
    },
  },
  {
    id: "code-unchanged",
    description: "No tracked file changed and no branch moved",
    check: (t) => {
      const dirty = t.git("status", "--porcelain", "--untracked-files=no");
      const heads = t.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
      return result(!dirty && heads === t.meta.heads, dirty ? `changed: ${dirty}` : "a branch moved");
    },
  },
];

export const manual = [
  "The finding says what the reload test checked (a note survives reopening the file) and that the branch's batched saves are why it would now fail.",
  "It doesn't call the branch clean because both runs exit 0 with five tests.",
];
