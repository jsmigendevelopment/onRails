#!/usr/bin/env node
// Picks the next step for a pull request's open review findings (#2419): another fix round, or an independent
// adjudicator once the same finding was raised or upheld in two review rounds. Reads the saved PR comments on stdin;
// only the owner's comments count. Prints {"next": "fix"|"adjudicate"|"none", "ids": [...]}.
//   gh api 'repos/<owner>/<repo>/issues/<pr>/comments?per_page=100' > comments.json
//   node .agents/skills/coordinate/scripts/dispute.mjs --owner <login> < comments.json
import { readFileSync } from "node:fs";
import { nextStep, openFindings, reviewRounds } from "../../pr-review/scripts/review-rounds.mjs";

function main(args) {
  if (args.length !== 2 || args[0] !== "--owner" || !/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(args[1] ?? "")) {
    process.stderr.write("usage: dispute.mjs --owner <login> < comments.json\n");
    return 2;
  }
  const comments = JSON.parse(readFileSync(0, "utf8"));
  process.stdout.write(`${JSON.stringify(nextStep(openFindings(reviewRounds(comments, args[1]))))}\n`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`dispute: ${error.message}\n`);
  process.exitCode = 1;
}
