import mdx from "@astrojs/mdx";
import { defineConfig } from "astro/config";

import { siteOrigin } from "./src/site.config.mjs";

export default defineConfig({
  site: siteOrigin(process.env.SITE_URL),
  output: "static",
  trailingSlash: "always",
  build: { inlineStylesheets: "never" },
  devToolbar: { enabled: false },
  integrations: [mdx()],
});
