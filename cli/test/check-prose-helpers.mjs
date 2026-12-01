// Shared by the check-prose tests (#1112): temp projects with a term list and a voice, and a runner for the script.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

export const REPO = fileURLToPath(new URL("../..", import.meta.url));
export const SCRIPT = join(REPO, ".agents/skills/writing-for-people/scripts/check-prose.mjs");
const FIXTURES = fileURLToPath(new URL("./fixtures/prose/", import.meta.url));
export const fixture = (name) => readFileSync(join(FIXTURES, name), "utf8");

/**
 * A temp project with docs/ and a temp home. `terms`: the docs/terms.toml text (the fixture's by default, none when
 * null). `checks`: a [checks] table for a voice "test" the project picks; none leaves the project on neutral.
 * `files`: { name: text } written into the project.
 */
export function project({ terms = fixture("terms.toml"), checks = null, files = {} } = {}) {
  const dir = tmp("onrails-prose-");
  const home = tmp("onrails-home-");
  mkdirSync(join(dir, "docs"));
  if (terms !== null) put(dir, "docs/terms.toml", terms);
  if (checks !== null) {
    put(home, ".onrails/voices/test.toml", `[voice]\nid = "test"\n\n${checks}`);
    put(dir, "docs/profile.toml", '[writing]\ndefault_voice = "test"\n');
  }
  for (const [name, text] of Object.entries(files)) put(dir, name, text);
  return { dir, home };
}

/** Runs the script in the project with its home; with --json the findings are parsed. */
export function run(p, args, { json = true } = {}) {
  const r = spawnSync(process.execPath, [SCRIPT, ...(json ? ["--json"] : []), ...args], { cwd: p.dir, encoding: "utf8", env: safeEnv({ HOME: p.home, USERPROFILE: p.home }) });
  return { code: r.status, out: r.stdout, err: r.stderr, findings: json && r.status !== 2 ? JSON.parse(r.stdout) : null };
}

export const only = (findings, rule) => findings.filter((f) => f.rule === rule);
export const lines = (findings) => findings.map((f) => [f.line, f.found]);
