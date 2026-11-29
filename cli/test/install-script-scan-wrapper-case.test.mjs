// #898 (follow-up to #896): a NAME=value word after a wrapper whose value is dynamic fails closed, wrapper and head
// words match by lower-cased basename, and the Windows form is a listed limit. Every manifest written here is inert;
// the payloads sit in the excluded fixture folder.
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
const HANDOFF = "fail/wrapper-handoff";
const FOLLOWED = "demo-wrapper@1.0.0 postinstall>build dynamic-exec";
const NOT_READ = "demo-wrapper@1.0.0 postinstall scripts-not-read";

const found = (err) =>
  [...err.matchAll(/^(\S+@\S+) ([^\s:]+)(?: ([^\s:]+(?::\d+)?))?: (\S+): /gm)].map((m) => [m[1], m[2], m[3], m[4]].filter(Boolean).join(" "));

/** Scans one fresh project holding `fixture` with this postinstall line. */
function withLine(fixture, line) {
  const root = tmp("onrails-install-case-");
  const dest = join(root, "node_modules", "user");
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(join(FIXTURES, fixture), dest, { recursive: true });
  renameSync(join(dest, "manifest.json"), join(dest, "package.json"));
  const manifest = JSON.parse(readFileSync(join(dest, "package.json"), "utf8"));
  manifest.scripts.postinstall = line;
  writeFileSync(join(dest, "package.json"), JSON.stringify(manifest));
  const r = spawnSync(process.execPath, [SCRIPT, root], { cwd: ROOT, encoding: "utf8", env: safeEnv() });
  return { status: r.status, err: r.stderr };
}

// A path-qualified word keeps its unreadable-file finding, so the finding is among the findings.
const notRead = (lines) => {
  for (const line of lines) {
    const r = withLine(HANDOFF, line);
    assert.equal(r.status, 1, line);
    assert.ok(found(r.err).includes(NOT_READ), `${line}: ${r.err}`);
  }
};

const followed = (lines) => {
  for (const line of lines) {
    const r = withLine(HANDOFF, line);
    assert.equal(r.status, 1, line);
    assert.ok(found(r.err).includes(FOLLOWED), `${line}: ${r.err}`);
  }
};

test("AC-898-1: WHEN a NAME=value word after a wrapper has a dynamic value ($X, ${X}, $(...), backticks, a glob) THEN the script fails with scripts-not-read", () => {
  notRead([
    "env FOO=$X npm run build",
    "env FOO=${X} npm run build",
    "env FOO=$(echo 1) npm run build",
    "env FOO=`echo 1` npm run build",
    "env FOO=* npm run build",
    "env FOO=1 BAR=$X npm run build",
    "env -i FOO=$X npm run build",
    "sudo FOO=$X npm run build",
    "sudo -n FOO=$X npm run build",
    "cross-env FOO=$X npm run build",
    "/usr/bin/env FOO=$X npm run build",
    "nice -n 5 env FOO=$X npm run build",
    "FOO=1 env BAR=$X npm run build",
  ]);
});

test("AC-898-1: WHEN a NAME=value word after a wrapper is a plain word THEN the command behind it is still read", () => {
  followed(["env FOO=1 npm run build", "sudo FOO=1 npm run build", "cross-env FOO=1 npm run build", "env FOO=1 BAR=2 npm run build"]);
});

test("AC-898-2: WHEN a wrapper is spelled in another case (ENV, Sudo, /usr/bin/ENV) and moves the folder or hides a dynamic word THEN the script fails with scripts-not-read", () => {
  notRead([
    "ENV cd sub",
    "/usr/bin/ENV -C sub npm run build",
    "Sudo -D sub npm run build",
    "/usr/bin/SUDO -n cd sub",
    "NICE -n 5 cd sub",
    "Timeout 5 find . -exec x {} \\;",
    "ENV FOO=$X npm run build",
    "Cross-Env FOO=$X npm run build",
    "env /usr/bin/ENV cd sub",
    "SUDO -u $X npm run build",
  ]);
});

test("AC-898-2: WHEN a head word is spelled in another case (CD, Xargs, /bin/Find -exec) THEN the script fails with scripts-not-read", () => {
  notRead(["CD sub", "Pushd sub", "Xargs x", "/bin/Find . -exec x {} \\;", "env XARGS x"]);
});

test("AC-898-2: WHEN a wrapper or package manager is spelled in another case and runs a command it can read THEN it is read like the lower-case form", () => {
  followed(["ENV npm run build", "Sudo -n npm run build", "/usr/bin/ENV FOO=1 npm run build", "NPM run build", "/usr/local/bin/PNPM run build"]);
});

test("AC-898-3: WHEN decision 896-1 is read THEN it lists the Windows C:\\bin\\env.exe and cmd.exe limit", () => {
  const text = readFileSync(join(ROOT, "docs", "decisions", "896-1.md"), "utf8");
  assert.match(text, /Known limit/);
  assert.match(text, /env\.exe/);
  assert.match(text, /cmd\.exe/);
});

test("AC-898-3: WHEN decision 898-1 is read THEN it names the dynamic assignment, the lower-cased basename and the AI pick", () => {
  const text = readFileSync(join(ROOT, "docs", "decisions", "898-1.md"), "utf8");
  assert.match(text, /dynamic/);
  assert.match(text, /lower-case/);
  assert.match(text, /AI pick, not reviewed/);
});
