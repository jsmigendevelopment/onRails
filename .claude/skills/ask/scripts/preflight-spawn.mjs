import { spawnSync } from "node:child_process";
import { debuglog } from "node:util";

const childDebug = debuglog("child_process");

/** Keep Node startup options and tracing out of every probe's descendants. */
export function cleanProbeEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !/^NODE_(?:DEBUG|OPTIONS)$/i.test(key)));
}

/** Launch without letting Node dump the child's environment to the parent's stderr. */
export function quietSpawn(start, file, args, opts) {
  if (!childDebug.enabled) return start(file, args, opts);
  // Node caches NODE_DEBUG at startup and writes the trace synchronously, even for async spawn.
  const stderr = process.stderr;
  const write = stderr.write;
  stderr.write = function (chunk, ...rest) {
    if (typeof chunk === "string" && chunk.startsWith("CHILD_PROCESS ")) return true;
    return write.call(this, chunk, ...rest);
  };
  try {
    return start(file, args, opts);
  } finally {
    stderr.write = write;
  }
}

/** Start a synchronous probe with the same parent-side trace protection. */
export function quietSpawnSync(file, args, opts) {
  return quietSpawn(spawnSync, file, args, opts);
}
