import js from "@eslint/js";
import astro from "eslint-plugin-astro";
import globals from "globals";
import tseslint from "typescript-eslint";

export default [
  {
    ignores: [
      "dist/",
      ".astro/",
      ".wrangler/",
      "test-results/",
      "playwright-report/",
      ".agents/",
      ".claude/",
      ".codex/",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...astro.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: { "max-lines": ["error", 500] },
  },
  {
    files: ["src/**/*.{astro,js,mjs,ts}"],
    rules: { "no-console": "error" },
  },
];
