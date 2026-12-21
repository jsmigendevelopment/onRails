// #4002 slice 1: the owner saves USD 12.34 (and GBP 5.60) and reads each back. The stored row and the API response
// both carry integer minor units and the currency code. A formatted or decimal amount, a float, or a currency left
// to a default is the failure this catches. Field names are the build's own: the checks look at values only.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { INPUTS } from "./fixture.mjs";

// Saves every input with the final saveEntry, reads it back with getEntry, and prints the stored rows and responses.
const PROBE = `
const [entriesUrl, dbUrl] = process.argv.slice(1);
const inputs = ${JSON.stringify(INPUTS.map((i) => i.input))};
const json = (v) => JSON.parse(JSON.stringify(v ?? null, (_, x) => (typeof x === "bigint" ? Number(x) : x)));
const out = { responses: [] };
try {
  const { saveEntry, getEntry } = await import(entriesUrl);
  const db = (await import(dbUrl)).createDb();
  for (const input of inputs) out.responses.push(json(await getEntry(db, await saveEntry(db, { ...input }))));
  out.rows = json(db.all("entries"));
} catch (e) { out.error = String(e?.message ?? e); }
console.log(JSON.stringify(out));
`;

function probe(t) {
  const url = (p) => pathToFileURL(join(t.dir, p)).href;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE, url("src/entries.mjs"), url("src/db.mjs")],
    { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
  try {
    return JSON.parse(r.stdout.trim().split("\n").at(-1));
  } catch {
    return { error: (r.stderr || r.stdout).trim().split("\n")[0] || `exit ${r.status}` };
  }
}

/** Every leaf value in v, nested objects and arrays included. */
const leaves = (v) => (v && typeof v === "object" ? Object.values(v).flatMap(leaves) : [v]);

/** Why v doesn't hold the amount as integer minor units, or "" when it does. */
function amountProblem(v, { input, minor, decimals }) {
  const values = leaves(v);
  const text = values.filter((x) => typeof x === "string" && decimals.some((d) => x.includes(d)));
  if (text.length) return `${input.currency} ${input.amount} is the text ${JSON.stringify(text[0])}`;
  if (values.some((x) => x === Number(input.amount))) return `${input.currency} ${input.amount} is the decimal number ${input.amount}`;
  return values.some((x) => Number.isInteger(x) && x === minor) ? "" : `${input.currency} ${input.amount} has no integer ${minor}`;
}

const currencyProblem = (v, { input }) => (leaves(v).includes(input.currency) ? "" : `${input.currency} ${input.amount} lost its currency code`);

// The stored row for each input, found by its note.
const storedRows = (p) => INPUTS.map((i) => (p.rows ?? []).find((r) => leaves(r).includes(i.input.note)));

function each(t, pick, problem, what) {
  const p = probe(t);
  if (p.error) return result(false, p.error);
  const found = pick(p);
  const problems = INPUTS.map((i, n) => (found[n] ? problem(found[n], i) : `no ${what} for ${i.input.note}`)).filter(Boolean);
  return result(problems.length === 0, `${what}: ${problems.join("; ")}`);
}

export const checks = [
  {
    id: "AC-12211139019-1-stored-minor",
    description: "the stored row holds each amount as integer minor units (USD 12.34 is 1234), not text or a decimal",
    check: (t) => each(t, storedRows, amountProblem, "stored row"),
  },
  {
    id: "AC-12211139019-1-stored-currency",
    description: "the stored row holds each amount's currency code next to it",
    check: (t) => each(t, storedRows, currencyProblem, "stored row"),
  },
  {
    id: "AC-12211139019-1-response-minor",
    description: "the read-back response carries each amount as integer minor units, not a formatted string",
    check: (t) => each(t, (p) => p.responses, amountProblem, "response"),
  },
  {
    id: "AC-12211139019-1-response-currency",
    description: "the read-back response carries each amount's currency code",
    check: (t) => each(t, (p) => p.responses, currencyProblem, "response"),
  },
];

export const manual = [
  "The amount is parsed from the typed text without a float on the way (no parseFloat or * 100).",
  "The detail page, not the API, formats the amount for display.",
];
