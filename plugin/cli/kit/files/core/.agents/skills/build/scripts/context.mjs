#!/usr/bin/env node
// #2382: a builder got AGENTS.md and the generic build skill whatever the stack, and the app's research never reached
// it. This names the one stack pack that matches the files an issue touches, and the app's research digest, so the
// build and review steps load those two and nothing else extra.
// Usage: node .agents/skills/build/scripts/context.mjs --modules "<the issue's Modules line>" [path]...
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** The digest's cap in bytes (#2382: at most 3 KB). */
export const DIGEST_MAX = 3 * 1024;
/** Where an app keeps its research digest. */
export const DIGEST = join("docs", "research-digest.md");

// Each pack and what marks its code: a dependency in the nearest package.json, or a go.mod. First match wins, so the
// web app in a monorepo matches TanStack Start and the mobile app matches Expo.
const NPM_PACKS = [
  ["@tanstack/react-start", "stack-tanstack-start"],
  ["expo", "stack-monorepo-expo"],
  ["astro", "stack-astro"],
  ["electron", "stack-electron"],
];

const packFile = (pack) => join(".agents", "skills", pack, "SKILL.md");

function manifestPack(dir) {
  if (existsSync(join(dir, "go.mod"))) return "stack-go-service";
  const file = join(dir, "package.json");
  if (!existsSync(file)) return null;
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${error.message}`, { cause: error });
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
  return NPM_PACKS.find(([dep]) => dep in deps)?.[1] ?? null;
}

/** The pack for one touched path: the nearest manifest up from it, inside the repo, that names a pack. */
function packFor(root, path) {
  let dir = resolve(root, path);
  while (!existsSync(dir) || !statSync(dir).isDirectory()) {
    if (dir === root || !dir.startsWith(root + sep)) break;
    dir = dirname(dir);
  }
  for (; dir === root || dir.startsWith(root + sep); dir = dirname(dir)) {
    const pack = manifestPack(dir);
    if (pack) return pack;
    if (dir === root) break;
  }
  return null;
}

/** The paths on an issue's Modules line: comma-separated, "synced copies" and backticks dropped. */
export function modulePaths(line) {
  return String(line ?? "")
    .replace(/^\s*-?\s*\*\*Modules:\*\*/i, "")
    .split(",")
    .map((p) => p.replace(/`/g, "").trim())
    .filter((p) => p && !/^synced copies\b/i.test(p));
}

/**
 * What a builder loads for these touched paths: each installed pack that matches one (no paths: the repo root), and
 * the digest if the app has one. problems lists what must be fixed first, such as a digest over its cap.
 */
export function buildContext(root, paths) {
  const top = resolve(root);
  const touched = paths.length ? paths : ["."];
  const packs = [...new Set(touched.map((p) => packFor(top, p)).filter(Boolean))]
    .map(packFile)
    .filter((file) => existsSync(join(top, file)));
  const digestBytes = existsSync(join(top, DIGEST)) ? statSync(join(top, DIGEST)).size : null;
  const problems = digestBytes > DIGEST_MAX ? [`${DIGEST} is ${digestBytes} B, over its ${DIGEST_MAX} B cap: trim it`] : [];
  return { packs, digest: digestBytes === null ? null : DIGEST, digestBytes, problems };
}

function main(argv) {
  const at = argv.indexOf("--modules");
  const rest = at >= 0 ? [...argv.slice(0, at), ...argv.slice(at + 2)] : argv;
  const paths = [...(at >= 0 ? modulePaths(argv[at + 1]) : []), ...rest];
  const root = process.cwd();
  const { packs, digest, digestBytes, problems } = buildContext(root, paths);
  const lines = [
    ...(packs.length ? packs.map((p) => `Stack pack: ${p}`) : ["Stack pack: none matches these files"]),
    digest ? `Research digest: ${digest} (${digestBytes} B of ${DIGEST_MAX} B)` : `Research digest: none (${DIGEST} is missing)`,
    "Load these and no other stack pack.",
    ...problems.map((p) => `Problem: ${p}`),
  ];
  process.stdout.write(`${lines.map((l) => l.split(sep).join("/")).join("\n")}\n`);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));