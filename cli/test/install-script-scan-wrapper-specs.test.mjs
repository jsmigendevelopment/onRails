// #892 (follow-up to #891): long-option prefixes (GNU getopt_long takes `--chd` for `--chdir`) and a flag spec for each
// old wrapper (`sudo`, `time`, `env`, `nice`, `exec`, `nohup`, `command`, `builtin`, `cross-env`), so a letter that
// takes no value is not read as one and a letter the wrapper does not have fails closed. Every manifest written here
// is inert; the payloads sit in the excluded fixture folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(ROOT, "stacks", "tanstack-start", "scripts", "check-install-scripts.ts");
const FIXTURES = join(ROOT, "cli", "test", "fixtures", "suspicious-code", "install-scripts");

function scan(root) {
  const r = spawnSync(process.execPath, [SCRIPT, root], { cwd: ROOT, encoding: "utf8", env: safeEnv() });
  return { status: r.status, err: r.stderr };
}

const found = (err) =>
  [...err.matchAll(/^(\S+@\S+) ([^\s:]+)(?: ([^\s:]+(?::\d+)?))?: (\S+): /gm)].map((m) => [m[1], m[2], m[3], m[4]].filter(Boolean).join(" "));

/** Scans one fresh project holding `fixture` with this postinstall line. */
function withLine(fixture, line) {
  const root = tmp("onrails-install-specs-");
  const dest = join(root, "node_modules", "user");
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(join(FIXTURES, fixture), dest, { recursive: true });
  renameSync(join(dest, "manifest.json"), join(dest, "package.json"));
  const manifest = JSON.parse(readFileSync(join(dest, "package.json"), "utf8"));
  manifest.scripts.postinstall = line;
  writeFileSync(join(dest, "package.json"), JSON.stringify(manifest));
  return scan(root);
}

const HANDOFF = "fail/wrapper-handoff";
const CLEAN = "ok/wrapper-handoff";
const FOLLOWED = ["demo-wrapper@1.0.0 postinstall>build dynamic-exec"];
const NOT_READ = ["demo-wrapper@1.0.0 postinstall scripts-not-read"];

const notRead = (lines) => {
  for (const line of lines) {
    const r = withLine(HANDOFF, line);
    assert.equal(r.status, 1, line);
    assert.deepEqual(found(r.err), NOT_READ, `${line}: ${r.err}`);
  }
};

const followed = (lines) => {
  for (const line of lines) {
    assert.deepEqual(found(withLine(HANDOFF, line).err), FOLLOWED, line);
    const clean = withLine(CLEAN, line);
    assert.equal(clean.status, 0, `${line}: ${clean.err}`);
  }
};

test("AC-892-1: WHEN a --word is an unambiguous prefix of a moving long option (--chd, --ch, --split, --s) THEN the script fails with scripts-not-read", () => {
  notRead([
    "env --chd sub npm run build",
    "env --ch sub npm run build",
    "env --chd=sub npm run build",
    "env --split 'npm run build'",
    "env --split-str='npm run build'",
    "env --s 'npm run build'",
    "env -i --chd sub npm run build",
    "env FOO=1 env --ch sub npm run build",
    "sudo --chd sub npm run build",
    "sudo --chdi=sub npm run build",
    "nice -n 1 env --chdir sub npm run build",
  ]);
});

test("AC-892-1: WHEN a --word is an unambiguous prefix of a value-taking long flag (--kill, --sig, --adj, --un, --us) THEN it takes the next word as its value", () => {
  followed([
    "timeout --kill 1 5 npm run build",
    "timeout --kill=1 5 npm run build",
    "timeout --sig KILL 5 npm run build",
    "timeout --s KILL 5 npm run build",
    "nice --adj 5 npm run build",
    "nice --adjustment=5 npm run build",
    "env --un FOO npm run build",
    "env --unset FOO npm run build",
    "sudo --us root npm run build",
    "sudo --user root npm run build",
    "stdbuf --out L npm run build",
  ]);
  notRead([
    "timeout --kill 1 5 cd sub",
    "timeout --sig KILL 5 cd sub",
    "nice --adj 5 cd sub",
    "env --un FOO cd sub",
    "sudo --us root cd sub",
  ]);
});

test("AC-892-1: WHEN a --word is ambiguous (two options start with it) or matches none THEN it fails closed with scripts-not-read", () => {
  notRead([
    "env --i npm run build",
    "env --d npm run build",
    "env --no npm run build",
    "timeout --ver 5 npm run build",
    "timeout --nope 5 npm run build",
    "ionice --cl 3 npm run build",
    "sudo --re npm run build",
    "sudo --ch sub npm run build",
    "nice --nope npm run build",
  ]);
});

test("AC-892-1: WHEN a --word is an exact name that is also a prefix of a longer one THEN the exact name wins", () => {
  followed(["ionice --class idle npm run build", "ionice --classdata 4 --class best-effort npm run build"]);
});

test("AC-892-2: WHEN sudo, time, env, nice, exec or nohup is given flags with their own meaning (sudo -h host, -n; time -o out; nice -5; exec -a name) THEN the command behind the real flags is read", () => {
  followed([
    "sudo -n npm run build",
    "sudo -h host npm run build",
    "sudo -nu root npm run build",
    "sudo -E -H -u root -g wheel npm run build",
    "sudo -p prompt npm run build",
    "time -o out npm run build",
    "time -f %e -a -p npm run build",
    "time -p npm run build",
    "time --output out --verbose npm run build",
    "nice -5 npm run build",
    "nice -n -5 npm run build",
    "exec -a name npm run build",
    "exec -cl npm run build",
    "nohup npm run build",
    "command -p npm run build",
    "builtin npm run build",
    "cross-env FOO=1 npm run build",
    "env -a name -0 npm run build",
  ]);
  notRead([
    "sudo -n cd sub",
    "sudo -h host cd sub",
    "time -o out cd sub",
    "time -f %e xargs x",
    "nice -5 cd sub",
    "exec -a name cd sub",
    "nohup cd sub",
    "command -p cd sub",
    "builtin cd sub",
    "cross-env FOO=1 cd sub",
  ]);
});

test("AC-892-2: WHEN sudo has a flag that moves the folder, changes root or runs a shell (-D, -R, -i, -s, -e, -C, -S) THEN the script fails with scripts-not-read", () => {
  notRead([
    "sudo -D sub npm run build",
    "sudo -Dsub npm run build",
    "sudo --chdir sub npm run build",
    "sudo --chdir=sub npm run build",
    "sudo -R root npm run build",
    "sudo --chroot=root npm run build",
    "sudo -i npm run build",
    "sudo -s npm run build",
    "sudo -nD sub npm run build",
    "sudo -u root -D sub npm run build",
    "sudo --login npm run build",
    "sudo -e file",
    "sudo -iC 3 npm run build",
    "sudo -C 3 npm run build",
    "sudo -S npm run build",
  ]);
});

test("AC-892-2: WHEN env, nohup, nice, time, exec, command, builtin or cross-env gets a flag the wrapper does not have (-n, -g, -x, -u) THEN the script fails with scripts-not-read", () => {
  notRead([
    "env -n cd sub",
    "env -g npm run build",
    "nohup -n cd sub",
    "nohup -n npm run build",
    "nohup --nope npm run build",
    "nice -x npm run build",
    "time -u npm run build",
    "time -n cd sub",
    "exec -x npm run build",
    "command -x npm run build",
    "builtin -p npm run build",
    "cross-env -x npm run build",
    "cross-env --nope npm run build",
    "stdbuf -x npm run build",
    "timeout -x 5 npm run build",
    "setsid -x npm run build",
    "ionice -z npm run build",
    "doas -x npm run build",
  ]);
});

test("AC-892-2: WHEN a line was read by the shared flag list before (one flag per wrapper, as the older tests pin) THEN it still comes out the same", () => {
  notRead([
    "command -p cd ..",
    "nice -n 1 find . -exec x {} \\;",
    "env -i xargs x",
    "env -C .. npm run build",
    "time -p cd lib",
    "env --chdir=.. npm run build",
    "env -S 'npm run build'",
    "doas -C ./conf npm run build",
    "sudo -iC 3 npm run build",
  ]);
  followed(["nice -n 5 timeout 5 stdbuf -oL setsid ionice -c3 doas npm run build", "env -iu FOO npm run build", "nice -n 5 npm run build"]);
});

test("AC-892-3: WHEN the pack skill lists what check:install-scripts cannot see THEN it says scripts that call python, make or sh are read as text and not followed", () => {
  const text = readFileSync(join(ROOT, ".agents", "skills", "stack-tanstack-start", "SKILL.md"), "utf8");
  const at = text.indexOf("What `check:install-scripts` cannot see");
  assert.ok(at > 0, "the known-limits sentence is in the pack skill");
  const limits = text.slice(at, at + 900);
  assert.match(limits, /python/);
  assert.match(limits, /\bmake\b/);
  assert.match(limits, /\bsh\b/);
  assert.match(limits, /read as text[^.]*not followed/i);
  assert.match(limits, /874-1/);
});
