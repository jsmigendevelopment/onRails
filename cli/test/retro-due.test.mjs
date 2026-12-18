// #930: retro-due.mjs says when a retro is due, from origin/main alone, with no model. Each test builds a temp repo whose
// origin/main is set by hand, so no network is used. The threat list on #930 names the attacks the last tests run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "./child.mjs";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fake, safeEnv, tmp } from "./helpers.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const DUE = join(REPO, ".agents/skills/retro/scripts/retro-due.mjs");
const NOW = "2026-12-10T12:00:00Z";
const GIT_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const read = (p) => readFileSync(join(REPO, p), "utf8");

const git = (dir, args, at) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
  cwd: dir, encoding: "utf8", env: safeEnv({ ...GIT_ENV, ...(at ? { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } : {}) }),
});

/** A repo whose origin/main is HEAD after `steps`: each [subject, time, { path: text }]. */
function repo(steps, { publish = true } = {}) {
  const dir = tmp("onrails-retro-due-");
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["remote", "add", "origin", "https://github.com/owner/app.git"]);
  for (const [subject, at, files = { [`f-${at}.txt`]: at }] of steps) {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", subject], at);
  }
  if (publish) git(dir, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
  return dir;
}

const merges = (n, from) => Array.from({ length: n }, (_, i) => [`change ${i} (#${100 + i})`, new Date(Date.parse(from) + (i + 1) * 60e3).toISOString()]);
const start = ["start", "2026-12-01T09:00:00Z"];
const retro = (name, at) => [`retro (#90)`, at, { [`docs/retros/${name}`]: "# Retro\n" }];

function run(args, { dir, bin, home = tmp("onrails-retro-home-") } = {}) {
  const env = safeEnv({ ...GIT_ENV, HOME: home, ONRAILS_TRUSTED_ACCOUNTS: "" }, { bins: bin ? [bin] : [] });
  return spawnSync(process.execPath, [DUE, ...args, "--now", NOW], { cwd: dir, encoding: "utf8", env });
}

/** Exit 2 with one line on stderr and nothing on stdout. */
function refused(out, why) {
  assert.equal(out.status, 2, `${why}: ${out.stdout}${out.stderr}`);
  assert.equal(out.stdout, "", why);
  assert.equal(out.stderr.trimEnd().split("\n").length, 1, `${why}: one line`);
}

test("AC-930-1: WHEN the newest retro on origin/main is more than 24 hours old THEN it prints due --since that retro's time and exits 0", () => {
  const dir = repo([start, retro("2026-12-08-run.md", "2026-12-08T10:00:00Z"), ...merges(2, "2026-12-08T11:00:00Z")]);
  const out = run([], { dir });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, "due --since 2026-12-08T10:00:00Z\n");
});

test("AC-930-2: WHEN the newest retro is under 24 hours old and 5 or more pull requests merged since THEN it prints due with that --since and exits 0", () => {
  const dir = repo([start, ...merges(3, "2026-12-09T09:00:00Z"), retro("2026-12-10-run.md", "2026-12-10T08:00:00Z"), ...merges(5, "2026-12-10T09:00:00Z")]);
  const out = run([], { dir });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, "due --since 2026-12-10T08:00:00Z\n");
});

test("AC-930-2: WHEN the newest retro is under 24 hours old and fewer than 5 pull requests merged since THEN it prints not due (…) and exits 1", () => {
  // Merges before the retro and a commit that is no pull request don't count.
  const dir = repo([start, ...merges(6, "2026-12-09T09:00:00Z"), retro("2026-12-10-run.md", "2026-12-10T08:00:00Z"), ...merges(4, "2026-12-10T09:00:00Z"), ["a direct commit", "2026-12-10T10:00:00Z"]]);
  const out = run([], { dir });
  assert.equal(out.status, 1, out.stderr);
  assert.equal(out.stdout, "not due (last retro 2026-12-10, 4 merges since)\n");
});

test("AC-930-2: WHEN pull requests land as merge commits THEN the retro's time is its merge into main, and each merge counts", () => {
  const dir = repo([start]);
  const merge = (branch, at, subject, files) => {
    git(dir, ["switch", "-q", "-c", branch]);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "work"], "2026-12-09T01:00:00Z");
    git(dir, ["switch", "-q", "main"]);
    git(dir, ["merge", "-q", "--no-ff", "-m", subject, branch], at);
  };
  merge("retro/r", "2026-12-10T08:00:00Z", "Merge pull request #50 from owner/retro/r", { "docs/retros/2026-12-09-run.md": "# Retro\n" });
  for (let i = 0; i < 4; i += 1) merge(`b${i}`, `2026-12-10T09:1${i}:00Z`,`Merge pull request #${60 + i} from owner/b${i}`, { [`b${i}.txt`]: "x" });
  git(dir, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
  assert.equal(run([], { dir }).stdout, "not due (last retro 2026-12-09, 4 merges since)\n");
  assert.equal(run(["since"], { dir }).stdout, "2026-12-10T08:00:00Z\n");
});

test("AC-930-3: WHEN there is no file in docs/retros/ THEN it prints due --since the first commit's time and exits 0", () => {
  for (const files of [undefined, { "docs/retros/notadate.md": "x", "docs/retros/2026-12-09-run.json": "{}", "docs/retros/README.md": "x" }]) {
    const dir = repo([start, ["more (#1)", "2026-12-02T09:00:00Z", files]]);
    const out = run([], { dir });
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, "due --since 2026-12-01T09:00:00Z\n");
  }
});

test("AC-930-3: WHEN it can't read the folder or git THEN it exits 2 with one line", () => {
  refused(run([], { dir: tmp("onrails-retro-nogit-") }), "not a git repo");
  refused(run([], { dir: repo([start], { publish: false }) }), "no origin/main");
  refused(run([], { dir: repo([start, ["retros is a file (#1)", "2026-12-02T09:00:00Z", { "docs/retros": "x" }]]) }), "docs/retros is a file");
  // A shallow clone cut before the newest retro can't say when it landed or what merged since.
  const src = repo([start, retro("2026-12-08-run.md", "2026-12-08T10:00:00Z"), ...merges(3, "2026-12-09T09:00:00Z")]);
  const cut = tmp("onrails-retro-shallow-");
  git(cut, ["clone", "-q", "--depth", "2", `file://${src}`, "c"]);
  const shallow = run([], { dir: join(cut, "c") });
  refused(shallow, "shallow clone cut before the retro");
  assert.match(shallow.stderr, /shallow clone doesn't reach the last retro: run git fetch --unshallow origin/);
  // A shallow clone that holds the retro's commit answers as a full one would.
  const deep = tmp("onrails-retro-deep-");
  git(deep, ["clone", "-q", "--depth", "5", `file://${src}`, "c"]);
  assert.equal(run([], { dir: join(deep, "c") }).stdout, "due --since 2026-12-08T10:00:00Z\n");
});

test("#930 threat 4: WHEN a retro name is future-dated or not a real date THEN it exits 2, and a name off the pattern is ignored", () => {
  refused(run([], { dir: repo([start, retro("2026-12-11-run.md", "2026-12-09T10:00:00Z")]) }), "future-dated name");
  refused(run([], { dir: repo([start, retro("2026-02-30-run.md", "2026-12-09T10:00:00Z")]) }), "not a real date");
  const odd = ["2026-12-10-a..b.md", "2026-12-10-$(touch x).md", "2026-12-10-x;--since=evil.md", "2026-12-10-.md"];
  const dir = repo([start, retro("2026-12-08-run.md", "2026-12-08T10:00:00Z"), ...odd.map((name, i) => retro(name, `2026-12-09T1${i}:00:00Z`))]);
  assert.equal(run([], { dir }).stdout, "due --since 2026-12-08T10:00:00Z\n", "odd names are ignored");
});

test("#930 threat 6: WHEN file names hold shell or option text THEN the printed --since is only the time the script built", () => {
  const dir = repo([start, retro("2026-12-08-x--since-evil.md", "2026-12-08T10:00:00Z")]);
  for (const mode of [[], ["since"]]) {
    const out = run(mode, { dir });
    assert.match(out.stdout, /^(due --since )?2026-12-08T10:00:00Z\n$/, mode.join(" "));
    assert.doesNotMatch(out.stdout, /evil/);
  }
});

test("#930 threat 2: WHEN every mode runs THEN no model is called", () => {
  const bin = tmp("onrails-retro-bin-");
  const log = join(bin, "calls.log");
  for (const name of ["claude", "codex"]) fake(bin, name, `#!/bin/sh\necho "${name} $@" >> "${log}"\nexit 1\n`);
  const dir = repo([start, retro("2026-12-08-run.md", "2026-12-08T10:00:00Z")]);
  const lists = sweepLists(dir);
  for (const args of [[], ["age"], ["since"], ["sweep", "--prs", lists.prs, "--ledger", lists.ledger]]) run(args, { dir, bin });
  assert.equal(existsSync(log), false, "a model was called");
});

test("#930 /back: WHEN age runs THEN it prints the Last retro line, or none yet", () => {
  const out = run(["age"], { dir: repo([start, retro("2026-12-08-run.md", "2026-12-08T10:00:00Z")]) });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, "Last retro: 2026-12-08 (2 days ago)\n");
  assert.equal(run(["age"], { dir: repo([start]) }).stdout, "Last retro: none yet\n");
  assert.equal(run(["since"], { dir: repo([start]) }).stdout, "2026-12-01T09:00:00Z\n");
});

/** The sweep's saved lists: open pull requests as `gh pr list --json` prints them, and `ledger.mjs list --json`. */
function sweepLists(dir, prs = [], ledger = []) {
  const out = { prs: join(dir, "..", `${dir.split("/").pop()}-prs.json`), ledger: join(dir, "..", `${dir.split("/").pop()}-ledger.json`) };
  writeFileSync(out.prs, JSON.stringify(prs));
  writeFileSync(out.ledger, JSON.stringify(ledger));
  return out;
}
const pr = (number, login, title, headRefName) => ({ number, title, headRefName, author: { login, is_bot: false }, isCrossRepository: false });
const sweep = (dir, prs, ledger) => {
  const lists = sweepLists(dir, prs, ledger);
  return run(["sweep", "--prs", lists.prs, "--ledger", lists.ledger], { dir });
};

test("AC-930-4: WHEN the sweep finds due and no retro pull request, run or today's retro THEN it prints due", () => {
  const dir = repo([start, retro("2026-12-08-run.md", "2026-12-08T10:00:00Z"), ...merges(1, "2026-12-09T09:00:00Z")]);
  const out = sweep(dir, [pr(5, "owner", "Fix a thing", "feat/5-x")], [{ id: "a1", job: "builder #5", kind: "builder" }]);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, "due --since 2026-12-08T10:00:00Z\n");
});

test("AC-930-4 and #930 threat 1: WHEN a retro pull request is open, a retro is in flight or today's retro is on main THEN the sweep starts none", () => {
  const dir = repo([start, retro("2026-12-08-run.md", "2026-12-08T10:00:00Z"), ...merges(1, "2026-12-09T09:00:00Z")]);
  const cases = [
    [[pr(7, "owner", "Retro: run since 12-08", "feat/x")], [], "not due (retro pull request #7 is open)"],
    [[pr(8, "owner", "Look back", "retro/2026-12-10-run")], [], "not due (retro pull request #8 is open)"],
    [[], [{ id: "r1", job: "retro --since 2026-12-08T10:00:00Z", kind: "agent" }], "not due (a retro is in flight in the ledger)"],
  ];
  for (const [prs, ledger, line] of cases) {
    const out = sweep(dir, prs, ledger);
    assert.equal(out.status, 1, out.stderr);
    assert.equal(out.stdout, `${line}\n`);
  }
  const today = repo([start, retro("2026-12-10-run.md", "2026-12-10T01:00:00Z"), ...merges(5, "2026-12-10T02:00:00Z")]);
  assert.equal(run([], { dir: today }).stdout, "due --since 2026-12-10T01:00:00Z\n");
  assert.equal(sweep(today, [], []).stdout, "not due (today's retro is on main)\n");
  // Over 24 hours with nothing merged since: a quiet window, so no sub-agent starts every sweep for nothing.
  const quiet = repo([start, retro("2026-12-08-run.md", "2026-12-08T10:00:00Z")]);
  assert.equal(run([], { dir: quiet }).stdout, "due --since 2026-12-08T10:00:00Z\n");
  assert.equal(sweep(quiet, [], []).stdout, "not due (no merges since the last retro)\n");
});

test("#930 threat 3: WHEN a retro pull request comes from an untrusted login THEN it doesn't stop the retro", () => {
  const dir = repo([start, retro("2026-12-08-run.md", "2026-12-08T10:00:00Z"), ...merges(1, "2026-12-09T09:00:00Z")]);
  for (const author of ["stranger", "ghost", "0wner", "owner[bot]"]) {
    const out = sweep(dir, [pr(9, author, "Retro: blocked", "retro/x")], []);
    assert.equal(out.stdout, "due --since 2026-12-08T10:00:00Z\n", author);
  }
});

test("#930 threat 5: WHEN the sweep's lists are missing, not JSON or hold a damaged ledger line THEN it exits 2", () => {
  const dir = repo([start, retro("2026-12-08-run.md", "2026-12-08T10:00:00Z"), ...merges(1, "2026-12-09T09:00:00Z")]);
  const lists = sweepLists(dir);
  refused(run(["sweep", "--prs", lists.prs], { dir }), "no ledger list");
  refused(run(["sweep", "--ledger", lists.ledger], { dir }), "no pull request list");
  writeFileSync(lists.prs, "{not json");
  refused(run(["sweep", "--prs", lists.prs, "--ledger", lists.ledger], { dir }), "bad JSON");
  refused(sweep(dir, [], [{ status: "damaged", id: "ledger line 3", job: "x" }]), "damaged ledger line");
  refused(run(["bogus"], { dir }), "unknown mode");
  refused(spawnSync(process.execPath, [DUE, "--now", "yesterday"], { cwd: dir, encoding: "utf8", env: safeEnv(GIT_ENV) }), "bad --now");
});

test("AC-930-4 and AC-930-5: WHEN the skills are read THEN the sweep, /back and retro's Callers use retro-due.mjs", () => {
  const coordinate = coordinateText();
  const sweepStep = coordinate.slice(coordinate.indexOf("10. **End of sweep:**"), coordinate.indexOf("## End of a pass"));
  assert.match(sweepStep, /retro-due\.mjs sweep --prs <cache>\/<project>-prs\.json --ledger <cache>\/<project>-ledger\.json/);
  assert.match(sweepStep, /background sub-agent/);
  const back = read(".agents/skills/back/SKILL.md");
  assert.match(back, /retro-due\.mjs age/);
  assert.match(back, /`Last retro: <date> \(<n> days ago\)`/);
  const step6 = back.split("\n").find((line) => line.startsWith("6. **Retro"));
  assert.match(step6, /retro-due\.mjs since/);
  assert.doesNotMatch(step6, /5 or more issues|away for the night or longer/, "no threshold");
  assert.match(read(".agents/skills/retro/SKILL.md").split("## Callers")[1], /retro-due\.mjs sweep/);
});

test("AC-930-6: WHEN the skills are synced and bundled THEN every copy of retro-due.mjs matches its master", () => {
  const masterPath = ".agents/skills/retro/scripts/retro-due.mjs";
  assert.ok(existsSync(join(REPO, masterPath)), "the master exists");
  const master = read(masterPath);
  const plugin = "plugin/cli/kit/files/core";
  for (const copy of [".claude/skills/retro/scripts/retro-due.mjs", `${plugin}/.agents/skills/retro/scripts/retro-due.mjs`, `${plugin}/.claude/skills/retro/scripts/retro-due.mjs`]) {
    assert.equal(read(copy), master, copy);
  }
});
