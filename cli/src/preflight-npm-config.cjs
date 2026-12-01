// Use the npm on PATH to load its configuration, stopping before npm creates its cache or log files.
const { realpathSync, writeFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { basename } = require("node:path");

// Resolve npmrc substitutions against the same environment as the regular probes.
delete process.env.NODE_OPTIONS;
const entry = realpathSync(process.argv[1]);
// npm.cmd resolves the global install with this helper before starting the CLI.
if (basename(entry) === "npm-prefix.js") return;
if (basename(entry) !== "npm-cli.js") process.exit(1);
const fromCli = createRequire(entry);
const fromNpm = createRequire(fromCli.resolve("../lib/npm.js"));
const Config = fromNpm("@npmcli/config");
const load = Config.prototype.load;
Config.prototype.load = async function () {
  await load.call(this);
  writeFileSync(1, JSON.stringify({ cache: this.get("cache"), logs: this.get("logs-dir") ?? null }) + "\n");
  // npm's exit handler treats stopping before CLI initialization as a failure.
  process.removeAllListeners("exit");
  process.exit(0);
};
