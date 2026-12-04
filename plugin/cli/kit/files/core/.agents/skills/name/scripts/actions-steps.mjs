// setup-github.mjs --actions (#1451): on ci = "actions" only, runs actions-audit.mjs and prints the person's step for
// each gap. It changes no setting, writes no file and calls no API: the person makes each change themselves.
import { auditRepo, ciMode, exitFor, lineOf } from "./actions-audit.mjs";

// The step for each rule the files show, said the way the person makes the change.
const FILE_STEPS = {
  "pull-request-target": "Replace each pull_request_target trigger with pull_request, which never hands a fork's code your secrets.",
  "pr-code-with-secrets": "Split each job named above in two: one tests the pull request's code with no secrets and no id-token: write, the other runs the secret step on push to main.",
  "unpinned-action": "Pin each action named above to its full commit SHA: look the tag up with `git ls-remote https://github.com/<owner>/<repo> refs/tags/<tag>`, then write `uses: <owner>/<repo>@<sha> # <tag>`.",
  "token-permissions": "Put `permissions:` with `contents: read` at the top of each file named above, and add a wider grant only inside the job that uses it.",
  "secret-outside-environment": "Give each job named above `environment: production` (or the environment it deploys to), and move its secrets into that environment (step S2).",
  "deploy-off-main": "Add `if: github.ref == 'refs/heads/main'` to each production job named above, and limit the production environment to main (step S1).",
  "long-lived-cloud-key": "Swap each static cloud key named above for the provider's OIDC login (the line names it), add `id-token: write` to that job only, then delete the key at the provider.",
};

// Settings this can't read, since it calls no API: the person checks each one.
function settingSteps(owner) {
  return [
    'S1. For ci = "actions" a production environment needs required reviewers: Settings → Environments → New environment, name it `production`, tick "Required reviewers" and add yourself, then under "Deployment branches and tags" pick "Selected branches and tags" and add `main`.',
    "S2. Move deploy secrets into it: in the `production` environment add each secret under \"Environment secrets\", then delete the repository secret of the same name under Settings → Secrets and variables → Actions.",
    'S3. Make the default token read-only for ci = "actions" under Settings → Actions → General → "Workflow permissions" by picking "Read repository contents and packages permissions"; turn off the box that lets GitHub Actions create and approve pull requests, then Save.',
    `S4. Protect the .github/ folder: add the line \`/.github/ @${owner}\` to .github/CODEOWNERS in a pull request you review yourself, then Settings → Rules → Rulesets → your rule on main → "Require a pull request before merging" → tick "Require review from Code Owners".`,
  ];
}

/** The owner from the origin remote's URL, read from .git/config: no API call. */
function ownerOf(gitRemote) {
  return /github\.com[:/]([^/\s]+)\//.exec(gitRemote ?? "")?.[1] ?? "<your-login>";
}

/** Prints the steps; returns the exit code: 0 no gaps, 1 gaps or refused, 2 a file it can't read or parse. */
export function printActionsSteps(root, gitRemote) {
  if (ciMode(root) !== "actions") {
    console.error('setup-github --actions refuses: Actions are not opted in (main\'s docs/stack.md has no ci = "actions"). Nothing to set up: the session runs every check.');
    return 1;
  }
  const result = auditRepo(root);
  console.log('Actions audit (ci = "actions"). This changes no setting and writes no file: each step below is yours to make.\n');
  if (result.findings.length) {
    console.log("Gaps in the files:");
    for (const f of result.findings) console.log(`  ${lineOf(f)}`);
    console.log("\nSteps for the files:");
    const rules = [...new Set(result.findings.map((f) => f.rule))];
    rules.forEach((rule, i) => console.log(`  F${i + 1}. ${rule}: ${FILE_STEPS[rule]}`));
  } else if (!result.errors.length) console.log("No gaps in the files.");
  for (const e of result.errors) console.error(`${e.file}:${e.line}: ${e.error}. Fix or remove the file, then run this again.`);
  console.log("\nSettings this can't read (it calls no API), so check each one:");
  for (const s of settingSteps(ownerOf(gitRemote))) console.log(`  ${s}`);
  return exitFor(result);
}
