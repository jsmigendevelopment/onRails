// This worker runs in red-on-main's existing process group so its Go subprocesses share the timeout and cleanup.
import { execFile } from "node:child_process";
import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { GREEN, RED, cannotRun } from "./red-on-main-tap.mjs";

const execGo = promisify(execFile);
const MAX_OUTPUT = 64 * 1024 * 1024;
const quote = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// -run treats each slash-delimited name component as its own regexp.
const patternOf = (name) => name.split("/").map((part) => `^${quote(part)}$`).join("/");

function goChildEnv() {
  const { PATH, Path, ...env } = process.env;
  const home = env.HOME;
  const temp = join(home, "tmp");
  const cache = join(home, "go-cache");
  const goTemp = join(home, "go-tmp");
  for (const dir of [temp, cache, goTemp]) mkdirSync(dir);
  return {
    ...env,
    PATH: (PATH ?? Path ?? "").split(delimiter).filter(isAbsolute).join(delimiter),
    NoDefaultCurrentDirectoryInExePath: "1",
    GOENV: "off", GOFLAGS: "", GOPATH: join(home, "go"), GOCACHE: cache, GOMODCACHE: "",
    GOPROXY: "off", GOPRIVATE: "", GONOPROXY: "none", GOSUMDB: "off", GOTOOLCHAIN: "local",
    GOTMPDIR: goTemp, TMPDIR: temp, TMP: temp, TEMP: temp,
  };
}

async function go(args, options) {
  if (!options.env.PATH) return { error: "go is not on PATH" };
  try {
    // The program is fixed, and each package and anchored test pattern is a single argument.
    return await execGo("go", args, { ...options, maxBuffer: MAX_OUTPUT });
  } catch (error) {
    if (error.code === "ENOENT") return { error: "go is not on PATH" };
    if (typeof error.code !== "number") return { error: error.code ?? error.message };
    return { failed: true, stdout: error.stdout, stderr: error.stderr };
  }
}

function eventsOf(stdout) {
  return stdout.trim().split("\n").flatMap((line) => {
    try {
      const value = JSON.parse(line);
      if (value && typeof value === "object") return [value];
    } catch {
      // Older Go releases also print non-JSON build diagnostics.
      return [{ Output: line }];
    }
    return [];
  });
}

const diagnostic = (text, fallback) => text?.split("\n").map((line) => line.trim()).find(Boolean)?.slice(0, 240) ?? fallback;
const noRun = (why) => ({ result: cannotRun(why) });

function verdict(run, pkg, name) {
  if (run.error) return noRun(run.error);
  const events = eventsOf(run.stdout);
  const tests = events.filter((event) => event.Package === pkg && event.Test === name);
  const actions = tests.map((event) => event.Action);
  if (actions.includes("skip")) return noRun(`skipped by Go: ${name}`);
  const seen = actions.filter((action) => action === "run").length;
  const complete = events.findLast((event) => event.Package === pkg && !event.Test)?.Action;
  if (seen === 1 && !run.failed && complete === "pass" && actions.includes("pass")) return { result: GREEN };
  if (seen === 1 && run.failed && complete === "fail" && actions.includes("fail") &&
      !events.some(({ Output }) => /^(?:panic:|fatal error:)/m.test(Output ?? ""))) {
    const detail = events.filter((event) => event.Package === pkg && (event.Test === name || event.Test?.startsWith(name + "/")))
      .flatMap(({ Output }) => Output?.split("\n") ?? [])
      .map((line) => line.trim()).filter((line) => line && !/^(?:=== |--- )/.test(line)).join(" ").slice(0, 400);
    return { result: RED, detail };
  }
  const output = events.map(({ Output }) => Output ?? "").join("");
  return noRun(diagnostic(run.stderr, diagnostic(run.failed ? output.replace(/^# .*\n/gm, "") : "", `Go test did not complete: ${name}`)));
}

function goConfig(tree, dir, file) {
  for (let at = dir; ; at = dirname(at)) {
    const path = join(at, file);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (info?.isFile()) return path;
    if (info || at === tree) return null;
  }
}

async function runTest(tree, path, name) {
  const dir = dirname(join(tree, path));
  const env = goChildEnv();
  const config = goConfig(tree, dir, "go.mod");
  if (!config) {
    const probe = await go(["version"], { cwd: tree, env });
    return noRun(probe.error ?? "no Go module on main for this test file");
  }
  const cwd = dirname(config);
  env.GOWORK = goConfig(tree, dir, "go.work") ?? "off";
  const pkg = `./${relative(cwd, dir).split(sep).join("/")}`;
  if (pkg.includes("...")) return noRun("Go package path contains a wildcard");
  const options = { cwd, env };
  const arg = pkg === "./" ? pkg : `${pkg}/`;
  const listed = await go(["list", "-json", arg], options);
  if (listed.error || listed.failed) return noRun(listed.error ?? diagnostic(listed.stderr, "go list failed"));
  const meta = JSON.parse(listed.stdout);
  if (typeof meta.Dir !== "string" || realpathSync(meta.Dir) !== realpathSync(dir) ||
      ![...(meta.TestGoFiles ?? []), ...(meta.XTestGoFiles ?? [])].includes(basename(path))) {
    return noRun("Go excluded this test file from the package on main");
  }
  return verdict(await go(["test", "-json", "-count=1", "-run", patternOf(name), arg], options), meta.ImportPath, name);
}

try {
  const result = await runTest(...process.argv.slice(2));
  process.stdout.write(JSON.stringify(result));
} catch (error) {
  process.stdout.write(JSON.stringify(noRun(diagnostic(error.message, "could not run Go test"))));
}
