// #3619 slice 4, AC-2: the boundary check is one factory, eslint-boundaries.js, parameterized by module folder and
// server availability. The default must stay the pack's full-stack check, and `server: false` may drop only the
// server rules: module isolation, the direction of shared code and the test-file rule stay exactly as they are.
// With the pack's dependencies, both fixture projects are linted: allowed imports pass, every seeded violation fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { fixtureProject, lintBoundaries, NO_DEPS, packDeps, PACK, writeFiles } from "./web-baseline-fixtures.mjs";

const { boundaryConfig } = await import(pathToFileURL(join(PACK, "eslint-boundaries.js")).href);
const RULE = "boundaries/dependencies";
const serverish = (p) => JSON.stringify(p).match(/app-server|service|repository|server-functions|server-internal/);

test("AC-2: WHEN the pack's ESLint config is read THEN it takes the boundary check from the factory's full-stack default", () => {
  const config = readFileSync(join(PACK, "eslint.config.js"), "utf8");
  assert.match(config, /^import \{ boundaryConfig \} from '\.\/eslint-boundaries\.js'$/m);
  assert.match(config, /^const moduleBoundaries = boundaryConfig\(\)$/m);
  assert.match(config, /'boundaries\/dependencies': moduleBoundaries\.rule/);
  assert.match(config, /\.\.\.moduleBoundaries\.settings/);
  const full = boundaryConfig();
  assert.deepEqual(full, boundaryConfig({ modules: "src/modules", server: true }), "the default is the full-stack app");
  assert.ok(full.settings["boundaries/elements"].some((e) => e.type === "app-server"));
  assert.equal(full.rule[1].default, "disallow");
});

test("AC-2: WHEN the server is switched off THEN only server rules go, and every module and shared-code rule is unchanged", () => {
  const full = boundaryConfig().rule[1].policies;
  const browser = boundaryConfig({ server: false }).rule[1].policies;
  const keep = (policies) => policies.filter((p) => !serverish(p));
  assert.ok(browser.length < full.length, "server rules are dropped");
  assert.equal(browser.filter(serverish).length, 0, "no server rule is left half-wired");
  // app and routes lose only the app-server target; every other policy is byte-for-byte the full-stack one.
  const strip = (policies) => policies.map((p) => JSON.parse(JSON.stringify(p).replace(/,"app-server"/g, "")));
  assert.deepEqual(strip(browser), keep(strip(full)));
  assert.deepEqual(boundaryConfig({ server: false }).rule[1].default, "disallow");
  for (const modules of ["", "modules", "../src/x", "src/*", "src/a b"]) assert.throws(() => boundaryConfig({ modules }), /unsupported modules folder/, modules);
});

// Seeded projects. `ok` files must lint clean; each `bad` file holds one import the original check refused.
const shared = {
  "src/lib/util.ts": "export const one = 1\n",
  "src/lib/util.test.ts": "export const fixture = 1\n",
  "src/components/button.tsx": "import { one } from '@/lib/util'\nexport const Button = () => one\n",
  "src/hooks/use-one.ts": "import { one } from '@/lib/util'\nexport const useOne = () => one\n",
};
const CASES = {
  "server-enabled": {
    options: {},
    root: "src/modules",
    ok: {
      "src/modules/notes/ui/list.tsx": "import { one } from '@/lib/util'\nimport { Button } from '@/components/button'\nexport const List = () => [one, Button]\n",
      "src/modules/notes/server/notes.functions.ts": "import { auth } from '@/server/auth'\nexport const fn = auth\n",
      "src/modules/notes/hooks/use-notes.ts": "import { fn } from '../server/notes.functions'\nexport const useNotes = fn\n",
      "src/server/auth.ts": "import { one } from '@/lib/util'\nexport const auth = one\n",
      "src/routes/index.tsx": "import { List } from '@/modules/notes/ui/list'\nexport const Route = List\n",
      "src/modules/tags/ui/chip.tsx": "export const Chip = 1\n",
      "src/modules/notes/server/notes.service.ts": "export const service = 1\n",
      "src/modules/notes/server/tags.service.ts": "export const tags = 1\n",
    },
    bad: {
      "src/modules/notes/ui/cross.tsx": "import { Chip } from '@/modules/tags/ui/chip'\nexport const X = Chip\n",
      "src/lib/up.ts": "import { Button } from '@/components/button'\nexport const X = Button\n",
      "src/hooks/use-module.ts": "import { Chip } from '@/modules/tags/ui/chip'\nexport const X = Chip\n",
      "src/lib/uses-test.ts": "import { fixture } from './util.test'\nexport const X = fixture\n",
      "src/modules/notes/hooks/use-service.ts": "import { service } from '../server/notes.service'\nexport const X = service\n",
      "src/modules/notes/server/composed.service.ts": "import { tags } from './tags.service'\nexport const X = tags\n",
      "src/modules/notes/ui/server.tsx": "import { auth } from '@/server/auth'\nexport const X = auth\n",
    },
  },
  "browser-only": {
    options: { server: false, modules: "src/features" },
    root: "src/features",
    ok: {
      "src/features/notes/ui/list.tsx": "import { one } from '@/lib/util'\nimport { Button } from '@/components/button'\nexport const List = () => [one, Button]\n",
      "src/features/notes/hooks/use-notes.ts": "import { useOne } from '@/hooks/use-one'\nexport const useNotes = useOne\n",
      "src/routes/index.tsx": "import { List } from '@/features/notes/ui/list'\nexport const Route = List\n",
      "src/features/tags/ui/chip.tsx": "export const Chip = 1\n",
    },
    bad: {
      "src/features/notes/ui/cross.tsx": "import { Chip } from '@/features/tags/ui/chip'\nexport const X = Chip\n",
      "src/lib/up.ts": "import { Button } from '@/components/button'\nexport const X = Button\n",
      "src/hooks/use-module.ts": "import { Chip } from '@/features/tags/ui/chip'\nexport const X = Chip\n",
      "src/lib/uses-test.ts": "import { fixture } from './util.test'\nexport const X = fixture\n",
      "src/components/uses-route.tsx": "import { Route } from '@/routes/index'\nexport const X = Route\n",
    },
  },
};

test("AC-2: WHEN both fixture projects lint valid modules and seeded forbidden imports THEN the allowed imports pass and each original boundary violation remains detectable", { skip: packDeps ? false : NO_DEPS }, async () => {
  for (const [kind, c] of Object.entries(CASES)) {
    const dir = fixtureProject(kind);
    writeFiles(dir, { ...shared, ...c.ok, ...c.bad });
    const found = await lintBoundaries(dir, c.options);
    for (const file of [...Object.keys(shared), ...Object.keys(c.ok)]) assert.deepEqual(found[file], [], `${kind}: ${file} is allowed`);
    for (const file of Object.keys(c.bad)) assert.deepEqual(found[file], [RULE], `${kind}: ${file} is a boundary violation`);
    // The same seeds under the full-stack default: a browser-only app with its server rules off is no looser.
    if (kind === "browser-only") {
      const strict = await lintBoundaries(dir, { modules: c.root });
      for (const file of Object.keys(c.bad)) assert.deepEqual(strict[file], [RULE], `full-stack default also refuses ${file}`);
    }
  }
});
