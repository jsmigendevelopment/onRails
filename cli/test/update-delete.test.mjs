import assert from "node:assert/strict";
import { lstatSync, mkdirSync, readlinkSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { hash } from "../src/files.mjs";
import { updateAll } from "../src/update-all.mjs";
import { update } from "../src/update.mjs";
import { exists, fakeSystem, logger, put, read, tmp, unixOnly } from "./helpers.mjs";

const SENTINEL = "outside the project\n";
const SHA = hash(Buffer.from(SENTINEL));
const commands = [["update", update], ["update --all", updateAll]];
const WINDOWS = true;

function fixture() {
  const root = tmp("onrails-update-delete-");
  const dir = join(root, "project"), kitDir = join(root, "kit"), outside = join(root, "outside.txt");
  mkdirSync(dir);
  put(root, "outside.txt", SENTINEL);
  put(kitDir, "manifest.json", JSON.stringify({ kitVersion: "0.2.0", core: {}, packs: {} }));
  const sys = fakeSystem({ home: join(root, "home") });
  const log = logger();
  return {
    root, dir, outside, log, opts: { kitDir, sys, log },
    record: (files) => put(dir, ".onrails.json", JSON.stringify({ kitVersion: "0.1.0", files })),
    assertOutside: () => assert.equal(read(root, "outside.txt"), SENTINEL),
  };
}

function assertRefused(log, key) {
  const line = log.text().split("\n").find((line) => line.startsWith(`  refused ${JSON.stringify(key)} (`));
  assert.match(line ?? "", /\([^()]+\)$/, log.text());
}

test("AC-998-1: both updates refuse unsafe manifest paths and preserve outside files", async (t) => {
  for (const [name, run] of commands) {
    for (const [kind, key, windowsOnly] of [
      ["absolute path", (f) => f.outside],
      ["parent traversal", () => "../outside.txt"],
      ["parent traversal with doubled slashes", () => "sub//..//..//outside.txt"],
      ["encoded traversal", () => "%2e%2e%2foutside.txt"],
      ["parent traversal climbing out and back into the project folder", (f) => {
        put(f.dir, "outside.txt", SENTINEL);
        return "../project/outside.txt";
      }],
      ["backslash traversal", () => "..\\outside.txt", WINDOWS],
      ["Windows absolute drive", (f) => f.outside.replaceAll("\\", "/"), WINDOWS],
      ["Windows relative drive", () => "C:outside.txt", WINDOWS],
      ["dot-slash parent traversal", () => "./../outside.txt"],
      ["traversal after a folder", () => "a/../../outside.txt"],
      ["doubled slashes before the parent", () => "..//outside.txt"],
      ["parent traversal with a trailing slash", () => "../outside.txt/"],
      ["absolute path that does not exist", () => "/onrails-998-missing/x"],
      ["network share path", () => "\\\\server\\share\\x", WINDOWS],
      ["very long traversal", () => `${"../".repeat(3000)}outside.txt`],
      ["empty key", () => ""],
      ["dot key", () => "."],
      ["symlinked parent", (f) => {
        symlinkSync(f.root, join(f.dir, "linked"), process.platform === "win32" ? "junction" : "dir");
        return "linked/outside.txt";
      }],
    ]) {
      await t.test(`${name} with ${kind}`, { skip: windowsOnly && process.platform !== "win32" && "Windows spelling" }, async () => {
        const f = fixture();
        const target = key(f);
        f.record({ [target]: SHA });
        const code = await run(f.dir, f.opts);
        f.assertOutside();
        assert.equal(code, 1, f.log.text());
        assertRefused(f.log, target);
      });
    }
  }
});

test("AC-998-2: both updates still delete untouched files and keep edits beside a refusal", async () => {
  for (const [name, run] of commands) {
    const f = fixture();
    put(f.dir, "obsolete/gone.txt", SENTINEL);
    put(f.dir, "edited.txt", "my edits\n");
    f.record({ [f.outside]: SHA, "obsolete//unused/../gone.txt": SHA, "edited.txt": SHA });
    const code = await run(f.dir, f.opts);
    assert.ok(!exists(f.dir, "obsolete"), `${name} still prunes an empty folder after deleting its file`);
    assert.equal(read(f.dir, "edited.txt"), "my edits\n");
    assert.match(f.log.text(), /keep \(removed from the kit, but you changed it\) edited\.txt/);
    f.assertOutside();
    assert.equal(code, 1, f.log.text());
    assertRefused(f.log, f.outside);
    const manifest = JSON.parse(read(f.dir, ".onrails.json"));
    assert.deepEqual(manifest.files, { [f.outside]: SHA }, "retain the refused key for the next update");
  }
});

test("AC-998-2: a recorded folder, a name under a plain file and a non-text record are left as before", async () => {
  for (const [name, run] of commands) {
    const f = fixture();
    put(f.dir, "folder/keep.txt", "mine\n");
    put(f.dir, "plain.txt", "mine\n");
    put(f.dir, "edited.txt", "mine\n");
    f.record({ folder: SHA, "plain.txt/inner": SHA, "edited.txt": 123, [`${"a/".repeat(3000)}x`]: SHA });
    const code = await run(f.dir, f.opts);
    assert.equal(code, 0, `${name}: ${f.log.text()}`);
    assert.ok(!f.log.text().includes("refused"), f.log.text());
    for (const file of ["folder/keep.txt", "plain.txt", "edited.txt"]) assert.equal(read(f.dir, file), "mine\n");
  }
});

test("both dry runs report refusals and leave the project unchanged", async () => {
  for (const [, run] of commands) {
    const f = fixture();
    const key = "../outside.txt";
    put(f.dir, "obsolete.txt", SENTINEL);
    f.record({ [key]: SHA, "obsolete.txt": SHA });
    const before = read(f.dir, ".onrails.json");
    assert.equal(await run(f.dir, { ...f.opts, dryRun: true }), 1, f.log.text());
    assertRefused(f.log, key);
    f.assertOutside();
    assert.equal(read(f.dir, "obsolete.txt"), SENTINEL);
    assert.equal(read(f.dir, ".onrails.json"), before);
  }
});

test("both updates refuse a recorded file that is a symlink", unixOnly, async () => {
  for (const [, run] of commands) {
    const f = fixture();
    const key = "linked.txt";
    f.record({ [key]: SHA });
    symlinkSync(f.outside, join(f.dir, key), "file");
    const code = await run(f.dir, f.opts);
    f.assertOutside();
    assert.ok(lstatSync(join(f.dir, key)).isSymbolicLink());
    assert.equal(code, 1, f.log.text());
    assertRefused(f.log, key);
  }
});

test("both updates refuse a file or parent swapped after planning", unixOnly, async (t) => {
  for (const [name, run] of commands) {
    for (const swap of ["file symlink", "parent symlink", "regular file"]) {
      await t.test(`${name} with a replacement ${swap}`, async () => {
        const f = fixture();
        const key = "nested/outside.txt", file = join(f.dir, key);
        put(f.dir, key, SENTINEL);
        put(f.dir, "safe.txt", SENTINEL);
        f.record({ [key]: SHA, "safe.txt": SHA });
        const code = await run(f.dir, { ...f.opts, log: (line) => {
          f.log(line);
          if (!line.startsWith("Updating:")) return;
          if (swap === "parent symlink") {
            renameSync(join(f.dir, "nested"), join(f.dir, "original"));
            symlinkSync(f.root, join(f.dir, "nested"), "dir");
          } else {
            renameSync(file, join(f.dir, "original.txt"));
            if (swap === "file symlink") symlinkSync(f.outside, file, "file");
            else put(f.dir, key, SENTINEL);
          }
        } });
        f.assertOutside();
        assert.equal(read(f.dir, key), SENTINEL);
        assert.ok(!exists(f.dir, "safe.txt"), "continue with the next deletion after a refusal");
        assert.equal(code, 1, f.log.text());
        assertRefused(f.log, key);
      });
    }
  }
});

const gone = (dir, path) => !lstatSync(join(dir, path), { throwIfNoEntry: false });

test("AC-998-2: a link to a file inside the project is deleted as a link, or kept if the file was edited", unixOnly, async () => {
  for (const [name, run] of commands) {
    for (const [content, deleted] of [[SENTINEL, true], ["my edits\n", false]]) {
      const f = fixture();
      put(f.dir, "real.txt", content);
      symlinkSync("real.txt", join(f.dir, "linked.txt"), "file");
      f.record({ "linked.txt": SHA });
      const code = await run(f.dir, f.opts);
      assert.equal(code, 0, `${name}: ${f.log.text()}`);
      assert.ok(!f.log.text().includes("refused"), f.log.text());
      assert.equal(gone(f.dir, "linked.txt"), deleted, f.log.text());
      assert.equal(read(f.dir, "real.txt"), content, "the file behind the link stays");
      assert.deepEqual(JSON.parse(read(f.dir, ".onrails.json")).files, {});
      f.assertOutside();
    }
  }
});

test("AC-998-2: a dangling link, a link to a folder and a link to the project root itself are skipped quietly", unixOnly, async () => {
  for (const [name, run] of commands) {
    const f = fixture();
    put(f.dir, "folder/keep.txt", "mine\n");
    symlinkSync("missing.txt", join(f.dir, "dangling.txt"), "file");
    symlinkSync("folder", join(f.dir, "to-folder"), "dir");
    symlinkSync(".", join(f.dir, "to-root"), "dir");
    f.record({ "dangling.txt": SHA, "to-folder": SHA, "to-root": SHA });
    const code = await run(f.dir, f.opts);
    assert.equal(code, 0, `${name}: ${f.log.text()}`);
    assert.ok(!f.log.text().includes("refused"), f.log.text());
    assert.equal(readlinkSync(join(f.dir, "dangling.txt")), "missing.txt");
    assert.equal(readlinkSync(join(f.dir, "to-folder")), "folder");
    assert.equal(readlinkSync(join(f.dir, "to-root")), ".", "a link to the project root itself is a folder link");
    assert.equal(read(f.dir, "folder/keep.txt"), "mine\n");
  }
});

test("AC-998-2: a recorded workflow outside the project is refused and kept, with or without --remove-workflows", unixOnly, async () => {
  for (const [name, run] of commands) {
    for (const removeWorkflows of [false, true]) {
      for (const link of [false, true]) {
        const f = fixture();
        put(f.root, ".github/workflows/site.yml", SENTINEL);
        const key = link ? "wf/site.yml" : "../.github/workflows/site.yml";
        if (link) symlinkSync(join(f.root, ".github/workflows"), join(f.dir, "wf"), "dir");
        f.record({ [key]: SHA });
        const code = await run(f.dir, { ...f.opts, removeWorkflows });
        assert.equal(code, 1, `${name} ${key} ${removeWorkflows}: ${f.log.text()}`);
        assertRefused(f.log, key);
        assert.equal(read(f.root, ".github/workflows/site.yml"), SENTINEL, "the outside workflow stays");
        assert.deepEqual(JSON.parse(read(f.dir, ".onrails.json")).files, { [key]: SHA }, "the refused key stays recorded");
      }
    }
  }
});

test("AC-998-2: on Linux and macOS a backslash or a drive letter is an ordinary file name", { skip: process.platform === "win32" && "Windows reads these as separators" }, async () => {
  for (const [name, run] of commands) {
    for (const key of ["a\\b.txt", "a:b.txt", "..\\x.txt", "\\\\server\\share\\x", "C:x.txt", "C:/abs/x.txt"]) {
      const f = fixture();
      put(f.dir, key, SENTINEL);
      f.record({ [key]: SHA });
      const code = await run(f.dir, f.opts);
      assert.equal(code, 0, `${name} ${key}: ${f.log.text()}`);
      assert.ok(!exists(f.dir, key), `${name} deletes the file named ${key}`);
      assert.ok(!f.log.text().includes("refused"), f.log.text());
      f.assertOutside();
    }
  }
});
