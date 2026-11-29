import type { APIRoute } from "astro";

import { isPreview } from "../site.config.mjs";

export const GET: APIRoute = ({ site }) => {
  const rules = isPreview
    ? "Disallow: /"
    : `Allow: /\nSitemap: ${new URL("/sitemap.xml", site).href}`;
  return new Response(`User-agent: *\n${rules}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
