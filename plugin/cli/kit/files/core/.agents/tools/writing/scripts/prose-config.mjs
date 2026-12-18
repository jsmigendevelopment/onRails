// What check-prose.mjs checks against (#1112): the levels and limits from the resolved voice's [checks] table, and the
// project's term list in docs/terms.toml. A bad value throws ConfigError, which the script turns into exit 2.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseToml, TomlError } from "../../../skills/research/scripts/prose-toml.mjs";

/** A setting the script refuses: a usage error (exit 2). */
export class ConfigError extends Error {}

const RESOLVER = fileURLToPath(new URL("./resolve-voice.mjs", import.meta.url));
export const LEVELS = ["block", "warn", "off"];
/** Each rule's level when the voice sets none: the neutral voice's defaults. */
export const DEFAULT_LEVELS = {
  "no-invisible": "block",
  term: "block",
  "long-sentence": "warn",
  "reading-grade": "warn",
  "no-dash": "off",
  "no-banned-phrase": "off",
};
const DEFAULTS = { gradeMax: 8, sentenceWords: 25, banned: [] };

// A TOML file as an object; a missing file is null. A parse error names the file.
function readToml(path, label = path) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new ConfigError(`${label}: could not read it (${error.code ?? error.message})`);
  }
  try {
    return parseToml(text);
  } catch (error) {
    if (error instanceof TomlError) throw new ConfigError(`${label}: ${error.message}`);
    throw error;
  }
}

/** The voice resolve-voice.mjs picks for projectDir: { voice, path, source, warnings }, read from its --json output.
 * env is the resolver's environment (its HOME finds the voices); this process's by default. */
export function resolveVoiceJson(projectDir, env = process.env) {
  const r = spawnSync(process.execPath, [RESOLVER, "--json", "--project", projectDir], { encoding: "utf8", env });
  if (r.status !== 0) throw new ConfigError(`resolve-voice.mjs failed: ${(r.stderr || "").trim() || `exit ${r.status}`}`);
  return JSON.parse(r.stdout);
}

const isNumber = (v) => typeof v === "number" && Number.isFinite(v);

/** The levels and limits in a voice's [checks] table, with the defaults for what it leaves out. */
export function checksFrom(checks = {}, label = "the voice") {
  if (typeof checks !== "object" || Array.isArray(checks)) throw new ConfigError(`${label}: [checks] is not a table`);
  const levels = { ...DEFAULT_LEVELS };
  for (const [rule, level] of Object.entries(checks.levels ?? {})) {
    if (!(rule in DEFAULT_LEVELS)) throw new ConfigError(`${label}: [checks.levels] names an unknown rule "${rule}" (known: ${Object.keys(DEFAULT_LEVELS).join(", ")})`);
    if (!LEVELS.includes(level)) throw new ConfigError(`${label}: [checks.levels] ${rule} = "${level}" is not one of ${LEVELS.join(", ")}`);
    levels[rule] = level;
  }
  const gradeMax = checks.grade_max ?? DEFAULTS.gradeMax;
  const sentenceWords = checks.sentence_words ?? DEFAULTS.sentenceWords;
  const banned = checks.banned_phrases ?? DEFAULTS.banned;
  if (!isNumber(gradeMax)) throw new ConfigError(`${label}: [checks] grade_max is not a number`);
  if (!Number.isInteger(sentenceWords) || sentenceWords < 1) throw new ConfigError(`${label}: [checks] sentence_words is not a whole number above 0`);
  if (!Array.isArray(banned) || !banned.every((p) => typeof p === "string" && p.trim())) throw new ConfigError(`${label}: [checks] banned_phrases is not a list of phrases`);
  return { levels, gradeMax, sentenceWords, banned };
}

/** The resolved voice's checks for projectDir, and the voice's name and warnings. */
export function loadChecks(projectDir, env = process.env) {
  const voice = resolveVoiceJson(projectDir, env);
  const toml = readToml(voice.path);
  if (toml === null) throw new ConfigError(`${voice.path}: the voice file is missing`);
  return { voice: voice.voice, warnings: voice.warnings ?? [], ...checksFrom(toml.checks, voice.path) };
}

/** The term list in a project's docs/terms.toml: [{ use, avoid, why }], or null when the file is missing. */
export function loadTerms(path, label = path) {
  const toml = readToml(path, label);
  if (toml === null) return null;
  const extra = Object.keys(toml).filter((k) => k !== "term");
  if (extra.length) throw new ConfigError(`${label}: only [[term]] entries belong here, not "${extra[0]}"`);
  const terms = toml.term ?? [];
  if (!Array.isArray(terms)) throw new ConfigError(`${label}: term is not a list of [[term]] entries`);
  return terms.map((t, i) => {
    const where = `${label}: term ${i + 1}`;
    if (typeof t.use !== "string" || !t.use.trim()) throw new ConfigError(`${where} has no use = "..."`);
    if (!Array.isArray(t.avoid) || !t.avoid.length || !t.avoid.every((a) => typeof a === "string" && a.trim())) {
      throw new ConfigError(`${where} has no avoid = ["..."] list`);
    }
    const unknown = Object.keys(t).find((k) => !["use", "avoid", "why"].includes(k));
    if (unknown) throw new ConfigError(`${where} has an unknown key "${unknown}"`);
    return { use: t.use, avoid: t.avoid, why: t.why ?? "" };
  });
}
