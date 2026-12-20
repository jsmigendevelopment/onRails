#!/usr/bin/env node
// Owner-question filter (#3215): before a question reaches the owner, a script decides whether it has to. Only the
// owner kinds in ../references/who-decides.md (credentials, money, publication, go-live, delete, data-restore and the
// owner's own product calls) reach the owner. A question the owner already settled in a person decision on main is
// answered from that record, and everything else stays with the team. No model: rules only, failing toward the owner.
//   node owner-filter.mjs --replay < questions.json
// prints one routed row per question and the totals. Sends nothing, grants nothing.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { covers } from "../../ask/scripts/ask-decision.mjs";
import { readTable, route } from "./who-decides.mjs";

// Kinds a recorded decision never answers: each new instance needs the owner's own go-ahead (AGENTS.md always-stop).
const ALWAYS_ASK = new Set(["credentials", "money", "publication", "go-live", "delete", "data-restore"]);
const near = (a, b, gap = 40) => new RegExp(`\\b(?:${a})\\w*\\b[^.?!]{0,${gap}}\\b(?:${b})\\b`, "i");
// Text that names an owner kind. An agent's own `kind` label can raise a question to the owner, never lower it.
const SIGNS = {
  "scope-promise": [/\b(?:promise|guarantee)\w*\b[^.?!]{0,40}\b(?:users?|customers?)\b/i],
  "customer-date": [near("customer|client|partner", "date|deadline", 60), near("date|deadline", "customers?|clients?|partners?", 60)],
  "go-live": [near("deploy|ship|push|release|launch", "prod|production"), /\bgo(?:es|ing)? live\b/i, /\bmake (?:it|the app|\w+) public\b/i],
  "data-restore": [near("restor|migrat|rewrit|backfill", "data|database|records")],
  "residual-risk": [/\baccept\w*\b[^.?!]{0,30}\brisks?\b/i, /\b(?:won'?t|will not) fix\b/i],
  publication: [/\bpublish\w*\b/i, /\bannounce\w*\b/i, /\b(?:cut|tag) (?:a |the )?release\b/i],
  money: [/\b(?:pay|paid|payment|billing|invoice|purchase|buy|spend|subscri(?:be|ption)|credit card)\b/i, /[$€£]\s?\d/,
    /\bupgrade (?:the |our |to a )?(?:plan|tier)\b/i],
  credentials: [/\b(?:api|access|auth|bearer|personal access|deploy)[- ]?(?:keys?|tokens?)\b/i, /\bpasswords?\b/i, /\bsecrets?\b/i,
    /\bcredentials?\b/i, /\b2fa\b|\bone-time code\b|\bssh keys?\b/i, /\b(?:sign|log)[- ]?in\b/i, /(?:^|\s)\.env\b/i],
  delete: [near("delete|drop|wipe|purge|destroy|truncate|erase", "data|database|tables?|rows?|records?|users?|accounts?|buckets?|backups?|repo|repository")],
};

const text = (item) => [item.question, item.why, item.scope?.operation, item.scope?.destination]
  .filter((s) => typeof s === "string").join("\n");

/** The owner kinds the question's own words name, in table order. */
export function signs(item, kinds = readTable()) {
  const words = text(item);
  return [...kinds.keys()].filter((kind) => SIGNS[kind]?.some((re) => re.test(words)));
}

/** The kind that decides the route. Two fit? The lower row of the table, as the PM does (who-decides.md step 1). */
function kindOf(item, kinds) {
  const named = signs(item, kinds);
  if (typeof item.kind === "string" && kinds.has(item.kind)) named.push(item.kind);
  const order = [...kinds.keys()];
  return named.sort((a, b) => order.indexOf(a) - order.indexOf(b)).at(-1) ?? "pipeline";
}

/** The person decision on main whose Decision field is exactly this question's scope and action, if one exists. */
function recorded(item, cwd) {
  if (typeof item.decision === "string") return covers(item, cwd) ? item.decision : null;
  if (!item.scope || typeof item.action !== "string") return null;
  const needle = JSON.stringify({ scope: item.scope, action: item.action });
  let hits;
  try {
    hits = execFileSync("git", ["--no-replace-objects", "grep", "-lF", "-e", needle, "refs/remotes/origin/main", "--", "docs/decisions/"],
      { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 });
  } catch {
    return null; // No match (status 1), or no main to read: neither proves the owner settled it, so it is asked.
  }
  for (const line of hits.split("\n")) {
    const id = /:docs\/decisions\/([1-9]\d*-[1-9]\d*)\.md$/.exec(line)?.[1];
    if (id && covers({ ...item, decision: id }, cwd)) return id;
  }
  return null;
}

/** Route one question: { item, kind, to: "owner" | "answered" | "team", coveredBy?, next }. */
export function filter(item, { cwd = process.cwd(), kinds = readTable() } = {}) {
  const kind = kindOf(item, kinds);
  const { who, next } = route(kind, {}, kinds);
  const base = { item: item.id, kind };
  if (!ALWAYS_ASK.has(kind)) {
    const id = recorded(item, cwd);
    if (id) return { ...base, to: "answered", coveredBy: id, next: `Answered by decision ${id}: apply it and cite it.` };
  }
  return who === "owner" ? { ...base, to: "owner", next } : { ...base, to: "team", next };
}

/** Route a replay of questions and count where they went. */
export function replay(items, options = {}) {
  if (!Array.isArray(items)) throw new Error("Expected an array of questions");
  const seen = new Set();
  const rows = items.map((item) => {
    if (typeof item?.id !== "string" || !item.id.trim() || seen.has(item.id)) throw new Error("Expected a unique id");
    if (typeof item.question !== "string" || !item.question.trim()) throw new Error("Expected a question");
    seen.add(item.id);
    return filter(item, options);
  });
  const totals = { owner: 0, answered: 0, team: 0 };
  for (const row of rows) totals[row.to] += 1;
  return { rows, totals };
}

function isMainModule() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // A REPL or a loader can supply a non-file entry point.
  }
}

if (isMainModule()) {
  try {
    if (process.argv.length !== 3 || process.argv[2] !== "--replay") throw new Error("usage");
    process.stdout.write(JSON.stringify(replay(JSON.parse(readFileSync(0, "utf8")))) + "\n");
  } catch {
    // Never echo the questions: they can quote private configuration.
    process.stderr.write("Usage: owner-filter.mjs --replay < questions.json (array of {id, question, kind?, scope?, action?, decision?})\n");
    process.exitCode = 2;
  }
}
