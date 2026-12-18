#!/usr/bin/env node
// The ID of one owner ask or handoff (#1423), and the rule for which receipt answers which handoff record. Mint it
// before the first post: the same ID goes in the GitHub comment, any direct message and the board event.
//   node request-id.mjs ask|handoff      a fresh ID at revision 1: <kind>-<time>-<random>@r1
//   node request-id.mjs bump <id>@r<n>   the next revision, for an edit that changes the question
import { randomInt } from "node:crypto";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const KINDS = ["ask", "handoff"];
const REF = /^((ask|handoff)-[0-9a-v]{9}-[0-9a-v]{5})@r([1-9]\d{0,5})$/;
const base32 = (n, width) => n.toString(32).padStart(width, "0");

/** A fresh ID for an ask or a handoff, at revision 1. */
export const mint = (kind) => `${kind}-${base32(Date.now(), 9)}-${base32(randomInt(32 ** 5), 5)}@r1`;

/** `<id>@r<n>` as { ref, id, kind, rev }, or undefined when the text is anything else. */
export function read(text) {
  const m = REF.exec(String(text ?? ""));
  return m ? { ref: m[0], id: m[1], kind: m[2], rev: Number(m[3]) } : undefined;
}

/** The next revision of an ID, or undefined when it isn't one. */
export function bump(ref) {
  const at = read(ref);
  return at && `${at.id}@r${at.rev + 1}`;
}

/** The value when it is an ask's ID. */
export const askRef = (value) => (read(value)?.kind === "ask" ? value : undefined);

/** A session or lane name as it is compared: no backticks, outer space or case. */
const name = (text) => String(text ?? "").replaceAll("`", "").trim().toLowerCase();

/** A headline's parts: its ID when it has one, the recipient after `→` (a handoff) and who replies (a receipt). */
export function parse(body) {
  const parts = String(body ?? "").trimStart().split("\n")[0].trim().split(" · ");
  const at = read(parts[1]);
  const to = parts.find((p) => p.includes("→"))?.split("→").at(-1).trim();
  return { ...at, to, from: parts[at ? 2 : 1]?.trim() };
}

/**
 * Why a receipt doesn't answer a handoff record, or null when it does. The login says nothing: sessions share one, so
 * the receipt names its session. record: { id, rev, to, at, due }. receipt: parse()'s result plus its time, `at`.
 */
export function match(record, receipt) {
  if (!receipt.id) return "no ID";
  if (receipt.rev < record.rev) return "superseded revision";
  if (receipt.rev > record.rev) return "unknown revision";
  if (!record.to || name(receipt.from) !== name(record.to)) return "wrong actor";
  if (receipt.at <= record.at) return "earlier than the record";
  return receipt.at > record.due ? "late" : null;
}

/** @param {string[]} args */
function main([command, ref]) {
  const out = KINDS.includes(command) ? mint(command) : command === "bump" ? bump(ref) : undefined;
  if (!out) {
    console.log("Usage: request-id.mjs ask|handoff | bump <id>@r<n>");
    return 2;
  }
  console.log(out);
  return 0;
}

/** True when node started this file, also through a symlink: import.meta.url is the real path (#506). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
