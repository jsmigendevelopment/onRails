// The fixture for pr-rules.mjs (#225): main's checkout as a temp git repo whose one commit holds copies of the
// coordinate scripts and `attributes` as its .gitattributes, and a fake gh that answers for pull request 9 of acme/app.
// The script reads main's attributes from the checkout that holds it, so each run copies it into one.
import { execFileSync, spawnSync } from "./child.mjs";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeGh, put, safeEnv, tmp, copyGitHubTrust } from "./helpers.mjs";

export const HEAD = "d".repeat(40);
export const SCRIPTS = ".agents/skills/coordinate/scripts";
const source = (name) => fileURLToPath(new URL(`../../${SCRIPTS}/${name}`, import.meta.url));

/** git in `dir`, with no global or system config, for setting up a fixture. Its output as text. */
export const git = (dir, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8", env: safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }) });

/** Main's checkout: one commit with the scripts and `attributes` as its .gitattributes. Returns its folder. */
export function checkout(attributes = "") {
  const dir = tmp("onrails-rules-");
  git(dir, "init", "-q");
  mkdirSync(join(dir, SCRIPTS), { recursive: true });
  for (const name of ["pr-rules.mjs", "changelog-fragments.mjs", "rehearsal-record.mjs", "exfil.mjs", "exfil-guarded.mjs", "exfil-guarded-html.mjs", "exfil-hosts.mjs", "exfil-hosts-read.mjs", "html-comments.mjs", "lane-evidence.mjs", "scan-paths.mjs", "pr-scan.mjs", "pr-size.mjs", "pr-size-trust.mjs", "agent-files.mjs", "full-row.mjs", "full-row-main.mjs", "automation-level.mjs", "command-for.mjs", "insights-land.mjs", "insights-record.mjs", "insights-usage.mjs", "decision-signoff.mjs", "who-decides.mjs", "../references/who-decides.md"]) {
    // A script main doesn't have yet is left out, so red-on-main can run a head's new test against main (#1867).
    if (existsSync(source(name))) mkdirSync(dirname(join(dir, SCRIPTS, name)), { recursive: true }), copyFileSync(source(name), join(dir, SCRIPTS, name));
  }
  copyGitHubTrust(dir);
  writeFileSync(join(dir, ".gitattributes"), attributes);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "main");
  return dir;
}

// A fake git that logs its config variables, the names of the token variables it got and its arguments, then runs
// the real one. A shell script, so it starts nothing but git. With FAKE_GIT_IGNORECASE set, a `git init` also sets
// core.ignorecase=true in the new repo, as git does on a case-insensitive disk (the macOS default).
const FAKE_GIT = `#!/bin/sh
tokens=$(env | sed -n 's/^\\([A-Za-z0-9_]*[Tt][Oo][Kk][Ee][Nn][A-Za-z0-9_]*\\)=.*/\\1/p' | tr '\\n' ' ')
printf '%s\\t%s\\t%s\\t%s\\t%s\\n' "\${GIT_CONFIG_GLOBAL-}" "\${GIT_CONFIG_NOSYSTEM-}" "\${GIT_ATTR_NOSYSTEM-}" "$tokens" "$*" >> "$FAKE_GIT_LOG"
if [ -n "\${FAKE_GIT_IGNORECASE-}" ]; then
  for last; do :; done
  case " $* " in *" init "*) "$REAL_GIT" "$@" || exit $?; exec "$REAL_GIT" -C "$last" config core.ignorecase true;; esac
fi
exec "$REAL_GIT" "$@"
`;

const listed = (files) => files.map(([filename, additions, deletions, previous_filename, status, patch]) => ({ filename, additions, deletions, ...(previous_filename ? { status: "renamed", previous_filename } : status ? { status } : {}), ...(patch === undefined ? {} : { patch }) }));
const total = (files, i) => files.reduce((sum, f) => sum + f[i], 0);

/** A file list entry with a complete one-hunk patch. */
export function patchedFile(filename, lines, { previous = "", status = "modified" } = {}) {
  const additions = lines.filter((line) => line.startsWith("+")).length;
  const deletions = lines.filter((line) => line.startsWith("-")).length;
  const context = lines.filter((line) => line.startsWith(" ")).length;
  const range = (count) => count === 0 ? "0,0" : `1,${count}`;
  const patch = `@@ -${range(context + deletions)} +${range(context + additions)} @@\n${lines.join("\n")}`;
  return [filename, additions, deletions, previous, status, patch];
}

/** Placeholder [name, additions, deletions, old name, status] entries, each with a complete patch of that size, so the
 * gate can read them. An entry with no changed lines stays as it is. */
export const patched = (files) => files.map((file) => {
  const [filename, additions, deletions, previous, status] = file;
  if (!additions && !deletions) return file;
  return patchedFile(filename, [...Array(deletions).fill("-old"), ...Array(additions).fill("+new")], { previous, status });
});

/** `rules` options for a real head commit that adds `path` with `content`, for the checks that read the head's blobs. */
export function committed(path, content = "") {
  const dir = checkout();
  put(dir, path, content);
  git(dir, "add", path);
  git(dir, "commit", "-qm", "add file");
  const sha = git(dir, "rev-parse", "HEAD").trim();
  return { dir, sha, args: ["9", "--repo", "acme/app", "--head", sha] };
}

/** Runs main's pr-rules.mjs on pull request 9: from `branch`, with `body`, `labels` and the files changed ([name,
 * additions, deletions, old name of a rename, status, patch]). `changed`, `additions` and `deletions` are GitHub's totals, from the
 * list by default. `again` changes the answers from the second read on ({ pull, files }). `env` adds variables, and
 * `api` adds fake gh answers. `logGit` puts the fake git first on PATH; `gitCalls()` reads its log. `ignorecase` puts it there too, and makes its
 * `init` set core.ignorecase=true. */
export function rules(options = {}) {
  // A run that names only its files (and the description's fields) gets a real head on top of main's commit, its merge
  // base, as the real gate has: the exfil host check reads the merge base (#1482). A run that names its head, checkout,
  // API answers or a second read keeps the fake HEAD with no base, which other cases rely on.
  const plain = options.files && ["sha", "args", "dir", "cwd", "api", "again", "env", "logGit", "ignorecase"].every((key) => options[key] === undefined);
  if (!plain) return run(options);
  const dir = checkout(options.attributes ?? "");
  const base = git(dir, "rev-parse", "HEAD").trim();
  git(dir, "commit", "-qm", "head", "--allow-empty");
  const head = git(dir, "rev-parse", "HEAD").trim();
  return run({ ...options, dir, sha: head, args: ["9", "--repo", "acme/app", "--head", head], base });
}

function run({ body = "Adds sharing.\n\nCloses #5", branch = "feat/5-share", labels = [], author = "builder", files = patched([["src/a.ts", 10, 5]]), changed, additions, deletions, sha = HEAD, base, attributes = "", args = ["9", "--repo", "acme/app", "--head", HEAD], again, dir = checkout(attributes), cwd = dir, env = {}, logGit = false, ignorecase = false, api = {} } = {}) {
  const pull = {
    number: 9, body, user: { login: author }, editor: null, lastEditedAt: null, labels: labels.map((name) => ({ name })), head: { ref: branch, sha }, ...(base ? { base: { sha: base } } : {}),
    changed_files: changed === undefined ? files.length : changed,
    additions: additions === undefined ? total(files, 1) : additions,
    deletions: deletions === undefined ? total(files, 2) : deletions,
  };
  const fakes = tmp("onrails-gh-");
  const gitLog = join(fakes, "git.log");
  const fakeGit = logGit || ignorecase;
  const fake = fakeGh(fakes, {
    "repos/acme/app": { owner: { login: "builder" } },
    "repos/acme/app/pulls/9": again?.pull ? { sequence: [pull, { ...pull, ...again.pull }] } : pull,
    "repos/acme/app/pulls/9/files": again?.files ? { sequence: [listed(files), listed(again.files)] } : listed(files),
    ...api,
  }, { ...env, ...(fakeGit ? { FAKE_GIT_LOG: gitLog, REAL_GIT: join(git(fakes, "--exec-path").trim(), "git") } : {}), ...(ignorecase ? { FAKE_GIT_IGNORECASE: "1" } : {}) });
  if (fakeGit) {
    writeFileSync(join(fakes, "bin", "git"), FAKE_GIT);
    chmodSync(join(fakes, "bin", "git"), 0o755);
  }
  const r = spawnSync(process.execPath, [join(dir, SCRIPTS, "pr-rules.mjs"), ...args], { cwd, encoding: "utf8", env: fake.env });
  const gitCalls = () => (existsSync(gitLog) ? readFileSync(gitLog, "utf8").split("\n").filter(Boolean) : []).map((line) => {
    const [global, nosystem, attrNosystem, tokens, args] = line.split("\t");
    return { global, nosystem, attrNosystem, tokens: tokens.trim().split(" ").filter(Boolean), argv: args.split(" ") };
  });
  return { ...r, calls: fake.calls(), gitCalls, dir };
}

/** Runs the lane check with a real base and head and a fake patchless 0/0 entry from GitHub. */
export function zeroCountChange({ filename, previous = filename, status, before = "api.example.com\n", after = before, symlink = false, attributes }) {
  const dir = checkout(attributes);
  const original = join(dir, previous);
  if (symlink) {
    mkdirSync(dirname(original), { recursive: true });
    symlinkSync(before, original);
  } else put(dir, previous, before);
  git(dir, "add", previous);
  git(dir, "commit", "-qm", "original file");
  const base = git(dir, "rev-parse", "HEAD").trim();

  if (status === "renamed") {
    mkdirSync(dirname(join(dir, filename)), { recursive: true });
    git(dir, "mv", previous, filename);
  } else if (symlink || after !== before) {
    if (symlink) rmSync(original);
    put(dir, filename, after);
    git(dir, "add", filename);
  } else git(dir, "update-index", "--chmod=+x", filename);
  git(dir, "commit", "-qm", "change file");
  const head = git(dir, "rev-parse", "HEAD").trim();
  const sha = git(dir, "rev-parse", `${head}:${filename}`).trim();

  return rules({
    dir, args: ["9", "--repo", "acme/app", "--head", head],
    api: {
      ["repos/acme/app/pulls/9"]: {
        user: { login: "builder" }, body: "Closes #5", head: { ref: "fix/5-review", sha: head }, base: { sha: base },
        changed_files: 1, additions: 0, deletions: 0,
      },
      ["repos/acme/app/pulls/9/files"]: [{
        filename, status, additions: 0, deletions: 0, sha,
        ...(status === "renamed" ? { previous_filename: previous } : {}),
      }],
      [`repos/acme/app/contents/${filename}?ref=${head}`]: {
        type: "file", size: after.length, encoding: "base64", content: Buffer.from(after).toString("base64"),
      },
    },
  });
}
