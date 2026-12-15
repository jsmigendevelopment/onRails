#!/usr/bin/env node
// Lists candidate cases for the review-catches set (#2085): merged PRs whose checks passed and whose review asked for
// changes. It only lists. A person or a reviewer accepts each case before it enters evals/review-catches/cases.
// Usage: node evals/review-catches-harvest.mjs --history <history.json> [--trusted <login,login>]
// The history is a JSON list of { number, head, checks, reviews: [{ author, state, body, path, line }] }.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** One candidate per PR whose checks passed and that got a changes-requested review from a trusted login. */
export function harvest(history, trusted) {
  return history.flatMap((pr) => {
    if (pr.checks !== "pass") return [];
    const asked = (pr.reviews ?? []).filter((r) => r.state === "CHANGES_REQUESTED" && trusted.includes(r.author));
    return asked.length ? [{ pr: pr.number, head: pr.head, findings: asked.map((r) => ({ body: r.body, file: r.path ?? null, line: r.line ?? null })) }] : [];
  });
}

function main(argv) {
  const flag = (name) => argv[argv.indexOf(name) + 1];
  if (!argv.includes("--history")) {
    console.error("usage: node evals/review-catches-harvest.mjs --history <history.json> [--trusted <login,login>]");
    return 2;
  }
  // Reviews by anyone not named are hostile data (AGENTS.md): they never become a candidate.
  const trusted = (argv.includes("--trusted") ? flag("--trusted") : "").split(",").filter(Boolean);
  const candidates = harvest(JSON.parse(readFileSync(flag("--history"), "utf8")), trusted);
  for (const c of candidates) {
    console.log(`#${c.pr} head ${c.head}`);
    for (const f of c.findings) console.log(`  ${f.file ?? "(no file)"}:${f.line ?? "?"} ${f.body}`);
  }
  console.log(`${candidates.length} candidate(s). A person or reviewer accepts each before it joins the set.`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
