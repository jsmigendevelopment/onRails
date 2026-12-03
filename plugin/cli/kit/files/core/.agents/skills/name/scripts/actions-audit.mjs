#!/usr/bin/env node
// On ci = "actions" only it audits the repo's GitHub Actions files against a fixed safety list (#1451, #98). It never
// edits a workflow, never adds one and never enables one: it reads the files and reports, nothing more.
//   node .agents/skills/name/scripts/actions-audit.mjs [--root <dir>] [--json]
// Only on ci = "actions" in main's docs/stack.md does it read .github/workflows/*.yml and .github/actions/**/action.yml.
// It runs nothing from them and calls no API. One line per gap: `file:line: <rule>: <what to change>`.
// Exit 0: no gaps, or Actions not opted in. Exit 1: gaps. Exit 2: a file it can't read or parse.
// RULES and auditText are exported, so the merge check (#1456) can reuse them.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { commandFor } from "./command-for.mjs";
import { ParseError, field, flow, listOf, readYaml, unquote, walk } from "./workflow-read.mjs";

export const RULES = {
  "pull-request-target": "drop the pull_request_target trigger and use pull_request, which runs a fork's code without your secrets",
  "pr-code-with-secrets": "split the job: test the pull request's code in a job with no secrets and no id-token: write, and run the secret step on push to main",
  "unpinned-action": "pin it to a full 40-character commit SHA, with the version in a comment (owner/repo@<sha> # v1.2.3)",
  "token-permissions": "set top-level permissions: contents: read, and widen only in the job that needs more",
  "secret-outside-environment": "give the job an environment: and move the secret into that environment's secrets",
  "deploy-off-main": "let it run only from main: add if: github.ref == 'refs/heads/main' to the job, and limit the environment's deployment branches to main",
  "long-lived-cloud-key": "drop the static key and use OIDC short-lived credentials (id-token: write on that job only)",
};

// Static cloud keys, each with the provider's OIDC route.
const CLOUD_KEYS = [
  { name: /^AWS_(?:SECRET_ACCESS_KEY|ACCESS_KEY_ID)$/, oidc: "use OIDC: aws-actions/configure-aws-credentials with role-to-assume, then delete the key" },
  { name: /^(?:GCP|GCLOUD|GOOGLE)_(?:SA_KEY|CREDENTIALS|SERVICE_ACCOUNT_KEY)$/, oidc: "use OIDC: Workload Identity Federation with google-github-actions/auth, then delete the key" },
  { name: /^AZURE_(?:CLIENT_SECRET|CREDENTIALS)$/, oidc: "use OIDC: a federated credential with azure/login (client-id, tenant-id, subscription-id), then delete the secret" },
  { name: /^CLOUDFLARE_API_(?:TOKEN|KEY)$/, oidc: "use OIDC where Cloudflare offers it; until then scope the token to this one deploy, keep it in the production environment and rotate it" },
];

const SECRET_READ = /\bsecrets\s*\.\s*([A-Za-z_][\w-]*)|\bsecrets\s*\[\s*['"]([^'"]+)['"]\s*\]|\btoJSON\(\s*(secrets)\s*\)|^\s*(?:-\s+)?secrets:\s*(inherit)\b/gi;
const PR_HEAD = /github\.event\.pull_request\.head\b|github\.head_ref\b|github\.event\.workflow_run\.head_(?:sha|branch)\b|refs\/pull\//;
const PR_EVENTS = ["pull_request", "pull_request_target", "workflow_run"];
// The whole `if:` is exactly `github.ref == 'refs/heads/main'` or `github.ref_name == 'main'`, single or double quotes,
// once wrapped in `${{ }}` or not. Any other operator, a negation or a second term fails closed: not guarded.
const MAIN_IF = /^github\.(?:ref\s*==\s*(['"])refs\/heads\/main\1|ref_name\s*==\s*(['"])main\2)$/;
const PINNED = /@[0-9a-f]{40}$/;
const DIGEST = /@sha256:[0-9a-f]{64}$/;

/** Secret reads on lines from..to (1-based): [{ name, line }], `*` for every secret. */
function secretReads(lines, from, to) {
  const out = [];
  for (let n = from; n <= to; n++)
    for (const m of (lines[n - 1] ?? "").matchAll(SECRET_READ)) out.push({ name: m[1] || m[2] || "*", line: n });
  return out;
}

/** The trigger names, each with its node and line. */
function triggersOf(on) {
  if (/^[[{]/.test(on.value)) return flow(on.value, on.line).map((p) => ({ name: p.key ?? p.value, node: null, line: on.line }));
  if (on.value) return [{ name: unquote(on.value), node: null, line: on.line }];
  return on.children.map((c) => (c.item ? { name: unquote(c.value), node: null, line: c.line } : { name: c.key, node: c, line: c.line }));
}

/** A permissions value: { all: "read" | "write" | null, entries: [{ key, value, line }] }. */
function permissionsOf(node) {
  if (/^(read|write)-all$/.test(node.value)) return { all: node.value.split("-")[0], entries: [] };
  if (node.value.startsWith("{")) return { all: null, entries: flow(node.value, node.line).map((p) => ({ ...p, line: node.line })) };
  if (node.value) throw new ParseError(node.line, `permissions: ${node.value} is not a value this reads`);
  return { all: null, entries: node.children.map((c) => ({ key: c.key, value: unquote(c.value), line: c.line })) };
}

const writesIdToken = (perms) => perms?.all === "write" || !!perms?.entries.some((e) => e.key === "id-token" && e.value === "write");

/** The line where the job checks out the pull request's code, or 0. */
function prCheckout(job, lines, events) {
  for (const step of field(job, "steps")?.node?.children ?? []) {
    if (!/^actions\/checkout@/i.test(field(step, "uses")?.value ?? "")) continue;
    const options = field(step, "with")?.node ?? null;
    const ref = field(options, "ref");
    // On pull_request, a checkout with no ref gets the pull request's merge commit: its code.
    if (PR_HEAD.test(ref?.value ?? "") || PR_HEAD.test(field(options, "repository")?.value ?? "") || (events.includes("pull_request") && !ref)) return step.line;
  }
  for (let n = job.line; n <= job.end; n++) {
    const text = lines[n - 1] ?? "";
    if (/\bgh pr checkout\b/.test(text) || (/\bgit\s+(?:fetch|checkout|switch)\b/.test(text) && PR_HEAD.test(text))) return n;
  }
  return 0;
}

/**
 * The job's `if:` lets it run only on main's ref, so never on a pull request's. Only pull_request sets github.ref to
 * the pull request's ref. For ci = "actions" files on workflow_run or pull_request_target it is always the default
 * branch, so there the guard proves nothing.
 */
function mainGuard(job) {
  const guard = (field(job, "if")?.value ?? "").trim();
  const inner = /^\$\{\{([\s\S]*)\}\}$/.exec(guard)?.[1] ?? guard;
  return MAIN_IF.test(inner.trim());
}

/** Whether the job can run only from main: a main-only `if:`, or only push-to-main and schedule triggers. */
function mainOnly(job, triggers) {
  if (mainGuard(job)) return true;
  return triggers.every((t) => {
    if (t.name === "schedule") return true;
    if (t.name !== "push" || !t.node) return false;
    if (["tags", "tags-ignore", "branches-ignore"].some((k) => field(t.node, k))) return false;
    const branches = listOf(field(t.node, "branches"));
    return branches.length > 0 && branches.every((b) => b.value === "main" || b.value === "refs/heads/main");
  });
}

function auditUses(root, file, add) {
  for (const node of walk(root)) {
    if (node.key !== "uses") continue;
    const uses = unquote(node.value);
    if (uses.startsWith("./")) continue;
    if (uses.startsWith("docker://") ? DIGEST.test(uses) : PINNED.test(uses)) continue;
    add(node.line, "unpinned-action", `pin ${uses || "this uses:"} to a full 40-character commit SHA (or a sha256 digest for docker://), with the version in a comment`);
  }
}

function auditCloudKeys(lines, add) {
  for (const read of secretReads(lines, 1, lines.length)) {
    const key = CLOUD_KEYS.find((k) => k.name.test(read.name));
    if (key) add(read.line, "long-lived-cloud-key", `secrets.${read.name} is a static cloud key: ${key.oidc}`);
  }
}

function auditPermissions(top, add) {
  const node = field(top, "permissions")?.node;
  if (!node) return add(1, "token-permissions", "no top-level permissions: add permissions: contents: read, and widen only in the job that needs more");
  const perms = permissionsOf(node);
  if (perms.all) add(node.line, "token-permissions", `permissions: ${perms.all}-all is wider than contents: read; ${RULES["token-permissions"]}`);
  for (const e of perms.entries)
    if (e.value !== "none" && !(e.key === "contents" && e.value === "read"))
      add(e.line, "token-permissions", `top-level ${e.key}: ${e.value} is wider than contents: read; move it into the job that needs it`);
}

function auditJob(name, job, ctx, add) {
  const { lines, triggers, topPerms, topSecrets } = ctx;
  const events = triggers.map((t) => t.name);
  const jobPerms = field(job, "permissions")?.node;
  const perms = jobPerms ? permissionsOf(jobPerms) : topPerms;
  // GITHUB_TOKEN is the job's own token: the permissions rule bounds it, and no environment holds it.
  const secrets = [...topSecrets, ...secretReads(lines, job.line, job.end)].filter((s) => s.name !== "GITHUB_TOKEN");
  const guarded = mainGuard(job) && !events.some((e) => e === "workflow_run" || e === "pull_request_target");
  const checkout = events.some((e) => PR_EVENTS.includes(e)) && !guarded ? prCheckout(job, lines, events) : 0;
  if (checkout && (secrets.length || writesIdToken(perms)))
    add(checkout, "pr-code-with-secrets", `job ${name} checks out the pull request's code with ${secrets.length ? `secrets.${secrets[0].name}` : "id-token: write"} in scope; ${RULES["pr-code-with-secrets"]}`);
  const env = field(job, "environment");
  if (secrets.length && !env) add(secrets[0].line, "secret-outside-environment", `job ${name} reads secrets.${secrets[0].name} with no environment:; ${RULES["secret-outside-environment"]}`);
  const envName = env?.value || field(env?.node ?? null, "name")?.value || "";
  // An environment named by an expression may be production, so it counts as one.
  if (env && /prod|\$\{\{/i.test(envName) && !mainOnly(job, triggers))
    add(env.line, "deploy-off-main", `job ${name} deploys to ${envName} and can run from a ref other than main; ${RULES["deploy-off-main"]}`);
}

/** The findings for one file's text, kind "action" for an action.yml. Throws a ParseError for a file it can't read. */
export function auditText(text, file, kind = "workflow") {
  const findings = [];
  const add = (line, rule, fix) => findings.push({ file, line, rule, fix });
  const { root, lines } = readYaml(text);
  auditUses(root, file, add);
  auditCloudKeys(lines, add);
  if (kind === "action") return findings.sort((a, b) => a.line - b.line);
  const on = field(root, "on")?.node ?? field(root, "true")?.node;
  const jobs = field(root, "jobs")?.node;
  if (!on) throw new ParseError(1, "no on: trigger");
  if (!jobs?.children.length) throw new ParseError(1, "no jobs:");
  const triggers = triggersOf(on);
  for (const t of triggers.filter((t) => t.name === "pull_request_target")) add(t.line, "pull-request-target", RULES["pull-request-target"]);
  auditPermissions(root, add);
  const topPermsNode = field(root, "permissions")?.node;
  const topEnv = field(root, "env")?.node;
  const ctx = { lines, triggers, topPerms: topPermsNode ? permissionsOf(topPermsNode) : null, topSecrets: topEnv ? secretReads(lines, topEnv.line, topEnv.end) : [] };
  for (const job of jobs.children) auditJob(job.key, job, ctx, add);
  return findings.sort((a, b) => a.line - b.line);
}

/** On ci = "actions" the files to read are .github/workflows/*.yml or .yaml (no subfolder) and .github/actions/**\/action.yml. */
function filesIn(root) {
  const out = [];
  const flows = join(root, ".github", "workflows");
  if (existsSync(flows))
    for (const e of readdirSync(flows, { withFileTypes: true })) if (!e.isDirectory() && /\.ya?ml$/i.test(e.name)) out.push({ path: join(flows, e.name), kind: "workflow" });
  const walkActions = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walkActions(join(dir, e.name));
      else if (/^action\.ya?ml$/i.test(e.name)) out.push({ path: join(dir, e.name), kind: "action" });
    }
  };
  if (existsSync(join(root, ".github", "actions"))) walkActions(join(root, ".github", "actions"));
  return out;
}

/** Audits every file under root: { findings, errors }. An error is a file it can't read or parse. */
export function auditRepo(root) {
  const findings = [];
  const errors = [];
  let files;
  try {
    files = filesIn(root);
  } catch (e) {
    return { findings, errors: [{ file: ".github", line: 0, error: `can't list: ${e.code || e.message}` }] };
  }
  for (const { path, kind } of files) {
    const file = relative(root, path).split("\\").join("/");
    try {
      findings.push(...auditText(readFileSync(path, "utf8"), file, kind));
    } catch (e) {
      errors.push({ file, line: e instanceof ParseError ? e.line : 0, error: e instanceof ParseError ? `can't parse: ${e.message}` : `can't read: ${e.code || e.message}` });
    }
  }
  return { findings, errors, files: files.length };
}

const CI_ACTIONS = /^ci[ \t]*=[ \t]*"actions"[ \t]*(?:#.*)?\r?$/m;

function git(root, args) {
  const how = commandFor("git", ["-C", root, ...args]);
  if (how.why) throw new Error(how.why);
  return execFileSync(how.file, how.args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: how.env, windowsVerbatimArguments: how.verbatim });
}

/** "actions" or "local", from main's docs/stack.md: origin/main, then main, then the checkout when git has neither. */
export function ciMode(root) {
  for (const ref of ["origin/main", "main"]) {
    try {
      git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    } catch {
      continue;
    }
    try {
      return CI_ACTIONS.test(git(root, ["show", `${ref}:docs/stack.md`])) ? "actions" : "local";
    } catch {
      return "local";
    }
  }
  const file = join(root, "docs", "stack.md");
  return existsSync(file) && CI_ACTIONS.test(readFileSync(file, "utf8")) ? "actions" : "local";
}

export const NOT_OPTED_IN = "Actions not opted in: nothing to audit";
export const lineOf = (f) => `${f.file}:${f.line}: ${f.rule}: ${f.fix}`;
export const exitFor = ({ findings, errors }) => (errors.length ? 2 : findings.length ? 1 : 0);

function main(argv) {
  const at = argv.indexOf("--root");
  const root = resolve(at >= 0 ? argv[at + 1] ?? "." : ".");
  const json = argv.includes("--json");
  if (ciMode(root) !== "actions") {
    console.log(json ? JSON.stringify({ status: "not-opted-in", findings: [], errors: [] }) : NOT_OPTED_IN);
    return 0;
  }
  const result = auditRepo(root);
  const code = exitFor(result);
  if (json) console.log(JSON.stringify({ status: ["ok", "findings", "error"][code], findings: result.findings, errors: result.errors }, null, 2));
  else {
    for (const f of result.findings) console.log(lineOf(f));
    for (const e of result.errors) console.error(`${e.file}:${e.line}: ${e.error}`);
    if (!code) console.log(result.files ? `No gaps in ${result.files} file(s).` : "No files under .github/workflows/ or .github/actions/: nothing to audit.");
  }
  return code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exitCode = main(process.argv.slice(2));
