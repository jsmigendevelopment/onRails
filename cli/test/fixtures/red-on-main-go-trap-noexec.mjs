import child from "node:child_process";
import { writeSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
for (const method of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  const start = child[method];
  child[method] = (command, ...args) => {
    if (command === "git") return start(command, ...args);
    writeSync(2, "unexpected process: " + command + "\n");
    throw new Error("unexpected process");
  };
}
syncBuiltinESMExports();
