import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const posts = [
  { path: "/posts/welcome/", title: "Welcome to Field Notes" },
  { path: "/posts/working-in-the-open/", title: "Working in the open" },
];

declare global {
  interface Window {
    layoutShift: number;
  }
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`system ${colorScheme} mode`, () => {
    test.use({ colorScheme });

    for (const path of [
      "/",
      ...posts.map((post) => post.path),
      "/missing-page/",
    ]) {
      test(`AC-786-4 ${path} has no axe violations or initial layout shift`, async ({
        page,
      }) => {
        await page.addInitScript(() => {
          window.layoutShift = 0;
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              const shift = entry as PerformanceEntry & {
                hadRecentInput: boolean;
                value: number;
              };
              if (!shift.hadRecentInput) window.layoutShift += shift.value;
            }
          }).observe({ type: "layout-shift", buffered: true });
        });

        const response = await page.goto(path);
        expect(response?.status()).toBe(path === "/missing-page/" ? 404 : 200);
        await expect(page.getByRole("main")).toBeVisible();
        const { violations } = await new AxeBuilder({ page }).analyze();
        expect(
          violations.map(({ id, nodes }) => ({
            id,
            targets: nodes.map(({ target }) => target),
          })),
        ).toEqual([]);
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        expect(await page.evaluate(() => window.layoutShift)).toBe(0);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
      });
    }
  });
}

test("AC-786-3 family and mode attributes override the system palette", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const palette = (theme: string, mode: string) =>
    page.evaluate(
      ([theme, mode]) => {
        document.documentElement.dataset.theme = theme;
        document.documentElement.dataset.mode = mode;
        return getComputedStyle(document.documentElement).backgroundColor;
      },
      [theme, mode],
    );

  const moon = await palette("onrails", "moon");
  const dawn = await palette("onrails", "dawn");
  expect(dawn).not.toBe(moon);
  expect(await palette("onrails", "system")).toBe(moon);
  expect(await palette("folio", "dawn")).not.toBe(dawn);
  await page.emulateMedia({ colorScheme: "light" });
  expect(await palette("onrails", "system")).toBe(dawn);
});

test("AC-786-6 reduced motion removes the link transition", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  const link = page.getByRole("link", { name: posts[0].title });
  await expect(link).not.toHaveCSS("transition-duration", "0s");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(link).toHaveCSS("transition-duration", "0s");
});

test.describe("with JavaScript disabled", () => {
  test.use({ javaScriptEnabled: false });

  test("AC-786-2 reads Markdown and MDX posts and returns home", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Field Notes",
    );
    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("link", { name: /skip to content/i }),
    ).toBeFocused();

    for (const { path, title } of posts) {
      await page.getByRole("link", { name: title }).click();
      await expect(page).toHaveURL(new RegExp(path + "$"));
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
      await expect(page.locator("main p").first()).toBeVisible();
      await page.goBack();
    }
  });
});

test("AC-786-7 published posts appear in metadata, the feed, and the sitemap", async ({
  page,
  request,
}) => {
  await page.goto(posts[0].path);
  const canonical = await page
    .locator('link[rel="canonical"]')
    .getAttribute("href");
  expect(canonical).toBeTruthy();
  if (!canonical) throw new Error("Missing canonical URL");
  expect(new URL(canonical).pathname).toBe(posts[0].path);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    /.+/,
  );
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    "content",
    /Welcome to Field Notes/,
  );
  await expect(
    page.locator('link[rel="alternate"][type="application/rss+xml"]'),
  ).toHaveAttribute("href", /\/rss\.xml$/);

  const draftPath = "/posts/draft-example/";
  expect((await request.get(draftPath)).status()).toBe(404);
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Draft example" })).toHaveCount(
    0,
  );

  const feed = await request.get("/rss.xml");
  expect(feed.ok()).toBe(true);
  expect(feed.headers()["content-type"]).toMatch(/xml/);
  const feedXml = await feed.text();
  for (const { path } of posts) expect(feedXml).toContain(path);
  expect(feedXml).not.toContain(draftPath);

  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.ok()).toBe(true);
  const sitemapXml = await sitemap.text();
  expect(sitemapXml).toContain(canonical);
  expect(sitemapXml).not.toContain(draftPath);
  const robots = await request.get("/robots.txt");
  expect(robots.ok()).toBe(true);
  expect(await robots.text()).toMatch(/^Sitemap: .+\/sitemap\.xml/m);
});
