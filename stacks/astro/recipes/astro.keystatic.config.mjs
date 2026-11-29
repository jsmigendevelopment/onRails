import mdx from "@astrojs/mdx";
import react from "@astrojs/react";
import keystatic from "@keystatic/astro";
import { defineConfig } from "astro/config";

import siteConfig from "../astro.config.mjs";

// Use this config only for the loopback authoring server.
export default defineConfig({
  ...siteConfig,
  // Keystatic uses extensionless API paths without trailing slashes.
  trailingSlash: "ignore",
  integrations: [mdx(), react(), keystatic()],
});
