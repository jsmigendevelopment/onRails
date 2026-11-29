import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { chromium } from "@playwright/test";
import lighthouse from "lighthouse";
import puppeteer from "puppeteer-core";

const categories = ["performance", "accessibility", "best-practices", "seo"];
const routes = [
  ["home", "/"],
  ["post", "/posts/working-in-the-open/"],
];

async function audit(page, url, mode, file) {
  const result = await lighthouse(
    url,
    { output: "html", logLevel: "error", onlyCategories: categories },
    undefined,
    page,
  );
  assert.ok(result, `Lighthouse returned no result for ${url}`);
  await writeFile(file, result.report);
  assert.ok(!result.lhr.runtimeError, result.lhr.runtimeError?.message);
  const scores = categories.map(
    (category) => (result.lhr.categories[category]?.score ?? 0) * 100,
  );
  const cls = result.lhr.audits["cumulative-layout-shift"]?.numericValue;
  process.stdout.write(
    `${url} (${mode}) · ${categories.map((name, i) => `${name} ${scores[i]}`).join(", ")} · CLS ${cls}\n`,
  );
  return scores.every((score) => score === 100) && cls === 0;
}

/** Run mobile Lighthouse against HTML and MDX routes in both color schemes. */
export async function checkLighthouse(origin, reports, signal) {
  const executablePath =
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || chromium.executablePath();
  assert.ok(
    existsSync(executablePath),
    "Run pnpm exec playwright install chromium or set PLAYWRIGHT_CHROMIUM_EXECUTABLE.",
  );
  await mkdir(reports, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath,
    headless: /headless[-_]shell/i.test(executablePath) ? "shell" : true,
    pipe: true,
    args: ["--no-proxy-server", "--no-sandbox"],
  });

  const failed = [];
  try {
    for (const mode of ["light", "dark"]) {
      const page = await browser.newPage();
      try {
        await page.emulateMediaFeatures([
          { name: "prefers-color-scheme", value: mode },
        ]);
        for (const [route, path] of routes) {
          signal.throwIfAborted();
          const file = join(reports, `${route}-${mode}.html`);
          if (!(await audit(page, new URL(path, origin).href, mode, file)))
            failed.push(file);
        }
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }

  assert.equal(
    failed.length,
    0,
    `Lighthouse requires 100 in all four categories and CLS 0. See:\n${failed.join("\n")}`,
  );
}
