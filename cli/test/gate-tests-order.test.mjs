// #1524: the gate runs the evals suite beside the CLI suite, then the timing suite alone, and logs each step's time.
// A fake step stands in for gate.mjs's: it records when each suite starts and closes and answers on the JSON channel.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { runTests } from "../../.agents/skills/coordinate/scripts/gate-tests.mjs";
import { tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
// Each suite's close time on a fake clock, in ms, and a small real delay so the closes come in this order.
const CLOSE = { "CLI tests": [269_000, 30], evals: [184_000, 15], "CLI timing tests": [513_000, 5] };

function tree(files) {
  const root = tmp("onrails-gate-order-");
  for (const file of files) {
    mkdirSync(join(root, dirname(file)), { recursive: true });
    writeFileSync(join(root, file), "");
  }
  return root;
}

/** A fake gate step: one record per suite, the evals TAP written to its file, totals on the JSON channel. */
function fakeStep({ root, clock, fail = {}, throwOn, writeTap = true } = {}) {
  const calls = [];
  const events = [];
  const step = (name, file, args, folder, onLine) => {
    if (name === throwOn) throw new Error(`check directory was removed or replaced: ${folder}`);
    const destination = args.find((a) => a.startsWith("--test-reporter-destination=")).split("=")[1];
    const files = args.filter((a) => a.startsWith("./") && a.endsWith(".test.mjs"));
    calls.push({ name, folder, concurrency: args.find((a) => a.startsWith("--test-concurrency=")), files, destination });
    events.push(`start ${name}`);
    const [at, delay] = CLOSE[name];
    return new Promise((done) => setTimeout(() => {
      if (destination !== "stderr" && writeTap) writeFileSync(destination, `TAP version 13\n# Subtest: ${name} whole\nok 1 - ${name} whole\n`);
      const failed = fail[name] ? 1 : 0;
      if (failed) onLine(JSON.stringify({ file: join(root, folder, files[0]), names: [fail[name]], aggregate: false, testFailure: true }));
      onLine(JSON.stringify({ counts: { tests: 2, passed: 2 - failed, failed, cancelled: 0, skipped: 0, todo: 0 } }));
      clock.t = at;
      events.push(`close ${name}`);
      done({ code: failed, problem: failed ? "exit 1" : "" });
    }, delay));
  };
  return { step, calls, events };
}

async function run(root, options = {}) {
  const clock = { t: 0 };
  const fake = fakeStep({ root, clock, ...options });
  const lines = [];
  const problems = await runTests(root, fake.step, new Map(), (line) => lines.push(line), { now: () => clock.t });
  return { ...fake, lines, problems };
}

const FIXTURE = ["cli/test/a.test.mjs", "cli/test/b.test.mjs", "cli/test/kit-gate.test.mjs", "cli/test/map.test.mjs", "evals/test/e.test.mjs"];

test("AC-1524-3: WHEN the gate runs THEN each suite runs the same files at the same concurrency as before", async () => {
  const { calls } = await run(tree(FIXTURE));
  const byName = Object.fromEntries(calls.map((c) => [c.name, c]));
  assert.deepEqual(Object.keys(byName).sort(), ["CLI tests", "CLI timing tests", "evals"]);
  assert.deepEqual(byName["CLI tests"].files, ["./test/a.test.mjs", "./test/b.test.mjs"]);
  assert.equal(byName["CLI tests"].concurrency, "--test-concurrency=4");
  assert.deepEqual(byName["CLI timing tests"].files, ["./test/kit-gate.test.mjs", "./test/map.test.mjs"]);
  assert.equal(byName["CLI timing tests"].concurrency, "--test-concurrency=1");
  assert.deepEqual(byName.evals.files, ["./evals/test/e.test.mjs"]);
  assert.equal(byName.evals.concurrency, "--test-concurrency=1");
  // On the kit itself, every CLI and evals test file runs exactly once, in one of the three suites.
  const real = await run(REPO);
  const ran = real.calls.flatMap((c) => c.files.map((f) => join(c.folder, f)));
  const want = [...readdirSync(join(REPO, "cli/test")).filter((f) => f.endsWith(".test.mjs")).map((f) => join("cli", "test", f)),
    ...readdirSync(join(REPO, "evals/test")).filter((f) => f.endsWith(".test.mjs")).map((f) => join("evals", "test", f))];
  assert.deepEqual(ran.sort(), want.sort());
});

test("AC-1524-4: WHEN the timing suite runs THEN no other suite is running, and the CLI and evals suites run together", async () => {
  const { events, calls } = await run(tree(FIXTURE));
  assert.deepEqual(calls.map((c) => c.name), ["CLI tests", "evals", "CLI timing tests"], "CLI and evals start together, then timing");
  assert.ok(events.indexOf("start evals") < events.indexOf("close CLI tests"), `evals starts before the CLI suite closes: ${events}`);
  assert.ok(events.indexOf("start CLI tests") < events.indexOf("close evals"), `the CLI suite starts before evals closes: ${events}`);
  const timing = events.indexOf("start CLI timing tests");
  assert.ok(timing > events.indexOf("close CLI tests") && timing > events.indexOf("close evals"), `timing starts after both close: ${events}`);
});

test("AC-1524-6: WHEN a step ends THEN its log line names its wall seconds, and the last line lists every step's time", async () => {
  const { lines, calls } = await run(tree(FIXTURE));
  assert.ok(lines.includes("[CLI tests] done in 269 s"), lines.join("\n"));
  assert.ok(lines.includes("[evals] done in 184 s"), lines.join("\n"));
  assert.ok(lines.includes("[CLI timing tests] done in 244 s"), lines.join("\n"));
  assert.match(lines.at(-2), /^Totals: /);
  assert.equal(lines.at(-1), "Step times: CLI tests 269 s, evals 184 s, CLI timing tests 244 s");
  // The evals output comes whole, after the CLI suite's and before the timing suite's; the other two stream to stderr.
  const evalsTap = lines.findIndex((l) => l.startsWith("TAP version 13\n# Subtest: evals whole"));
  assert.ok(evalsTap > lines.indexOf("[CLI tests] done in 269 s") && evalsTap < lines.indexOf("[evals] done in 184 s"), lines.join("\n"));
  assert.deepEqual(calls.map((c) => c.destination === "stderr"), [true, false, true]);
  assert.equal(existsSync(dirname(calls[1].destination)), false, "the private TAP folder is removed");
});

test("#1524: WHEN a test fails in the evals suite run beside the CLI suite THEN the gate still reports it as new", async () => {
  const { problems, lines } = await run(tree(FIXTURE), { fail: { evals: "breaks" } });
  assert.deepEqual(problems, ["evals/test/e.test.mjs > breaks"]);
  assert.ok(lines.includes("new: evals/test/e.test.mjs > breaks"), lines.join("\n"));
});

test("#1524: WHEN one of the two side-by-side steps throws THEN the gate waits for the other, then fails", async () => {
  const clock = { t: 0 };
  const root = tree(FIXTURE);
  const fake = fakeStep({ root, clock, throwOn: "evals" });
  await assert.rejects(runTests(root, fake.step, new Map(), () => {}, { now: () => clock.t }), /removed or replaced/);
  assert.deepEqual(fake.events, ["start CLI tests", "close CLI tests"], "the CLI suite closed first, and timing never started");
});

// #1617: files whose tests hold a CPU-ratio or wall-time limit run in the timing suite, alone, on a quiet machine.
const TIMED = ["check-notes-attack", "check-notes-hidden", "check-notes-html-attack", "check-outline-attack", "supply-chain-2b-hosts",
  "fetch-guard-filters", "check-prose-review", "exfil", "fetch-guard-fetchers", "figures-spec", "figures-render-text",
  "figures-svg", "exfil-hosts-timing", "full-row-timing", "kit-gate-quiet"];

test("AC-1617-1: WHEN the gate runs THEN check-notes-attack and the other speed-limited files run in the CLI timing suite, not the CLI suite", async () => {
  const { calls } = await run(REPO);
  const byName = Object.fromEntries(calls.map((c) => [c.name, c]));
  assert.equal(byName["CLI timing tests"].concurrency, "--test-concurrency=1");
  for (const name of TIMED) {
    const file = `./test/${name}.test.mjs`;
    assert.ok(existsSync(join(REPO, "cli", file)), `${file} exists`);
    assert.ok(byName["CLI timing tests"].files.includes(file), `${file} runs in the CLI timing suite`);
    assert.ok(!byName["CLI tests"].files.includes(file), `${file} does not run in the CLI suite`);
  }
});

// #1605: the TAP folder lives in the folder the gate passes (its private run folder), never in the system temp folder.
// While the step runs, TMPDIR points at an empty folder of its own, so a write there shows.
async function inFolder(root, options = {}) {
  const clock = { t: 0 };
  const folder = tmp("onrails-gate-run-");
  const fake = fakeStep({ root, clock, ...options });
  const lines = [];
  const previous = process.env.TMPDIR;
  const temp = tmp("onrails-gate-caller-temp-");
  process.env.TMPDIR = temp;
  try {
    const result = runTests(root, fake.step, new Map(), (line) => lines.push(line), { now: () => clock.t, folder });
    return { ...fake, lines, folder, temp, result: await result.then((problems) => ({ problems }), (error) => ({ error })) };
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
  }
}

test("AC-1605-1: WHEN the gate's test step runs THEN the evals TAP file is inside the given run folder, and nothing is written in the system temp folder", async () => {
  const { calls, folder, temp, result } = await inFolder(tree(FIXTURE));
  assert.deepEqual(result.problems, []);
  const tap = calls.find((c) => c.name === "evals").destination;
  assert.equal(dirname(dirname(tap)), folder, `the TAP file is in a folder made inside the run folder: ${tap}`);
  assert.match(basename(dirname(tap)), /^onrails-gate-tap-/);
  assert.deepEqual(readdirSync(temp), [], "nothing in the system temp folder");
});

test("AC-1605-2: WHEN the run ends, pass, fail or throw, THEN the TAP folder is gone", async () => {
  for (const options of [{}, { fail: { evals: "breaks" } }, { throwOn: "evals" }]) {
    const { folder, result } = await inFolder(tree(FIXTURE), options);
    assert.equal(Boolean(result.error), Boolean(options.throwOn), JSON.stringify(options));
    assert.deepEqual(readdirSync(folder), [], `the run folder holds no TAP folder after ${JSON.stringify(options)}`);
  }
});

test("AC-1605-4: WHEN the evals TAP file is missing at the end of the step THEN the evals suite is reported incomplete, and the gate fails", async () => {
  const { lines, result } = await inFolder(tree(FIXTURE), { writeTap: false });
  assert.deepEqual(result.problems, ["evals gave incomplete results"]);
  assert.ok(lines.includes("[evals] TAP file missing: its output was lost"), lines.join("\n"));
  assert.ok(lines.includes("[evals] done in 184 s"), lines.join("\n"));
});
