// Shared by the render.mjs tests (#1116): a temp project with fixture specs and a registry, a way to run the script
// there, and readers for the SVGs it writes.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

export const REPO = fileURLToPath(new URL("../..", import.meta.url));
export const SCRIPT = join(REPO, ".agents/skills/figures/scripts/render.mjs");
export const NEUTRAL = join(REPO, ".agents/skills/figures/tokens/neutral.json");
export const FIXTURES = fileURLToPath(new URL("./fixtures/figures/", import.meta.url));
export const FOUR = { "review-loop": "flow", "check-commands": "table", "app-layers": "stack", "build-times": "bar" };
export const spec = (name) => JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));

/** A temp project with the named fixture specs in specs/ and a registry; returns its folder. */
export function project(registry, specs = Object.values(FOUR), extra = {}) {
  const dir = tmp("onrails-figures-");
  mkdirSync(join(dir, "specs"));
  for (const name of specs) copyFileSync(join(FIXTURES, `${name}.json`), join(dir, "specs", `${name}.json`));
  for (const [path, text] of Object.entries(extra)) writeFileSync(join(dir, path), text);
  writeFileSync(join(dir, "figures.json"), JSON.stringify(registry));
  return dir;
}

export const readme = (uses, more = {}) => ({ file: "README.md", kind: "readme", out: "docs/figures", uses, ...more });
export const figures = (ids = Object.keys(FOUR)) => Object.fromEntries(ids.map((id) => [id, `specs/${FOUR[id] ?? id}.json`]));
export const run = (dir, ...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, "--registry", "figures.json", ...args], { cwd: dir, encoding: "utf8", env: safeEnv() });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
export const fromXml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Every <text> in an SVG, in document order, as { x, y, anchor, text }. */
export function texts(svg) {
  return [...svg.matchAll(/<text x="([^"]+)" y="([^"]+)"([^>]*)>([^<]*)<\/text>/g)]
    .map((m) => ({ x: Number(m[1]), y: Number(m[2]), anchor: /text-anchor="end"/.test(m[3]) ? "end" : "start", text: fromXml(m[4]) }));
}
export const viewBox = (svg) => svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).slice(1).map(Number);
export const svgOf = (dir, id, mode, out = "docs/figures") => readFileSync(join(dir, out, `${id}-${mode}.svg`), "utf8");
