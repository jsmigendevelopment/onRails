import child from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const { searchParams } = new URL(import.meta.url);
const maxBuffer = searchParams.get("maxBuffer");
const delimiter = searchParams.get("delimiter");
const spawn = child.spawnSync;

child.spawnSync = (command, args, options) => {
  if (command === "git") {
    if (maxBuffer !== null) {
      options.maxBuffer = Math.min(options.maxBuffer, Number(maxBuffer));
    }
    if (delimiter !== null && args.includes("--raw")) {
      const diff = spawn(command, args, options);
      const end = delimiter === "header" ? diff.stdout.indexOf(0) : diff.stdout.length - 1;
      return { ...diff, stdout: diff.stdout.subarray(0, end) };
    }
  }
  return spawn(command, args, options);
};

syncBuiltinESMExports();
