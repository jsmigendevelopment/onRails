// How trust.mjs reads its input and starts git and gh: bounded, strict UTF-8, tools only through commandFor.
import { execFileSync } from "node:child_process";
import { closeSync, constants, openSync, readSync } from "node:fs";
import { commandFor } from "./command-for.mjs";
import { outsideOrUnread, repoLayout } from "./preflight-layout.mjs";

export const MAX_INPUT_BYTES = 64 * 1024 * 1024;
export const utf8Decoder = () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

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

export function sh(cmd, args, { cwd, input, countBytes, timeout, headerBytes = 0, asBytes = false, env } = {}) {
  // A secondary check may run in the main checkout. Resolve tools against the invoking checkout too.
  const layout = repoLayout(process.cwd());
  const allowDir = (dir) => layout !== null && outsideOrUnread(dir, layout) === true;
  const how = commandFor(cmd, args, { cwd, env, includeHomeCheckout: true, allowDir });
  if (how.why) throw new Error(how.why);
  const raw = execFileSync(how.file, how.args, {
    cwd, input, timeout, killSignal: "SIGKILL", stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
    env: how.env, windowsVerbatimArguments: how.verbatim, maxBuffer: MAX_INPUT_BYTES + headerBytes,
  });
  countBytes?.(Buffer.byteLength(raw));
  return asBytes || typeof raw === "string" ? raw : utf8Decoder().decode(raw);
}

/** Separate gh --include's final body before decoding it. Header values need not be UTF-8. */
export function graphResponse(raw) {
  let start = 0;
  while (raw.subarray(start, start + 5).toString("latin1") === "HTTP/") {
    const newline = raw.indexOf(0x0a, start);
    if (newline < 0) break;
    const separator = raw[newline - 1] === 0x0d ? "\r\n\r\n" : "\n\n";
    const end = raw.indexOf(separator, newline - (separator.length === 4 ? 1 : 0));
    if (end < 0) break;
    const line = raw.toString("latin1", start, newline);
    const status = Number(/^HTTP\/\d(?:\.\d)? ([1-5]\d\d)(?: [^\r]*)?\r?$/.exec(line)?.[1]);
    start = end + separator.length;
    if (!(status >= 100 && status < 200)) return { status, headerBytes: start, body: raw.subarray(start) };
  }
  return { headerBytes: 0, body: raw };
}

// Git's path output uses an LF terminator. Spaces and other path characters before it are significant.
export const git = (cwd, ...args) => sh("git", args, { cwd }).replace(/\n$/, "");
