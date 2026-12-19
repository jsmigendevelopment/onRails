// onrails bootstrap-check (#2087): before the first builder in a new app, prove the app can finish the whole loop.
// It reads main's automation and merge rows, probes the GitHub capabilities the loop uses over REST (GETs only, so
// nothing changes), names missing test-deploy prerequisites, and writes docs/bootstrap-receipt.json: one UTC time per
// bootstrap milestone, each written once and never edited. It only reads the project's authority, never changes it.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { automationLevel } from "./automation-level.mjs";
import { envNames } from "./envfiles.mjs";
import { MARKS } from "./marks.mjs";
import { githubRepo } from "./preflight-ci.mjs";

export const RECEIPT = "docs/bootstrap-receipt.json";
export const MILESTONES = ["repo_created", "kit_installed", "decisions_recorded", "first_issue_ready", "first_merge", "first_test_deploy", "first_smoke_passed"];
/** The milestones only the coordinator can see happen: it records them with --record after its deploy and smoke check. */
export const RECORDED = new Set(["first_test_deploy", "first_smoke_passed"]);
const LEVELS = new Set(["recommended", "full", "hands-on", "custom"]);
// Names in .env.example that a test deploy needs on the deploying machine.
const DEPLOY_VAR = /^(?:CLOUDFLARE|WRANGLER|DEPLOY|VERCEL|NETLIFY|FLY|RENDER|RAILWAY)_|(?:^|_)HOST$/;
const VERSION_ROUTE = /(?:^|\/)(?:routes|api|app|pages)\/(?:.*\/)?version(?:\.[a-z]+)+$/i;

const fail = (label) => ({ status: MARKS.FAIL, label });
const ok = (label) => ({ status: MARKS.OK, label });

/** 1. Main's automation level and merge rows parse, and say agents merge where Full is set. */
export function authorityChecks(stack) {
  if (stack === null) return [fail("docs/stack.md isn't on main: the loop has no automation level to read")];
  const levelLine = /^[ \t]*-[ \t]*\*\*Level:\*\*.*$/im.exec(stack)?.[0].trim();
  if (!levelLine) return [fail("docs/stack.md on main has no **Level:** line")];
  const level = automationLevel(stack);
  if (!LEVELS.has(level)) return [fail(`docs/stack.md on main: the automation row doesn't parse: ${levelLine}`)];
  const rows = [...stack.matchAll(/^[ \t]*-[ \t]*\*\*Merges, [^*]+ lane:\*\*(.*)$/gim)];
  const bad = [];
  for (const [line, raw] of rows) {
    const who = raw.replace(/<!--.*?-->/g, "").replace(/`/g, "").trim().toLowerCase();
    if (who !== "agents" && who !== "person") bad.push(`the merge row doesn't parse: ${line.trim()}`);
    else if (level === "full" && who !== "agents") bad.push(`Full is set, but this row doesn't let agents merge: ${line.trim()}`);
  }
  if (level === "full" && rows.length === 0) bad.push("Full is set, but no **Merges, <lane> lane:** row says agents merge");
  if (bad.length) return bad.map((b) => fail(`docs/stack.md on main: ${b}`));
  return [ok(`Authority: level ${level}${level === "full" ? ", agents merge every lane" : ""}`)];
}

// Each capability the loop uses, the GET that shows the token reaches it, and the repo permission it needs.
const CAPABILITIES = [
  ["read issues", "issues?per_page=1", "pull"],
  ["create branches", "branches?per_page=1", "push"],
  ["open pull requests", "pulls?per_page=1", "push"],
  ["merge pull requests", "pulls?state=closed&per_page=1", "push"],
  ["post comments", "issues/comments?per_page=1", "pull"],
];

/** 2. GitHub: the token reaches each capability. `api(path)` answers { status, json }. */
export function githubChecks(repo, api) {
  if (!repo) return { checks: [fail("GitHub: origin isn't a GitHub repo, so the loop can't run here")], info: null };
  const info = api(`repos/${repo}`);
  if (info.status !== 200) return { checks: [fail(`GitHub: reading ${repo} answered ${info.status}: the token can't reach the repo`)], info: null };
  const perms = info.json?.permissions ?? {};
  const missing = [];
  for (const [capability, path, needs] of CAPABILITIES) {
    const r = api(`repos/${repo}/${path}`);
    if (r.status !== 200) missing.push(`${capability} (GitHub answered ${r.status})`);
    else if (perms[needs] !== true) missing.push(`${capability} (the token lacks ${needs} permission)`);
  }
  const checks = missing.length ? missing.map((m) => fail(`GitHub: missing capability: ${m}`)) : [ok(`GitHub: the token can ${CAPABILITIES.map((c) => c[0]).join(", ")}`)];
  return { checks, info: info.json };
}

/** 3. Deploy: the test-deploy command, the deploy variables .env.example names, and a version endpoint. */
export function deployChecks({ scripts, example, env, files }) {
  const missing = [];
  if (!scripts?.["deploy:test"]) missing.push("the test-deploy command (a deploy:test script in package.json)");
  const unset = envNames(example ?? "").map((v) => v.name).filter((n) => DEPLOY_VAR.test(n) && !env[n]);
  for (const name of [...new Set(unset)]) missing.push(`${name} (named in .env.example, unset here)`);
  if (!files.some((f) => VERSION_ROUTE.test(f))) missing.push("a version endpoint (a routes/.../version file)");
  return missing.length ? missing.map((m) => fail(`Deploy: missing ${m}`)) : [ok("Deploy: deploy:test, its variables and the version endpoint are in place")];
}

/** 4. The receipt with each newly reached milestone added. An existing milestone is never changed. */
export function updateReceipt(receipt, reached) {
  const next = { ...receipt };
  for (const name of MILESTONES) if (next[name] === undefined && reached[name]) next[name] = reached[name];
  return next;
}

/** 5. Until the first test deploy is recorded, one implementation pull request in flight; then the stack's limit. */
export const inFlightLimit = (receipt, stackLimit) => (receipt?.first_test_deploy ? stackLimit : 1);

const utc = (when) => (when ? new Date(when).toISOString().replace(/\.\d{3}Z$/, "Z") : undefined);

/** The time each milestone was reached, as far as git and GitHub show it. */
function observe({ git, api, repo, info, now, record }) {
  const firstAdded = (...paths) => utc(git(["log", "--diff-filter=A", "--format=%cI", "--", ...paths]).trim().split("\n").at(-1) || undefined);
  const reached = {
    repo_created: utc(info?.created_at),
    kit_installed: firstAdded(".onrails.json"),
    decisions_recorded: firstAdded("docs/decisions.md", "docs/decisions"),
  };
  if (repo && info) {
    const pulls = api(`repos/${repo}/pulls?state=closed&base=${info.default_branch}&sort=created&direction=asc&per_page=100`);
    const merged = (pulls.status === 200 ? pulls.json : []).map((p) => p.merged_at).filter(Boolean).sort();
    reached.first_merge = utc(merged[0]);
    const ready = api(`repos/${repo}/issues?state=all&labels=status:ready&per_page=1`);
    // GitHub keeps no label history here, so a ready issue counts from the run that first sees one (or a merge).
    if ((ready.status === 200 && ready.json.length) || reached.first_merge) reached.first_issue_ready = now;
  }
  if (record) reached[record] = now;
  return reached;
}

/** Runs every check: { checks, receipt, changed, inFlight }. All I/O comes in through `io`, so tests need no network. */
export function bootstrapCheck(io, { record } = {}) {
  const repo = githubRepo(io.git(["remote", "get-url", "origin"]).trim());
  const github = githubChecks(repo, io.api);
  const checks = [...authorityChecks(io.mainStack()), ...github.checks, ...deployChecks(io.deploy())];
  const before = io.readReceipt();
  const receipt = updateReceipt(before, observe({ ...io, repo, info: github.info, record }));
  const changed = JSON.stringify(receipt) !== JSON.stringify(before);
  if (changed) io.writeReceipt(receipt);
  return { checks, receipt, changed, inFlight: inFlightLimit(receipt, io.stackLimit()) };
}

function realIo(dir, now) {
  // A page of 100 pull requests runs past spawnSync's default 1 MB buffer.
  const run = (cmd, args) => spawnSync(cmd, args, { cwd: dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const git = (args) => { const r = run("git", args); return r.status === 0 ? r.stdout : ""; };
  const readText = (path) => (existsSync(join(dir, path)) ? readFileSync(join(dir, path), "utf8") : null);
  const mainStack = () => {
    for (const ref of ["origin/main", "main"]) { const r = run("git", ["show", `${ref}:docs/stack.md`]); if (r.status === 0) return r.stdout; }
    return null;
  };
  const api = (path) => {
    const r = run("gh", ["api", path]);
    if (r.status === 0) return { status: 200, json: JSON.parse(r.stdout || "null") };
    return { status: Number(/HTTP (\d{3})/.exec(r.stderr ?? "")?.[1] ?? 0) };
  };
  return {
    git, api, now, mainStack,
    deploy: () => ({ scripts: JSON.parse(readText("package.json") ?? "{}").scripts, example: readText(".env.example"), env: process.env,
      files: git(["ls-files"]).split("\n") }),
    stackLimit: () => Number(/\*\*In flight at once:\*\*\s*([1-9]\d{0,3})\b/i.exec(readText("docs/stack.md") ?? "")?.[1] ?? 3),
    readReceipt: () => JSON.parse(readText(RECEIPT) ?? "{}"),
    writeReceipt: (receipt) => writeFileSync(join(dir, RECEIPT), `${JSON.stringify(receipt, null, 2)}\n`),
  };
}

/** The CLI: npx onrails bootstrap-check [dir] [--record first_test_deploy|first_smoke_passed]. Exit 1 on any failure. */
export function bootstrapCheckCli(argv, now = utc(Date.now())) {
  const at = argv.indexOf("--record");
  const record = at === -1 ? undefined : argv[at + 1];
  if (at !== -1 && !RECORDED.has(record)) return console.error(`--record takes ${[...RECORDED].join(" or ")}`), 2;
  const dir = resolve(argv.find((a, i) => !a.startsWith("-") && argv[i - 1] !== "--record") ?? ".");
  const r = bootstrapCheck(realIo(dir, now), { record });
  for (const c of r.checks) console.log(`${c.status} ${c.label}`);
  const reached = MILESTONES.filter((m) => r.receipt[m]);
  console.log(`${MARKS.INFO} Receipt (${RECEIPT}${r.changed ? ", updated" : ""}): ${reached.length ? reached.join(", ") : "no milestone yet"}`);
  console.log(`${MARKS.INFO} In flight at once: ${r.inFlight}${r.receipt.first_test_deploy ? "" : " (no first test deploy yet)"}`);
  return r.checks.some((c) => c.status === MARKS.FAIL) ? 1 : 0;
}
