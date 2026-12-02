// How trust.mjs reads its input and starts git and gh: bounded, strict UTF-8, tools only through commandFor.
import { execFileSync } from "node:child_process";
import { closeSync, constants, openSync, readSync } from "node:fs";
import { commandFor } from "./command-for.mjs";
import { outsideOrUnread, repoLayout } from "./preflight-layout.mjs";

export const MAX_INPUT_BYTES = 64 * 1024 * 1024;
export const utf8Decoder = () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
// Also block transport on Git versions that do not honor GIT_NO_LAZY_FETCH.
export const LOCAL_GIT_ENV = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "" };

export function readInput(file) {
  const fd = file === "-" ? 0 : openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const decoder = utf8Decoder();
    const chunk = Buffer.alloc(64 * 1024);
    const text = [];
    let size = 0;
    while (size <= MAX_INPUT_BYTES) {
      const count = readSync(fd, chunk, 0, Math.min(chunk.length, MAX_INPUT_BYTES + 1 - size), null);
      if (count === 0) return text.join("") + decoder.decode();
      size += count;
      if (size <= MAX_INPUT_BYTES) text.push(decoder.decode(chunk.subarray(0, count), { stream: true }));
    }
    throw new Error("input too large");
  } finally {
    if (file !== "-") closeSync(fd);
  }
}

export function sh(cmd, args, { cwd, input, countBytes, env } = {}) {
  // A secondary check may run in the main checkout. Resolve tools against the invoking checkout too.
  const layout = repoLayout(process.cwd());
  const allowDir = (dir) => layout !== null && outsideOrUnread(dir, layout) === true;
  const how = commandFor(cmd, args, { cwd, env, includeHomeCheckout: true, allowDir });
  if (how.why) throw new Error(how.why);
  const raw = execFileSync(how.file, how.args, {
    cwd, input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
    env: how.env, windowsVerbatimArguments: how.verbatim, maxBuffer: MAX_INPUT_BYTES,
  });
  countBytes?.(Buffer.byteLength(raw));
  return typeof raw === "string" ? raw : utf8Decoder().decode(raw);
}

// Git's path output uses an LF terminator. Spaces and other path characters before it are significant.
export const git = (cwd, ...args) => sh("git", args, { cwd, env: { ...process.env, ...LOCAL_GIT_ENV } }).replace(/\n$/, "");
