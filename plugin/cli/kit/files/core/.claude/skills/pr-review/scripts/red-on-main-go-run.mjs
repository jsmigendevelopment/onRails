// This worker runs in red-on-main's existing process group so its Go subprocesses share the timeout and cleanup.
import { execFile } from "node:child_process";
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, delimiter, dirname, isAbsolute, join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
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
    GOENV: "off", GO111MODULE: "on", GOFLAGS: "", GOPATH: join(home, "go"), GOCACHE: cache, GOMODCACHE: "",
    GOWORK: "off", GOPROXY: "off", GOPRIVATE: "", GONOPROXY: "none", GOSUMDB: "off", GOTOOLCHAIN: "local",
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
  const duplicates = await duplicateRoot(meta, env, name.split("/")[0]);
  if (duplicates) return noRun(duplicates);
  return verdict(await go(["test", "-json", "-count=1", "-run", patternOf(name), arg], options), meta.ImportPath, name);
}

async function duplicateRoot(meta, env, name) {
  // Go registers internal and external tests in the same binary, then silently suffixes
  // duplicate names. Either package could get the unsuffixed name that our filter selects.
  if (!meta.TestGoFiles?.length || !meta.XTestGoFiles?.length) return null;
  const paths = [...meta.TestGoFiles, ...meta.XTestGoFiles].map((file) => join(meta.Dir, file));
  const manifest = join(env.HOME, "package-tests.json");
  writeFileSync(manifest, JSON.stringify(paths));
  const scan = await discover(manifest, { cwd: env.HOME, env: { ...env, GOWORK: "off" } });
  if (scan.error) return scan.error;
  const failure = scan.parsed.find(({ error }) => error)?.error;
  if (failure) return diagnostic(failure, "could not parse the active Go test files");
  const matches = scan.parsed.flatMap(({ entries }) => entries ?? []).filter((entry) => entry.name === name);
  return matches.length > 1 ? `duplicate Go test name across packages: ${name}` : null;
}

async function discover(manifest, options = { cwd: process.cwd(), env: goChildEnv() }) {
  const files = ["red-on-main-go-ast.go", "red-on-main-go-calls.go"]
    .map((file) => fileURLToPath(new URL(file, import.meta.url)));
  const env = { ...options.env, GO111MODULE: "off", GOWORK: "off", GOOS: undefined, GOARCH: undefined };
  const run = await go(["run", ...files, manifest], { ...options, env });
  if (run.error || run.failed) {
    return { error: run.error ?? diagnostic(run.stderr, "Go test discovery failed") };
  }
  return { parsed: JSON.parse(run.stdout) };
}

const [mode, ...args] = process.argv.slice(2);
try {
  const result = mode === "discover" ? await discover(...args) : await runTest(...args);
  process.stdout.write(JSON.stringify(result));
} catch (error) {
  const reason = diagnostic(error.message, "could not run Go");
  process.stdout.write(JSON.stringify(mode === "discover" ? { error: reason } : noRun(reason)));
}
