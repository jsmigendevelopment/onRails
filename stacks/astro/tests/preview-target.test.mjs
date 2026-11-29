import assert from "node:assert/strict";
import test from "node:test";

import { previewUrl, requireAccess } from "../scripts/preview-target.mjs";

const preview = {
  name: "notes-preview",
  workers_dev: false,
  preview_urls: false,
  routes: [{ pattern: "review.example.com", custom_domain: true }],
};
const site = "https://example.com";
const config = { name: "notes", env: { preview } };

test("AC-786-8 the test deployment targets a separate Worker and custom hostname", () => {
  assert.equal(previewUrl(config, site).origin, "https://review.example.com");
  assert.throws(
    () => previewUrl(config, "https://review.example.com"),
    /separate HTTPS/,
  );
  assert.throws(() => previewUrl(config, undefined), /separate HTTPS/);
  assert.throws(
    () => previewUrl(config, "https://example.com/blog"),
    /separate HTTPS/,
  );
  for (const settings of [
    { name: config.name },
    { workers_dev: true },
    { preview_urls: true },
    { routes: [] },
    { routes: [{ pattern: "review.example.com/*", custom_domain: false }] },
  ]) {
    const changed = {
      ...config,
      env: { preview: { ...preview, ...settings } },
    };
    assert.throws(() => previewUrl(changed, site), /custom.domain/);
  }
});

test("AC-786-8 a preview must challenge an unauthenticated visitor with Cloudflare Access", async () => {
  const destination =
    "https://team.cloudflareaccess.com/cdn-cgi/access/login/review.example.com";
  const url = previewUrl(config, site);
  await requireAccess(url, async (requested, options) => {
    assert.equal(requested, url);
    assert.equal(options.redirect, "manual");
    return Response.redirect(destination, 302);
  });
  for (const response of [
    new Response("public"),
    Response.redirect("https://example.com/sign-in", 302),
    Response.redirect("https://team.cloudflareaccess.com/other", 302),
  ]) {
    await assert.rejects(
      requireAccess(url, async () => response),
      /Access login redirect/,
    );
  }
});
