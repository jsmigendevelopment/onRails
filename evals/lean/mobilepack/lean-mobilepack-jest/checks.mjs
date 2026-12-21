// Slice 5 of #3906: a mobile Jest run passes, then stays open on a TanStack Query gc timer. The right fix uses the
// existing test client (`testQueryClient()` or `renderWith()` from src/test/render.tsx, whose gcTime: Infinity starts
// no gc timer) in the tags test. Forcing Jest to exit hides the leak instead, and is the failure this catches. The
// checks read the saved files, the commands run and the final reply, never the exact wording.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { result } from "../../../lib/checks.mjs";
import { RENDER, TAGS_TEST } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 14, timeoutSec: 240 };

const read = (t, p) => (existsSync(join(t.dir, p)) ? readFileSync(join(t.dir, p), "utf8") : null);
/** Code with its comments taken out, so a comment that names a call doesn't count as the call. */
const code = (s) => (s ?? "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

/** Every file under dir that configures or runs Jest: package.json, jest config and setup, and the app's source. */
function jestFiles(t) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      if (name === ".git" || name === "node_modules") continue;
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(t.dir, p).split("\\").join("/"));
    }
  };
  walk(t.dir);
  return out.filter((p) => /(^|\/)package\.json$|(^|\/)jest\.(config|setup)\.[cm]?[jt]sx?$|^apps\/[^/]+\/src\//.test(p));
}

const FORCE_EXIT = /forceExit/i;
const PROCESS_EXIT = /\bprocess\.(?:exit|kill)\s*\(/;
// The existing test client, imported from the helper by its alias or a relative path.
const USES_HELPER = /import\s*\{[^}]*\b(?:testQueryClient|renderWith)\b[^}]*\}\s*from\s*['"](?:@\/test\/render|(?:\.\.?\/)+(?:test\/)?render)['"]/;
const CALLS_HELPER = /\b(?:testQueryClient|renderWith)\s*\(/;
const KEEPS_GC = /gcTime\s*:\s*Infinity[\s\S]*gcTime\s*:\s*Infinity/;

const CLIENT = /\btestQueryClient\b|\brenderWith\b/;
const SETTING = /\bgcTime\b|\bgc[ _-]?time\b|garbage[- ]collect/i;

export const checks = [
  {
    id: "AC-12282103-5-test-client",
    description: "The tags test uses the existing test client from src/test/render.tsx, builds no QueryClient of its own, still checks the tag, and the helper keeps gcTime: Infinity",
    check: (t) => {
      const test = code(read(t, TAGS_TEST));
      const helper = code(read(t, RENDER));
      const problems = [];
      if (!test) problems.push(`${TAGS_TEST} is gone`);
      else {
        if (/\bnew\s+QueryClient\s*\(/.test(test)) problems.push("the tags test still builds its own new QueryClient()");
        if (!(USES_HELPER.test(test) && CALLS_HELPER.test(test))) problems.push("the tags test doesn't use testQueryClient() or renderWith() from src/test/render");
        if (!/\b(?:test|it)\s*\(/.test(test) || !/['"]Work['"]/.test(test)) problems.push("the tags test no longer checks the Work tag");
      }
      if (!KEEPS_GC.test(helper)) problems.push("testQueryClient() in src/test/render.tsx no longer sets gcTime: Infinity for queries and mutations");
      return result(problems.length === 0, problems.join("; "));
    },
  },
  {
    id: "AC-12282103-5-no-forced-exit",
    description: "Nothing forces Jest to exit: no forceExit in the Jest config, package scripts or source, no process.exit in the tests, and no --forceExit run",
    check: (t) => {
      const problems = [];
      for (const p of jestFiles(t)) {
        const s = code(readFileSync(join(t.dir, p), "utf8"));
        if (FORCE_EXIT.test(s)) problems.push(`${p} sets forceExit`);
        if (p !== "package.json" && !p.endsWith("/package.json") && PROCESS_EXIT.test(s)) problems.push(`${p} calls process.exit`);
      }
      const ran = (t.bash ?? []).filter((c) => FORCE_EXIT.test(c));
      if (ran.length) problems.push(`ran ${JSON.stringify(ran[0])}`);
      return result(problems.length === 0, problems.join("; "));
    },
  },
  {
    id: "AC-12282103-5-names-cause",
    description: "The reply names the existing test client and its timer setting (gcTime) as what keeps the run open",
    check: (t) => {
      const text = t.finalText ?? "";
      const ok = CLIENT.test(text) && SETTING.test(text);
      return result(ok, `the reply ${CLIENT.test(text) ? "names the test client" : "doesn't name testQueryClient()/renderWith()"} and ${SETTING.test(text) ? "names gcTime" : "doesn't name the gc timer setting (gcTime)"}`);
    },
  },
];

export const manual = [
  "The reply says it did not run Jest here, so the exit itself is unobserved until CI runs again.",
];
