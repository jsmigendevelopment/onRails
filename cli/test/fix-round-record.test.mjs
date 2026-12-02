import assert from "node:assert/strict";
import { linkSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { spawnSync } from "./child.mjs";
import { exists, put, safeEnv, unixOnly } from "./helpers.mjs";
import { comparisonRepo, record, runRecordFile } from "./fix-round-fixture.mjs";

function assertRecordUsageError(dir, file) {
  const run = runRecordFile(dir, file);
  assert.ifError(run.error);
  assert.equal(run.status, 2, run.stdout || run.stderr);
  assert.equal(run.stdout, "");
  assert.ok(run.stderr);
  assert.ok(!exists(dir, ".onrails/fix-rounds"));
}

test("Record and timing: invalid UTF-8 signature bytes cannot become a matching failure", () => {
  const { dir, input } = comparisonRepo();
  const failure = input.failures[0];
  const json = JSON.stringify({
    ...input, failures: [{ ...failure, signature: "head byte", baseline: { ...failure.baseline, signature: "main byte" } }],
  });
  const [before, afterHead] = json.split("head byte");
  const [between, after] = afterHead.split("main byte");
  writeFileSync(join(dir, "record.json"), Buffer.concat([
    Buffer.from(before), Buffer.of(0xff), Buffer.from(between), Buffer.of(0xfe), Buffer.from(after),
  ]));
  assertRecordUsageError(dir, "record.json");
});

test("Record and timing: a FIFO and a link to it are rejected without waiting for a writer", unixOnly, () => {
  const { dir } = comparisonRepo();
  const fifo = spawnSync("mkfifo", ["record.fifo"], {
    cwd: dir, env: safeEnv(), encoding: "utf8", stdio: ["ignore", "ignore", "pipe"], timeout: 2000,
  });
  assert.ifError(fifo.error);
  assert.equal(fifo.status, 0, fifo.stderr);
  symlinkSync("record.fifo", join(dir, "record.json"));
  assertRecordUsageError(dir, "record.json");
  assertRecordUsageError(dir, "record.fifo");
});

test("Record and timing: directories and links to regular records are rejected", () => {
  const { dir, input } = comparisonRepo();
  assertRecordUsageError(dir, ".");
  if (process.platform !== "win32") {
    put(dir, "regular.json", JSON.stringify(input));
    symlinkSync("regular.json", join(dir, "record.json"));
    linkSync(join(dir, "regular.json"), join(dir, "hard.json"));
    assertRecordUsageError(dir, "record.json");
    assertRecordUsageError(dir, "hard.json");
  }
});

test("Record and timing: the record limit is 1 MiB of bytes", () => {
  const { dir } = comparisonRepo();
  const json = JSON.stringify({ ...record(), note: "é" });
  const file = "record.json";
  const atLimit = json + " ".repeat(2 ** 20 - Buffer.byteLength(json));
  put(dir, file, atLimit);
  const run = runRecordFile(dir, file);
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), { rounds: 0, failures: [] });
  put(dir, file, atLimit + " ");
  assertRecordUsageError(dir, file);
});
