import { appendFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn as checkedSpawn, spawnSync as checkedSync } from "./child.mjs";
import { safePath } from "./safe-path-preload.mjs";

const probe = JSON.parse(process.env.RED_ON_MAIN_PROBE);
process.env.PATH = safePath(...probe.bins);
const entry = pathToFileURL(probe.script).href;
const go = new URL("red-on-main-go.mjs", entry).href;
const transport = fileURLToPath(new URL("./fixtures/red-on-main-transport.mjs", import.meta.url));
const log = (record) => appendFileSync(probe.log, JSON.stringify(record) + "\n");

// Only the two shipped modules are redirected. The test bridge still launches every child through child.mjs.
registerHooks({
  resolve(specifier, context, next) {
    if ((context.parentURL === entry || context.parentURL === go) && /^node:child_process$/.test(specifier)) {
      return { url: import.meta.url, shortCircuit: true };
    }
    if (probe.limits && context.parentURL === entry && specifier === "./red-on-main-go.mjs") {
      const source = `import { reportGoTests as report } from ${JSON.stringify(go)};
export const reportGoTests = (options) => report(options, ${JSON.stringify(probe.limits)});`;
      const wrapper = join(dirname(probe.log), "go-limits.mjs");
      writeFileSync(wrapper, source);
      return { url: pathToFileURL(wrapper).href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});

function record(kind, command, args, options) {
  const env = options.env;
  log({ kind, command, args, cwd: options.cwd, keys: Object.keys(env).filter((key) => env[key] !== undefined),
    detached: options.detached, stdio: options.stdio });
}

export function spawnSync(command, args, options) {
  record("sync", command, args, options);
  const { env } = options;
  if (probe.copyFailure && args.includes("blob") && args.some((arg) => arg.endsWith(`:${probe.copyFailure}`))) {
    return { status: 1, stderr: "fixture copy read failed" };
  }
  return checkedSync(command, args, { ...options, env });
}

export function spawn(command, args, options) {
  record("stream", command, args, options);
  const { env } = options;
  const [, mode, object] = args.slice(4);
  const override = probe.legacyCatFile && args.includes("cat-file") && args.includes("-z") ? { status: 129 }
    : args.includes("--raw") ? probe.list : mode === "blob" ? probe.blobs?.[object] : undefined;
  if (!override) return checkedSpawn(command, args, { ...options, env });
  if (override.missing) return checkedSpawn(join(options.cwd, "no-such-git"), [], { ...options, env });
  return checkedSpawn(process.execPath, [transport, JSON.stringify({ ...override, log: probe.log })], { ...options, env });
}
