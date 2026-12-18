// #1491: a job that reads a secret names an environment, and the evals key is reachable only from a run by hand on main.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", ".github", "workflows");
const READS_SECRET = /\bsecrets\s*[.[]|\(\s*secrets\s*\)|^\s*secrets:\s*inherit\b/im;

/** The lines under each key at `indent` spaces. No YAML package here, so any other shape at that depth throws. */
function blocks(lines, indent) {
  const found = new Map();
  let body;
  for (const line of lines) {
    const depth = line.search(/\S/);
    if (depth < 0 || line[depth] === "#") body?.push(line);
    else if (depth > indent && body) body.push(line);
    else {
      const key = depth === indent && /^([A-Za-z_][\w-]*):(\s.*)?$/.exec(line.slice(indent));
      assert.ok(key && !found.has(key[1]), `unreadable line: ${line}`);
      found.set(key[1], (body = [line]));
    }
  }
  return found;
}

function read(text) {
  // A YAML comment reads nothing. Deeper ones stay: Actions expands expressions inside a run script's comments.
  const lines = text.split(/\r?\n/).filter((line) => !/^ {0,4}#/.test(line));
  // YAML can assemble a secret reference from character escapes or a continued line before Actions sees it.
  assert.doesNotMatch(lines.join("\n"), /\\(?:x[\da-fA-F]{2}|u[\da-fA-F]{4}|U[\da-fA-F]{8}|\n)/, "unsupported YAML escape");
  assert.ok(!lines.some((line) => /^\s*(- )?([\w-]+:\s+|<<:\s*)?[&*][\w-]+\s*$/.test(line)), "anchors and aliases are not read");
  const top = blocks(lines, 0);
  assert.equal(top.get("jobs")?.[0].trim(), "jobs:", "jobs must be a block");
  return { top, jobs: blocks(top.get("jobs").slice(1), 2) };
}

/** The jobs that read a secret, their own or one set for the whole workflow. */
function secretJobs(text) {
  const { top, jobs } = read(text);
  const shared = [...top].some(([key, body]) => key !== "jobs" && READS_SECRET.test(body.join("\n")));
  return [...jobs].filter(([, body]) => shared || READS_SECRET.test(body.join("\n")));
}

const jobFields = (body) => blocks(body.slice(1), 4);

function namesEnvironment(body) {
  const field = jobFields(body).get("environment");
  if (!field) return false;
  const name = /^ {4}environment:(?:[ \t]*\n {6}name:)?[ \t]+([^\s#].*)$/m.exec(field.join("\n"))?.[1];
  if (!name) return false;

  // Read only simple YAML string scalars. Other YAML types cannot name an environment.
  const scalar = /^(?:"([^"\\]*)"|'((?:[^']|'')*)'|([A-Za-z_][\w .-]*))(?:[ \t]+#.*)?[ \t]*$/.exec(name);
  if (!scalar) return false;
  const [, doubleQuoted, singleQuoted, plain] = scalar;
  if (plain !== undefined) return !/^(?:null|true|false)$/i.test(plain.trim());
  return Boolean((doubleQuoted ?? singleQuoted).trim());
}

const unguarded = (text) => secretJobs(text).filter(([, body]) => !namesEnvironment(body)).map(([name]) => name);

function checkEvals(text) {
  const on = read(text).top.get("on");
  assert.equal(on?.[0].trim(), "on:");
  assert.deepEqual([...blocks(on.slice(1), 2).keys()], ["workflow_dispatch"]);
  const keyed = secretJobs(text);
  assert.deepEqual(keyed.map(([name]) => name), ["evals"]);
  // The whole condition: an `||` beside the ref check would let another branch through.
  const condition = jobFields(keyed[0][1]).get("if");
  assert.deepEqual(condition?.filter((line) => line.trim()), ["    if: github.ref == 'refs/heads/main'"]);
}

test("AC-1491-1: WHEN evals.yml is read THEN its only trigger is workflow_dispatch and the keyed job's if requires refs/heads/main", () => {
  checkEvals(readFileSync(join(DIR, "evals.yml"), "utf8"));
});

test("AC-1491-1: WHEN a continuation makes the main check unconditional THEN the check fails", () => {
  const text = readFileSync(join(DIR, "evals.yml"), "utf8");
  const continued = text.replace(/^    if:.*$/m, "$&\n      || true");
  assert.throws(() => checkEvals(continued), assert.AssertionError);
});

test("AC-1491-2: WHEN a workflow job reads secrets THEN it names an environment", () => {
  const files = readdirSync(DIR, { recursive: true }).filter((file) => /\.ya?ml$/.test(file));
  assert.ok(files.includes("evals.yml"));
  for (const file of files) assert.deepEqual(unguarded(readFileSync(join(DIR, file), "utf8")), [], file);
});

const job = (...lines) => `on: push\njobs:\n  a:\n${lines.map((line) => `    ${line}\n`).join("")}`;
const READ = "env:\n      KEY: ${{ secrets.KEY }}";

test("AC-1491-2: WHEN YAML escapes hide a secret read THEN the reader rejects the workflow", () => {
  for (const dot of ["\\u002e", "\\x2e", "\\U0000002E", "\\\n        ."]) {
    const text = job("runs-on: x", `env:\n      FLAG: "\${{ secrets${dot}DUMMY != '' }}"`);
    assert.throws(() => unguarded(text), /unsupported YAML escape/, text);
  }
});

test("AC-1491-2: WHEN a job reads a secret with no environment THEN the check reports it", () => {
  for (const text of [
    job("runs-on: x", READ),
    job("env:\n      KEY: ${{ secrets['KEY'] }}"),
    job("env:\n      ALL: ${{ toJSON(secrets) }}"),
    job("uses: ./.github/workflows/b.yml", "secrets: inherit"),
    job("steps:\n      - environment: prod", READ),
    job("environment: # none", READ),
    `env:\n  KEY: \${{ secrets.KEY }}\n${job("runs-on: x")}`,
  ]) assert.deepEqual(unguarded(text), ["a"], text);
  assert.deepEqual(unguarded(`${job("environment: prod", READ)}  b:\n    ${READ}\n`), ["b"], "one job's environment covers no other");
});

test("AC-1491-2: WHEN a secret-reading job quotes an empty environment name THEN the check reports it", () => {
  for (const text of [
    job('environment: ""', READ),
    job("environment: '' # empty", READ),
    job('environment:\n      name: "" # empty', READ),
    job("environment:\n      name: ''", READ),
    job('environment: "  "', READ),
  ]) assert.deepEqual(unguarded(text), ["a"], text);
});

test("AC-1491-2: WHEN an environment name resolves to YAML null THEN the check reports it", () => {
  for (const field of ["environment:", "environment:\n      name:"]) {
    for (const value of ["~", "null", "Null", "NULL # unset"]) {
      const text = job(`${field} ${value}`, READ);
      assert.deepEqual(unguarded(text), ["a"], text);
    }
    const text = job(`${field} "null"`, READ);
    assert.deepEqual(unguarded(text), [], text);
  }
});

test("AC-1491-2: WHEN a three-space job nests environment under env THEN the reader rejects the indentation", () => {
  const text = `on: push
jobs:
  a:
   runs-on: x
   env:
    environment: prod
    KEY: \${{ secrets['KEY'] }}
`;
  assert.throws(() => unguarded(text), /unreadable line: +runs-on: x/);
});

test("AC-1491-2: WHEN a job is guarded or reads no secret THEN it passes, and a shape the reader can't read throws", () => {
  for (const text of [
    job("environment: prod", READ),
    job('environment: "prod" # deployment', READ),
    job("environment:\n      name: prod", READ),
    job("environment:\n      name: 'prod'", READ),
    job("runs-on: x"),
  ]) assert.deepEqual(unguarded(text), [], text);
  for (const text of ["jobs: { a: { env: { K: x } } }\n", "jobs:\n    a:\n      runs-on: x\n", job("env: *shared")])
    assert.throws(() => unguarded(text), assert.AssertionError, text);
});
