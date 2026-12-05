// config get <section.key> [dir] and config show --resolved [dir]: what a setting resolves to and the layer it came from
// (#708, #1457; steps of #124). The layers and the line reader are in config-resolve.mjs: the project's docs/profile.toml,
// then your ~/.onrails/profile.toml, then the kit's profile template, one key at a time.
import { MAX_VALUE_LENGTH, looksSecret, valueLooksSecret } from "./config-secrets.mjs";
import { resolveSettings } from "./config-resolve.mjs";

// The names and values that look like a credential, and so print nothing, are in config-secrets.mjs.
const NAME = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/** Prints `value (layer)` and returns 0; returns 1 with one line on `error` when the key has no value; 2 when the name is wrong. */
export function configGet(name, dir = ".", { home, kitDir, log = console.log, error = console.error } = {}) {
  if (!NAME.test(name ?? "")) return error(`Name the setting as section.key, e.g. defaults.risk_dial (got "${name ?? ""}"). Run: npx onrails --help`), 2;
  if (looksSecret(name)) return error(`${name} looks like a token, key or secret, so config get prints nothing for it. Read the profile file yourself.`), 1;
  const found = resolveSettings(dir, { home, kitDir, only: name }).get(name);
  if (found) {
    const { value, layer } = found;
    if (typeof value === "string" && value.length > MAX_VALUE_LENGTH) return error(`${name} holds a value over ${MAX_VALUE_LENGTH.toLocaleString("en-US")} characters, which can hide a secret and is slow to check, so config get prints nothing for it. Read the ${layer} profile file yourself.`), 1;
    if (typeof value === "string" && valueLooksSecret(value)) return error(`${name} holds a value that looks like a token, key or secret, so config get prints nothing for it. Read the ${layer} profile file yourself.`), 1;
    if (value === null) return error(`${name} is set in the ${layer} profile in a form config get doesn't read (it reads "text", true, false and whole numbers).`), 1;
    return log(`${value} (${layer})`), 0;
  }
  return error(`${name} isn't set in the project profile, your profile or the kit's profile template.`), 1;
}

// The value config show prints for a setting: never one that looks like a credential, by its name or its value.
function shown(name, value) {
  if (value === null) return "(a form config doesn't read)";
  return looksSecret(name) || valueLooksSecret(value) ? "(hidden: looks like a token, key or secret)" : value;
}

const sectionOf = (name) => name.slice(0, name.lastIndexOf("."));
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const bySection = (a, b) => order(sectionOf(a), sectionOf(b)) || order(a, b);

/** Prints every resolved setting as `section.key = value  # layer`, sorted by section, and returns 0. */
export function configShow(dir = ".", { home, kitDir, log = console.log } = {}) {
  const settings = resolveSettings(dir, { home, kitDir });
  const lines = [...settings.keys()].sort(bySection).map((name) => `${name} = ${shown(name, settings.get(name).value)}  # ${settings.get(name).layer}`);
  log(lines.join("\n"));
  return 0;
}
