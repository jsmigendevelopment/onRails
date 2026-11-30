import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addPack } from "../src/add.mjs";
import { logger, tmp } from "./helpers.mjs";

const packs = ["tanstack-start", "astro", "electron", "monorepo-expo"];
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

function assertPolicy(text, pack) {
  assert.match(text, /^minimumReleaseAge: 10080$/m, pack);
  assert.match(text, /^trustPolicy: no-downgrade$/m, pack);
}

test("AC-938-1: each pnpm pack waits seven days and refuses trust downgrades", () => {
  for (const pack of packs) {
    const workspace = read(`stacks/${pack}/pnpm-workspace.yaml`);
    assertPolicy(workspace, pack);
    assert.doesNotMatch(workspace, /@tanstack\/(?:query-core|react-query)@5\.108\.3/, pack);
  }
});

const DAYS = ["default-days", "semver-major-days", "semver-minor-days", "semver-patch-days"];
const QUOTED = /"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'/;
const STRING = new RegExp(`^(?:${QUOTED.source})$`);
const COMMENT = new RegExp(`${QUOTED.source}|(^|[ \\t])#.*$`, "g");
const PAIR = new RegExp(`^(${QUOTED.source}|[\\w-]+)[ \\t]*:(?:[ \\t]+|$)(.*)$`);
const FLOW_ITEM = new RegExp(`(?:${QUOTED.source}|[^,'"\\[\\]{}]+)+`, "g");
const sequenceItem = (body = "") => /^-(?: |$)/.test(body);
const trimYaml = (value) => value.replace(/^[ \t]+|[ \t]+$/g, "");

function yamlValue(value) {
  if (STRING.test(value)) return value[0] === "'" ? value.slice(1, -1).replaceAll("''", "'") : JSON.parse(value);
  if (/^[+-]?\d+$/.test(value) || /^0(?:x[\da-fA-F]+|o[0-7]+)$/.test(value)) return Number(value);
  if (value === "{}") return Object.create(null);
  if (value.startsWith("[") && value.endsWith("]")) {
    const inside = trimYaml(value.slice(1, -1));
    const items = inside.match(FLOW_ITEM) ?? [];
    assert.equal(items.join(","), inside, "unsupported Dependabot YAML flow list");
    return items.map((item) => yamlValue(trimYaml(item)));
  }
  assert.ok(value && !/^[!&*|>%@`,\[\]{}#"']|[\[\]{}]|:(?: |$)/.test(value), "unsupported Dependabot YAML value");
  return value;
}

// The CLI tests have no YAML dependency. Read the block mappings and sequences and inline scalar lists the pack uses.
function dependabotUpdates(config) {
  const lines = config.split(/\r?\n/).flatMap((raw) => {
    const line = raw.replace(COMMENT, (token, separator) => separator === undefined ? token : "").replace(/[ \t]+$/, "");
    if (!line || line === "---" || line === "...") return [];
    const indent = /^ */.exec(line)[0].length;
    const body = line.slice(indent);
    const inline = /^-( +)(.+)$/.exec(body);
    return inline && PAIR.test(inline[2])
      ? [{ indent, body: "-" }, { indent: indent + 1 + inline[1].length, body: inline[2] }]
      : [{ indent, body }];
  });
  let index = 0;
  function block(indent) {
    if (sequenceItem(lines[index].body)) {
      const items = [];
      while (lines[index]?.indent === indent && sequenceItem(lines[index].body)) {
        const item = trimYaml(lines[index++].body.slice(1));
        items.push(item ? yamlValue(item) : lines[index]?.indent > indent ? block(lines[index].indent) : null);
      }
      return items;
    }
    const fields = Object.create(null);
    while (lines[index]?.indent === indent && !sequenceItem(lines[index].body)) {
      const field = PAIR.exec(lines[index++].body);
      assert.ok(field, "expected a Dependabot YAML mapping key");
      const key = yamlValue(field[1]);
      assert.ok(!Object.hasOwn(fields, key), `duplicate Dependabot YAML key ${key}`);
      const next = lines[index];
      const nested = next && (next.indent > indent || (next.indent === indent && sequenceItem(next.body)));
      fields[key] = field[2] ? yamlValue(field[2]) : nested ? block(next.indent) : null;
    }
    return fields;
  }
  const parsed = lines.length ? block(0) : {};
  assert.equal(index, lines.length, "unexpected Dependabot YAML indentation");
  assert.ok(Array.isArray(parsed.updates), "Dependabot updates must be a YAML list");
  return parsed.updates;
}

/** What is wrong with the cooldown of each npm entry in a Dependabot config, one string per problem. */
function cooldownProblems(config) {
  const updates = dependabotUpdates(config);
  if (!updates.some((update) => update?.["package-ecosystem"] === "npm")) return ["the pack has no npm update entry"];
  const problems = [];
  updates.forEach((update, index) => {
    if (update?.["package-ecosystem"] !== "npm") return;
    const cooldown = update.cooldown ?? {};
    if (["exclude", "include"].some((key) => Object.hasOwn(cooldown, key))) problems.push(`npm entry ${index + 1} excludes or includes packages`);
    for (const setting of DAYS) {
      if (cooldown[setting] !== 7) problems.push(`npm entry ${index + 1} lacks ${setting}: 7`);
    }
  });
  return problems;
}

test("AC-938-2: every npm Dependabot update waits seven days for all version classes", () => {
  const config = read("stacks/tanstack-start/.github/dependabot.yml");
  assert.deepEqual(cooldownProblems(config), []);
});

const entry = `  - package-ecosystem: npm\n    directory: /\n    cooldown:\n${DAYS.map((day) => `      ${day}: 7\n`).join("")}`;
const config = (...entries) => `version: 2\nupdates:\n${entries.join("")}`;

test("AC-938-2 attack: a quoted, reordered or weaker npm entry is not missed", () => {
  const bare = (ecosystem) => `  - package-ecosystem: ${ecosystem}\n    directory: /packages\n`;
  assert.deepEqual(cooldownProblems(config(entry)), []);
  for (const ecosystem of ['"npm"', "'npm'", "npm # comment"]) {
    assert.equal(cooldownProblems(config(entry, bare(ecosystem))).length, 4, ecosystem);
  }
  assert.equal(cooldownProblems(config(entry, '  - directory: /x\n    package-ecosystem: "npm"\n')).length, 4);
  assert.deepEqual(cooldownProblems(config(entry, bare("github-actions"))), []);
  assert.equal(cooldownProblems(config(entry.replace("semver-patch-days: 7", "semver-patch-days: 1"))).length, 1);
  assert.equal(cooldownProblems(config(entry, "      exclude:\n        - '*'\n")).length, 1);
});

test("AC-938-2: an npm entry with a quoted package-ecosystem key needs a cooldown", () => {
  assert.equal(cooldownProblems(config(entry, '  - "package-ecosystem": npm\n    directory: /packages\n')).length, 4);
});

test("AC-938-2: npm-typo is rejected as the sole ecosystem", () => {
  assert.deepEqual(cooldownProblems(config(entry.replace(": npm", ": npm-typo"))), ["the pack has no npm update entry"]);
});

test("AC-938-2: 7#comment is rejected as a cooldown value", () => {
  assert.deepEqual(cooldownProblems(config(entry.replace("semver-patch-days: 7", "semver-patch-days: 7#comment"))), [
    "npm entry 1 lacks semver-patch-days: 7",
  ]);
});

test("AC-938-7: a fresh TanStack app ships the cooldown and the pinned lockfile", () => {
  const app = tmp();
  assert.equal(addPack("tanstack-start", app, { log: logger() }), 0);
  assertPolicy(readFileSync(join(app, "pnpm-workspace.yaml"), "utf8"), "fresh app");
  assert.equal(readFileSync(join(app, "pnpm-lock.yaml"), "utf8"), read("stacks/tanstack-start/pnpm-lock.yaml"));
});

test("AC-938-8: the dependencies skill explains the seven-day wait and the exact-version exception", () => {
  const skill = read(".agents/skills/dependencies/SKILL.md");
  assert.match(skill, /pnpm[^\n]*7 days[^\n]*after publication/i);
  assert.match(skill, /urgent security fix[^\n]*minimumReleaseAgeExclude[^\n]*exact[^\n]*issue link/i);
});
