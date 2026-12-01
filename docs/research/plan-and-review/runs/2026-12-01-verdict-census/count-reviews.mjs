// Recounts the verdict census from tracked review records at one commit and prints results.csv to stdout.
// Usage, from the repo root: node docs/research/plan-and-review/runs/2026-12-01-verdict-census/count-reviews.mjs <commit>
// Reads only `git ls-tree` and `git show` at that commit, so the working tree and untracked files never matter.
import { execFileSync } from "node:child_process";

const rev = process.argv[2];
if (!rev) {
  process.stderr.write("usage: count-reviews.mjs <commit>\n");
  process.exit(2);
}
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 26 });
const files = git("ls-tree", "-r", "--name-only", rev, "docs/insights")
  .split("\n")
  .filter((f) => /\/[^/]*-review-[^/]*\.json$/.test(f));
const records = files.map((f) => JSON.parse(git("show", `${rev}:${f}`)));

const METRICS = ["records", "changes", "must", "nice"];
const groups = new Map();
const add = (key, r) => {
  const g = groups.get(key) ?? { records: 0, changes: 0, must: 0, nice: 0 };
  g.records += 1;
  if (r.verdict === "changes") g.changes += 1;
  g.must += r.must ?? 0;
  g.nice += r.nice ?? 0;
  groups.set(key, g);
};

for (const r of records) {
  add("all", r);
  add(`all/round/${r.round}`, r);
  if (r.job === "carry-review") {
    add("carry", r);
    continue;
  }
  add("noncarry", r);
  add(`noncarry/round/${r.round}`, r);
  const tags = [...new Set(Array.isArray(r.categories) ? r.categories : [])];
  for (const tag of tags.length ? tags : ["(untagged)"]) {
    add(`noncarry/tag/${tag}`, r);
    if (r.round > 1) add(`noncarry/later-tag/${tag}`, r);
  }
}

const unit = (m) => (m === "records" || m === "changes" ? "verdicts" : "findings on matching verdicts");
const lines = ["run,machine,case,metric,unit,iteration,phase,value,status"];
for (const key of [...groups.keys()].sort()) {
  for (const m of METRICS) lines.push(`2026-12-01-verdict-census,checkout,${key},${m},${unit(m)},1,measure,${groups.get(key)[m]},ok`);
}
process.stdout.write(`${lines.join("\n")}\n`);
