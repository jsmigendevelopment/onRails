// Loaded with --import into red-on-main.mjs: logs every child it starts and swaps in the faults a test asks for.
// A stub of the default import, so each child still gets a checked env.
import cp from "node:child_process";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { checkPath, safePath } from "./safe-path-preload.mjs";

const probe = JSON.parse(process.env.RED_ON_MAIN_PROBE);
process.env.PATH = safePath(...probe.bins);
const real = { spawn: cp.spawn, spawnSync: cp.spawnSync };
const log = (record) => appendFileSync(probe.log, JSON.stringify(record) + "\n");

// A fake Git stream: chunks with real boundaries, bulk bytes, an optional stall, then an exit status.
const FAKE = `const f = JSON.parse(process.argv[1]);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
for (const chunk of f.chunks ?? []) { process.stdout.write(Buffer.from(chunk, "latin1")); await wait(20); }
if (f.repeat) process.stdout.write(f.repeat[0].repeat(f.repeat[1]));
if (f.stall) await wait(15_000);
process.exitCode = f.status ?? 0;`;

/** The first rule whose words are all among the arguments, after the launch is logged. */
function seen(kind, command, args, options) {
  const env = checkPath(options.env, options.cwd);
  const has = (word) => args.some((arg) => arg === word || arg.endsWith(`:${word}`));
  const fault = probe.rules.find((rule) => command === "git" && (rule.kind ?? "stream") === kind && rule.when.every(has));
  log({ kind, command, args, cwd: options.cwd, keys: Object.keys(env).filter((key) => env[key] !== undefined) });
  return fault;
}

cp.spawnSync = (command, args, options) => {
  const fault = seen("sync", command, args, options);
  if (fault) return { status: fault.status, stdout: fault.stdout ?? "", stderr: fault.stderr ?? "", error: fault.error && new Error(fault.error) };
  return real.spawnSync(command, args, options);
};
cp.spawn = (command, args, options) => {
  const fault = seen("stream", command, args, options);
  if (!fault) return real.spawn(command, args, options);
  if (fault.missing) return real.spawn(join(options.cwd, "no-such-git"), [], options);
  const child = real.spawn(process.execPath, ["--input-type=module", "-e", FAKE, JSON.stringify(fault)], options);
  log({ fake: child.pid });
  return child;
};
syncBuiltinESMExports();

// Shortens the Go reader's 5 s deadline, and nothing longer or shorter, so a stall test ends sooner.
if (probe.shortMs) {
  const timer = globalThis.setTimeout;
  globalThis.setTimeout = (run, ms, ...rest) => timer(run, ms > 4_000 && ms <= 5_000 ? probe.shortMs : ms, ...rest);
}
