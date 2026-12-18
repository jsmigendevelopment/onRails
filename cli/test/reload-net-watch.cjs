// #2415, AC-2415-4: loaded with --require into every node process the reload starts (NODE_OPTIONS carries it to the
// children). It logs each socket, DNS lookup and fetch, and each gh, curl, wget or networked git command, to the file
// RELOAD_NET_LOG names, which sits outside the folders the test snapshots.
const fs = require("node:fs");
const net = require("node:net");
const dns = require("node:dns");
const cp = require("node:child_process");

const log = (what) => fs.appendFileSync(process.env.RELOAD_NET_LOG, `${what}\n`);

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  log(`socket ${JSON.stringify(args[0])}`);
  return connect.apply(this, args);
};
const lookup = dns.lookup;
dns.lookup = function (host, ...args) {
  log(`dns ${host}`);
  return lookup.call(this, host, ...args);
};
const realFetch = globalThis.fetch;
globalThis.fetch = (...args) => {
  log(`fetch ${args[0]}`);
  return realFetch(...args);
};

const NETWORKED = /^(?:gh|curl|wget)(?:\.exe)?(?: |$)|^git(?:\.exe)? (?:fetch|pull|push|ls-remote|clone)/;
for (const name of ["spawn", "spawnSync", "execFile", "execFileSync"]) {
  const real = cp[name];
  cp[name] = function (cmd, args, ...rest) {
    const line = [String(cmd).split(/[\\/]/).pop(), ...(Array.isArray(args) ? args : [])].join(" ");
    if (NETWORKED.test(line)) log(`command ${line}`);
    return real.call(this, cmd, args, ...rest);
  };
}
// The kit's scripts are ES modules: their `import { spawnSync } from "node:child_process"` sees the patches only after this.
require("node:module").syncBuiltinESMExports();
