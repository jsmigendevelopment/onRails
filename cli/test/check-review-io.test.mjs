import assert from "node:assert/strict";
import { once } from "node:events";
import { closeSync, cpSync, existsSync, openSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { spawn, spawnSync } from "./child.mjs";
import { fake, put, safeEnv, tmp } from "./helpers.mjs";
import { check, draft, fails, LIMIT, NICE, passes, PR, ROOT, SCRIPT, SHA } from "./check-review-fixtures.mjs";

test("AC-1325-7: WHEN --pr is missing or not a positive safe integer THEN the check exits non-zero", () => {
  const draftText = draft([]);
  for (const suffix of [[], ["--pr"], ...["0", "-1", "1.5", "1e2", "9007199254740992"].map((pr) => ["--pr", pr])]) {
    const result = check(draftText, { args: ["--sha", SHA, ...suffix] });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /usage: .*--pr <n>/);
  }
});

test("OS: stdin files in spaced paths keep LF and CRLF, Windows locations and Unicode", () => {
  const file = join(tmp("review input "), "draft with spaces.md");
  const text = draft([{ ...NICE, location: "C:\\Program Files\\texte.mjs:14", evidence: "Même entrée 🧪." }], { nice: 1 });
  for (const input of [text, text.replaceAll("\n", "\r\n")]) {
    writeFileSync(file, input);
    const fd = openSync(file, "r");
    try {
      passes(check(undefined, { fd }));
    } finally {
      closeSync(fd);
    }
  }
});

test("Input: malformed and truncated UTF-8 fail, and the cap counts bytes", () => {
  const prefix = Buffer.from(draft([]));
  for (const bytes of [[0xc3, 0x28], [0xf0, 0x9f]]) {
    fails(check(Buffer.concat([prefix, Buffer.from(bytes)])), /UTF-8/);
  }
  const padding = LIMIT - prefix.length;
  const exact = Buffer.concat([prefix, Buffer.from("é".repeat(Math.floor(padding / 2)) + "x".repeat(padding % 2))]);
  assert.equal(exact.length, LIMIT);
  passes(check(exact));
  fails(check(Buffer.concat([exact, Buffer.from("x")])), new RegExp(`${LIMIT} bytes`));
});

function pipe(errorFile) {
  const path = join(ROOT, SCRIPT);
  assert.ok(existsSync(path), `checker absent at ${path}`);
  const fd = openSync(errorFile, "w");
  try {
    const child = spawn(process.execPath, [path, "--sha", SHA, "--pr", String(PR)], {
      env: safeEnv(), stdio: ["pipe", "ignore", fd], timeout: 5000,
    });
    child.stdin.on("error", () => {}); // The size guard can close stdin while the writer still has it open.
    return child;
  } finally {
    closeSync(fd);
  }
}

test("Input: UTF-8 can span writes, and an oversized draft fails before EOF", { timeout: 10000 }, async () => {
  const dir = tmp("review-pipe-");
  const splitError = join(dir, "split");
  const sizeError = join(dir, "size");
  const split = pipe(splitError);
  try {
    const closed = once(split, "close");
    const text = Buffer.from(draft([{ ...NICE, evidence: "Même entrée 🧪." }], { nice: 1 }));
    const cut = text.indexOf(0xf0) + 2;
    const writing = new Promise((done, fail) => split.stdin.write(text.subarray(0, cut), (error) => error ? fail(error) : done()));
    await writing;
    split.stdin.end(text.subarray(cut));
    assert.deepEqual(await closed, [0, null], readFileSync(splitError, "utf8"));

    const oversized = pipe(sizeError);
    try {
      const rejected = once(oversized, "close");
      oversized.stdin.write(Buffer.alloc(LIMIT + 1));
      assert.deepEqual(await rejected, [1, null]);
      assert.equal(oversized.stdin.writableEnded, false, "the writer never sent EOF");
      assert.match(readFileSync(sizeError, "utf8"), new RegExp(`${LIMIT} bytes`));
    } finally {
      oversized.kill();
    }
  } finally {
    split.kill();
  }
});

function stoppedTools() {
  const bin = tmp("review-bin-");
  for (const name of ["git", "npm", "corepack"]) {
    fake(bin, name, "#!/bin/sh\nprintf called > called\nexit 12\n");
    fake(bin, `${name}.cmd`, "@echo called>called\n@exit /b 12\n");
  }
  return bin;
}

test("Git and environment: checker needs no Git checkout, clock or project directory", () => {
  const cwd = tmp("review-cwd-");
  const bin = stoppedTools();
  const extras = {
    CLAUDE_PROJECT_DIR: join(cwd, "absent"), GIT_DIR: join(cwd, "no-git"),
    GIT_WORK_TREE: join(cwd, "no-tree"), GIT_INDEX_FILE: join(cwd, "no-index"),
    npm_config_prefix: join(cwd, "no-npm"),
  };
  const text = draft([]);
  for (const [ONRAILS_NOW, TZ] of [["bad clock", "Pacific/Honolulu"], ["2026-11-27T14:32:00Z", "UTC"]]) {
    passes(check(text, { cwd, env: safeEnv({ ...extras, ONRAILS_NOW, TZ }, { bins: [bin], cwd }) }));
  }
  assert.deepEqual(readdirSync(cwd), []);
});

test("Worktrees: relative and absolute checker paths find the reader in a spaced linked checkout", () => {
  assert.ok(existsSync(join(ROOT, SCRIPT)), `checker absent at ${join(ROOT, SCRIPT)}`);
  const cwd = tmp("review-worktrees-");
  const worktree = join(cwd, "detached worktree");
  const git = (...args) => {
    const result = spawnSync("git", [
      "-c", "core.hooksPath=/dev/null", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args,
    ], { cwd, env: safeEnv(), stdio: ["ignore", "ignore", "inherit"], timeout: 5000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `git ${args.join(" ")}`);
  };
  git("init", "-q");
  git("commit", "--allow-empty", "-qm", "fixture");
  git("worktree", "add", "--detach", worktree, "HEAD");
  put(worktree, SCRIPT, readFileSync(join(ROOT, SCRIPT), "utf8"));
  for (const skill of ["ask", "coordinate", "pr-review"]) {
    const scripts = join(".agents", "skills", skill, "scripts");
    cpSync(join(ROOT, scripts), join(worktree, scripts), { recursive: true });
  }
  passes(check(draft([]), { cwd: worktree, path: SCRIPT }));
  passes(check(draft([]), { cwd, path: join(worktree, SCRIPT) }));
});

test("Packaging: npm and plugin kits ship both mirrors of the checker", () => {
  const sourceExists = existsSync(join(ROOT, SCRIPT));
  const cwd = tmp("review-packaged-");
  const bin = stoppedTools();
  const env = safeEnv({ npm_config_prefix: join(cwd, "other prefix") }, { bins: [bin], cwd });
  for (const kit of ["cli/kit", "plugin/cli/kit"]) {
    const { core } = JSON.parse(readFileSync(join(ROOT, kit, "manifest.json"), "utf8"));
    for (const mirror of [".agents", ".claude"]) {
      const script = SCRIPT.replace(".agents", mirror);
      const path = join(ROOT, kit, "files/core", script);
      if (process.env.ONRAILS_1325_BASE_PROBE === "1") {
        assert.equal(sourceExists, false);
        assert.equal(core[script], undefined);
        assert.equal(existsSync(path), false);
      } else {
        assert.match(core[script], /^[a-f0-9]{64}$/);
        passes(check(draft([]), { cwd, env, path }));
      }
    }
  }
  assert.deepEqual(readdirSync(cwd), []);
});
