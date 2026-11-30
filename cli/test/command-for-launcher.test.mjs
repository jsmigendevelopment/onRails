// #955: commandFor checks a tool's real path but starts the PATH entry itself, so a tool installed as a link to a
// multi-call launcher (snap, busybox, a version-manager shim) still sees its own name. A link into a checkout never starts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { commandFor } from "../src/command-for.mjs";
import { tmp } from "./helpers.mjs";

const posix = process.platform === "win32" ? { skip: "symlinks and sh scripts need a POSIX system" } : {};
// A script that answers only when started by the name of its link, as busybox and snap launchers do.
const MULTICALL = '#!/bin/sh\ncase "${0##*/}" in\n  uname) echo dispatched ;;\n  *) echo "wrong name: ${0##*/}" >&2; exit 3 ;;\nesac\n';

function folders() {
  const dir = tmp("command-for-");
  const bin = join(dir, "bin");
  const real = join(dir, "real");
  const repo = join(dir, "repo");
  for (const d of [bin, real, repo, join(repo, ".git")]) mkdirSync(d, { recursive: true });
  return { bin, real, repo };
}

test("AC-955-8: a PATH entry linked to a multi-call launcher starts by its own name", posix, () => {
  const { bin, real, repo } = folders();
  writeFileSync(join(real, "busybox"), MULTICALL);
  chmodSync(join(real, "busybox"), 0o755);
  symlinkSync(join(real, "busybox"), join(bin, "uname"), "file");
  const start = commandFor("uname", [], { env: { PATH: bin }, cwd: repo });
  assert.equal(start.file, join(bin, "uname"), start.why);
  const out = spawnSync(start.file, start.args, { encoding: "utf8", env: start.env });
  assert.equal(out.stdout.trim(), "dispatched", out.stderr);
});

test("AC-955-8: a PATH entry linked into the checkout is still refused", posix, () => {
  const { bin, repo } = folders();
  writeFileSync(join(repo, "busybox"), MULTICALL);
  chmodSync(join(repo, "busybox"), 0o755);
  symlinkSync(join(repo, "busybox"), join(bin, "uname"), "file");
  const start = commandFor("uname", [], { env: { PATH: bin }, cwd: repo });
  assert.equal(start.file, undefined);
  assert.match(start.why, /inside this repo/);
});
