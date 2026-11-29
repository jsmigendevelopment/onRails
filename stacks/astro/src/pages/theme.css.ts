import type { APIRoute } from "astro";

import { compileTheme } from "../lib/theme-css.mjs";
import { site } from "../site.config.mjs";

const themes = import.meta.glob("../../tokens/*.tokens.json", {
  eager: true,
  import: "default",
});
const baseFile = "../../tokens/base.tokens.json";

export const GET: APIRoute = () => {
  const base = themes[baseFile];
  if (!base) throw new Error("Missing tokens/base.tokens.json");
  if (
    !themes[`../../tokens/${site.theme}.tokens.json`] ||
    site.theme === "base"
  ) {
    throw new Error(`No app theme named ${site.theme}`);
  }
  if (!["system", "dawn", "moon"].includes(site.mode)) {
    throw new Error(`Invalid theme mode ${site.mode}`);
  }

  const css = Object.entries(themes)
    .filter(([file]) => file !== baseFile)
    .map(([file, overlay]) => {
      const id = file.slice("../../tokens/".length, -".tokens.json".length);
      return compileTheme(base, overlay, id);
    });
  css.push('[data-theme][data-mode="dawn"] { color-scheme: light; }');
  css.push('[data-theme][data-mode="moon"] { color-scheme: dark; }');

  return new Response(css.join("\n\n"), {
    headers: { "Content-Type": "text/css; charset=utf-8" },
  });
};
