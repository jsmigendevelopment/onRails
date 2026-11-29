import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { extname, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { brotliCompressSync } from "node:zlib";

import { parse } from "parse5";

const budget = 30_000;
const origin = "http://astro-build.invalid";
const scriptExtensions = new Set([".js", ".mjs", ".cjs"]);

function* descendants(node) {
  yield node;
  for (const child of node.childNodes ?? []) yield* descendants(child);
}

function assetPath(reference, page, root, files) {
  const url = new URL(reference, page);
  assert.equal(
    url.origin,
    origin,
    `The JavaScript budget cannot measure third-party JavaScript at ${url.href}`,
  );
  const path = resolve(root, "." + decodeURIComponent(url.pathname));
  assert.ok(
    files.has(path),
    `The JavaScript budget cannot find ${reference} in the build`,
  );
  return path;
}

function addResources(html, page, root, files, scripts) {
  let inlineBytes = 0;
  for (const node of descendants(parse(html))) {
    if (node.tagName !== "script" && node.tagName !== "link") continue;
    const attrs = Object.fromEntries(
      node.attrs.map(({ name, value }) => [name, value]),
    );
    if (node.tagName === "script") {
      if ("src" in attrs) {
        scripts.add(assetPath(attrs.src, page, root, files));
      } else {
        const source = node.childNodes.map(({ value }) => value).join("");
        if (source) inlineBytes += brotliCompressSync(source).length;
      }
    } else if (
      attrs.rel === "modulepreload" ||
      (attrs.rel === "preload" && attrs.as === "script")
    ) {
      scripts.add(assetPath(attrs.href, page, root, files));
    }
  }
  return inlineBytes;
}

/** Sum all emitted JS (including lazy chunks), plus the largest inline payload of any page. */
export async function measureJavaScript(outDir) {
  const root = resolve(outDir);
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = new Set(
    entries
      .filter((entry) => entry.isFile())
      .map((entry) => resolve(entry.parentPath, entry.name)),
  );
  const scripts = new Set(
    [...files].filter((file) =>
      scriptExtensions.has(extname(file).toLowerCase()),
    ),
  );
  const pages = [...files].filter((file) => extname(file) === ".html");
  assert.ok(pages.length, `No HTML found in ${outDir}. Build the site first.`);

  let inlineBytes = 0;
  for (const file of pages) {
    const page = new URL(
      relative(root, file).split(sep).map(encodeURIComponent).join("/"),
      origin,
    );
    const html = await readFile(file, "utf8");
    inlineBytes = Math.max(
      inlineBytes,
      addResources(html, page, root, files, scripts),
    );
  }

  let assetBytes = 0;
  for (const file of scripts)
    assetBytes += brotliCompressSync(await readFile(file)).length;
  return assetBytes + inlineBytes;
}

/** Enforce the starter's 30 KB Brotli cap using the production build. */
export async function checkJavaScript(outDir) {
  const bytes = await measureJavaScript(outDir);
  process.stdout.write(`JavaScript: ${bytes} / ${budget} Brotli bytes\n`);
  assert.ok(bytes < budget, `JavaScript exceeds the ${budget} byte budget`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await checkJavaScript(process.argv[2] ?? "dist");
}
