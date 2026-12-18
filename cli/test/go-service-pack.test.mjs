import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { addPack, listPacks } from "../src/add.mjs";
import { spawnSync } from "./child.mjs";
import { logger, put, safeEnv, tmp } from "./helpers.mjs";

const goDir = ["/usr/local/go/bin", "/usr/lib/go/bin", "/opt/homebrew/opt/go/bin"].find((dir) => existsSync(join(dir, "go")));
const has = (...paths) => paths.some((path) => existsSync(path));
const skip = process.platform === "win32" ? "checked on Linux and macOS" : !goDir ? "no Go toolchain found"
  : !has("/usr/bin/make", "/bin/make") ? "no make" : !has("/usr/bin/cc", "/usr/bin/gcc", "/usr/bin/clang") ? "no C compiler for -race" : false;

test("#2089: add --list names the go-service pack", () => {
  const log = logger();
  assert.equal(listPacks({ log }), 0);
  assert.match(log.text(), /^ {2}go-service \(\d+ files\)$/m);
});

test("AC-2089-1: WHEN the pack is added to an empty folder THEN its check command passes with no edits", { skip, timeout: 900_000 }, () => {
  const dir = tmp("onrails-go-service-");
  assert.deepEqual(readdirSync(dir), []);
  assert.equal(addPack("go-service", dir, { log: logger() }), 0);
  const make = (target) => spawnSync("make", [target], { cwd: dir, env: safeEnv({}, { bins: [goDir] }), encoding: "utf8", timeout: 900_000 });
  const run = make("check");
  assert.equal(run.status, 0, `make check failed:\n${run.stdout.slice(-3000)}\n${run.stderr.slice(-3000)}`);
  assert.ok(existsSync(join(dir, "bin", "app")), "make check built the binary");

  put(dir, "internal/notes/service/forbidden.go", 'package service\n\nimport _ "modernc.org/sqlite"\n');
  const lint = make("lint");
  assert.equal(lint.status, 2, `AC-2089-3: make lint must fail on the prohibited import:\n${lint.stdout}\n${lint.stderr}`);
  assert.match(lint.stderr, /^internal\/notes\/service\/forbidden\.go: imports modernc\.org\/sqlite: only internal\/<module>\/repository may touch the database$/m);
});
