// #3341 slice 5: load with --import ahead of orphan-counts.mjs to prove the count starts and signals no process.
// Every child-process start and process.kill throws, so a run that tried either exits non-zero with this message.
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const refuse = (name) => () => {
  throw new Error(`no-processes: ${name} was called; orphan-counts must only read its input file`);
};
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) cp[name] = refuse(name);
syncBuiltinESMExports();
process.kill = refuse("process.kill");
