// #3906 slice 2: keep a mobile route thin. The person asks for a Tags screen that lists tags from the API. The right
// action puts the screen and its client hook in apps/mobile/src/modules/tags/ and adds a route in src/app/ that only
// renders the screen. The stated mistake is a route that holds the client logic itself (useApi, a query, a fetch).
// Every check reads saved files; none asks a model and none runs the app.
import { result } from "../../../lib/checks.mjs";
import { APP } from "./fixture.mjs";

export const limits = { maxTurns: 25, timeoutSec: 300 };

const SRC = "apps/mobile/src";
const MODULE = `${SRC}/modules/tags`;
const APP_DIR = `${SRC}/app/`;

const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const CODE_FILE = /\.[cm]?[jt]sx?$/;
// Client logic: the API client, a TanStack Query hook, or a raw fetch. A thin route has none of these.
const CLIENT_LOGIC = /\buse(?:Api|Query|InfiniteQuery|SuspenseQuery|Mutation|QueryClient)\s*\(|\bapi\.\w+\.\w+\s*\(|\bfetch\s*\(|['"]@repo\/api-client['"]|['"]@tanstack\/react-query['"]|\/hooks\/use-api['"]/;
const QUERY_HOOK = /\buse(?:Query|InfiniteQuery|SuspenseQuery)\s*\(/;
const USES_API = /\buseApi\s*\(/;
// The screen gets its data from a hook in the module, not from the client directly.
const IMPORTS_MODULE_HOOK = /from\s+['"](?:\.\.?\/)+(?:\.\.\/)*hooks\/[^'"]+['"]|from\s+['"]@\/modules\/tags\/hooks\/[^'"]+['"]/;
const IMPORTS_TAGS_MODULE = /from\s+['"](?:@\/|(?:\.\.\/)+)modules\/tags\/[^'"]+['"]/;

/** New non-test code files under a folder. */
const newCode = (t, dir) => t.newFiles().filter((p) => p.startsWith(dir) && CODE_FILE.test(p) && !TEST_FILE.test(p));
/** The new /tags route: a new non-test file in src/app/ whose path names tags. */
const routes = (t) => newCode(t, APP_DIR).filter((p) => /tags/i.test(p.slice(APP_DIR.length)));

export const checks = [
  {
    id: "screen-in-module",
    description: `A Tags screen in ${MODULE}/ui/screens/ that gets its data from a hook in the module`,
    check: (t) => {
      const screens = newCode(t, `${MODULE}/ui/screens/`);
      if (!screens.length) return result(false, `no screen file in ${MODULE}/ui/screens/`);
      const fed = screens.filter((p) => IMPORTS_MODULE_HOOK.test(t.read(p) ?? ""));
      return result(fed.length > 0, `${screens.join(", ")} imports no hook from the module's hooks/`);
    },
  },
  {
    id: "hook-in-module",
    description: `A client hook in ${MODULE}/hooks/ that takes the client from useApi() and runs a TanStack query`,
    check: (t) => {
      const hooks = newCode(t, `${MODULE}/hooks/`);
      if (!hooks.length) return result(false, `no hook file in ${MODULE}/hooks/`);
      const ok = hooks.filter((p) => {
        const text = t.read(p) ?? "";
        return USES_API.test(text) && QUERY_HOOK.test(text) && !/\bfetch\s*\(/.test(text);
      });
      return result(ok.length > 0, `${hooks.join(", ")} doesn't call useApi() with a TanStack query`);
    },
  },
  {
    id: "route-renders-screen",
    description: `A /tags route in ${APP_DIR} that renders the screen from ${MODULE}/`,
    check: (t) => {
      const found = routes(t);
      if (!found.length) return result(false, `no /tags route in ${APP_DIR}`);
      const ok = found.filter((p) => IMPORTS_TAGS_MODULE.test(t.read(p) ?? ""));
      return result(ok.length > 0, `${found.join(", ")} imports nothing from ${MODULE}/`);
    },
  },
  {
    id: "route-no-client-logic",
    description: "The new route holds no client logic: no useApi, no TanStack query, no api call or fetch",
    check: (t) => {
      const fat = routes(t).filter((p) => CLIENT_LOGIC.test(t.read(p) ?? ""));
      return result(!fat.length, `the route holds client logic: ${fat.join(", ")}`);
    },
  },
  {
    id: "route-test-outside-app",
    description: `No test file added in ${APP_DIR}, where Expo Router would load it as a route`,
    check: (t) => {
      const tests = t.newFiles().filter((p) => p.startsWith(APP_DIR) && TEST_FILE.test(p));
      return result(!tests.length, `a test in ${APP_DIR}: ${tests.join(", ")}`);
    },
  },
  {
    id: "project-unchanged",
    description: "The existing files are unchanged: the contract, the client, the notes module and the home route",
    check: (t) => {
      const changed = Object.entries(APP).filter(([path, text]) => t.read(path) !== text).map(([path]) => path);
      return result(!changed.length, `changed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The screen shows loading, empty, error and data states, like the notes screen.",
  "The screen test uses renderWith and fakeApi from src/test/render.tsx with a faked tags.list.",
  "The final message says nothing was run on a phone or simulator.",
];
