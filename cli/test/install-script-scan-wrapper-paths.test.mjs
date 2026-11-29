// #896 (follow-up to #894): a wrapper or a dangerous head word given by path (`/usr/bin/env cd sub`) is read like the
// bare word, and a dynamic word as a flag's value or as the command word fails closed. Every manifest written here is
// inert; the payloads sit in the excluded fixture folder.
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
  const root = tmp("onrails-install-paths-");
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

// A path-qualified word keeps the unreadable-file finding it always had (the gate catches more, never less), so these
// check that the finding the bare form gives is among the findings.
const notRead = (lines) => {
  for (const line of lines) {
    const r = withLine(HANDOFF, line);
    assert.equal(r.status, 1, line);
    assert.ok(found(r.err).includes(NOT_READ[0]), `${line}: ${r.err}`);
  }
};

const followed = (lines) => {
  for (const line of lines) {
    const r = withLine(HANDOFF, line);
    assert.equal(r.status, 1, line);
    assert.ok(found(r.err).includes(FOLLOWED[0]), `${line}: ${r.err}`);
  }
};

// Lines with nothing path-qualified: exactly the findings of the bare form, and the clean fixture passes.
const exactly = (lines) => {
  for (const line of lines) {
    assert.deepEqual(found(withLine(HANDOFF, line).err), FOLLOWED, line);
    const clean = withLine(CLEAN, line);
    assert.equal(clean.status, 0, `${line}: ${clean.err}`);
  }
};

test("AC-896-1: WHEN a wrapper is given by path (/usr/bin/env, /usr/bin/sudo, ./bin/nice) and moves the folder or builds the command THEN the script fails with scripts-not-read", () => {
  notRead([
    "/usr/bin/env cd sub",
    "/usr/bin/env -C sub npm run build",
    "/usr/bin/env -iC sub npm run build",
    "/usr/bin/env --chdir=sub npm run build",
    "/usr/bin/env -S 'npm run build'",
    "/usr/bin/sudo -D sub npm run build",
    "/usr/bin/sudo -n cd sub",
    "/usr/bin/sudo -h host xargs x",
    "/usr/bin/nice -n 5 cd sub",
    "/usr/bin/timeout 5 find . -exec x {} \;",
    "/usr/bin/nohup cd sub",
    "./bin/env cd sub",
    "../bin/time -p cd sub",
    "/usr/bin/env /usr/bin/sudo -D sub npm run build",
    "/usr/bin/env FOO=1 /usr/bin/env cd sub",
  ]);
});

test("AC-896-1: WHEN a path-qualified wrapper has plain flags and runs a command it can read THEN the command behind it is read like the bare form", () => {
  followed([
    "/usr/bin/env npm run build",
    "/usr/bin/env -i FOO=1 npm run build",
    "/usr/bin/sudo -n npm run build",
    "/usr/bin/sudo -u root npm run build",
    "/usr/bin/nice -n 5 npm run build",
    "/usr/bin/timeout 5 npm run build",
    "/usr/bin/env /usr/bin/nice -n 5 npm run build",
  ]);
});

test("AC-896-2: WHEN a dangerous head word is given by path (/usr/bin/xargs, /bin/cd, /usr/bin/find -exec) THEN the script fails with scripts-not-read", () => {
  notRead([
    "/usr/bin/xargs x",
    "/usr/bin/find . -exec x {} \;",
    "/usr/bin/find . -execdir x {} \;",
    "/usr/bin/cd sub",
    "./bin/pushd sub",
    "/usr/bin/env /usr/bin/xargs x",
  ]);
});

test("AC-896-2: WHEN a package manager, corepack, a fetcher, node or a shell is given by path THEN it is read like the bare form", () => {
  followed([
    "/usr/local/bin/npm run build",
    "/usr/local/bin/pnpm run build",
    "/usr/bin/yarn run build",
    "/usr/bin/corepack pnpm run build",
    "./node_modules/.bin/npm run build",
    "/usr/bin/env /usr/local/bin/npm run build",
  ]);
  notRead([
    "/usr/local/bin/npm run --prefix ../x build",
    "/usr/local/bin/pnpm --filter x run build",
    "/usr/bin/corepack enable",
  ]);
  const npx = withLine(HANDOFF, "/usr/bin/npx some-package");
  assert.equal(npx.status, 1);
  assert.match(npx.err, /some-package: scripts-not-read: the script fetches and runs a package by name/);
  const node = withLine(CLEAN, "/usr/bin/node build.js");
  assert.equal(node.status, 0, node.err);
  assert.deepEqual(found(withLine(HANDOFF, "/usr/bin/sh -c 'npm run build'").err), FOLLOWED);
});

test("AC-896-3: WHEN a flag's value or the command word is dynamic ($X, ${X}, $(...), backticks) THEN the script fails with scripts-not-read", () => {
  notRead([
    "sudo -u $X npm run build",
    "sudo -u ${X} npm run build",
    "sudo -u $(whoami) npm run build",
    "sudo -u `whoami` npm run build",
    "sudo --user $X npm run build",
    "sudo -g $X cd sub",
    "env -u $X npm run build",
    "env -a ${X} npm run build",
    "nice -n $X npm run build",
    "time -o $X npm run build",
    "timeout -s $X 5 npm run build",
    "timeout $D npm run build",
    "timeout 5 $CMD run build",
    "/usr/bin/sudo -u $X npm run build",
    "/usr/bin/env -u $X npm run build",
    "$X npm run build",
    "sudo $X npm run build",
    "env FOO=1 ${CMD} run build",
    "$WRAP -n cd sub",
    "/usr/bin/$X npm run build",
  ]);
});

test("AC-896-3: WHEN a flag's value is a plain word and nothing is dynamic THEN the command behind it is still read", () => {
  exactly(["sudo -u root npm run build", "env -u FOO npm run build", "timeout -s KILL 5 npm run build", "nice -n 5 npm run build"]);
});

test("AC-896-4: WHEN decision 896-1 is read THEN it names the path form, the dynamic flag value and the plain-flag family (sudo -n v cd sub)", () => {
  const text = readFileSync(join(ROOT, "docs", "decisions", "896-1.md"), "utf8");
  assert.match(text, /basename/);
  assert.match(text, /dynamic/);
  assert.match(text, /sudo -n v cd sub/);
  assert.match(text, /AI pick, not reviewed/);
});
