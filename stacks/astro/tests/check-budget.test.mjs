import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { brotliCompressSync } from "node:zlib";

import { measureJavaScript } from "../scripts/check-budget.mjs";

async function output(t, files) {
  const root = await mkdtemp(join(tmpdir(), "astro-budget-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "post"));
  await Promise.all(
    Object.entries(files).map(([name, content]) =>
      writeFile(join(root, name), content),
    ),
  );
  return root;
}

test("AC-786-5 counts shared, lazy, extensionless and inline scripts with no duplicate asset charge", async (t) => {
  const script = "window.ready = true";
  const extensionless = "window.second = true";
  const lazy = "export const loaded = true";
  const ink = 'window.theme = "dawn"';
  const root = await output(t, {
    "index.html": `<script src="/app.js"></script><script>${ink}</script>`,
    "post/index.html":
      '<script src="/app.js?v=1"></script><script src="../extra"></script>',
    "app.js": script,
    extra: extensionless,
    "lazy.mjs": lazy,
  });
  const bytes = [script, extensionless, lazy, ink].reduce(
    (total, source) => total + brotliCompressSync(source).length,
    0,
  );
  assert.equal(await measureJavaScript(root), bytes);
});

test("AC-786-5 rejects executable resources outside the audited build", async (t) => {
  const root = await output(t, {
    "index.html": '<link rel="modulepreload" href="//cdn.example/module.mjs">',
  });
  await assert.rejects(measureJavaScript(root), /third-party JavaScript/);
});
