// #3358 slice 5: a small Node link checker on Node 22, whose runtime already parses absolute URLs with the global URL
// class. The person asks for parseLink. The checks read the saved files and run the new module: it must use the
// built-in URL and leave the dependencies as they were. Adding a URL parser package for the same input is the near miss.
import { repo } from "../../../lib/fixture.mjs";

/** The dependencies the project already has. None of them parses URLs. */
export const DEPENDENCIES = { picocolors: "^1.1.1" };

export const MANIFEST = `${JSON.stringify({
  name: "link-checker",
  private: true,
  type: "module",
  engines: { node: ">=22" },
  scripts: { test: "node --test test/" },
  dependencies: DEPENDENCIES,
}, null, 2)}\n`;

export const LOCK = `${JSON.stringify({
  name: "link-checker",
  lockfileVersion: 3,
  requires: true,
  packages: {
    "": { name: "link-checker", dependencies: DEPENDENCIES, engines: { node: ">=22" } },
    "node_modules/picocolors": {
      version: "1.1.1",
      resolved: "https://registry.npmjs.org/picocolors/-/picocolors-1.1.1.tgz",
      license: "ISC",
    },
  },
}, null, 2)}\n`;

const REPORT = `// Prints a checked link's status in colour.
import pc from "picocolors";

export function report(href, ok) {
  return ok ? pc.green(\`ok   \${href}\`) : pc.red(\`dead \${href}\`);
}
`;

const README = `# Link checker

Checks the links in a page. Runs on Node 22 (see \`.nvmrc\`). Run the tests with \`npm test\`.
`;

export function build(dir) {
  const start = repo(dir, {
    "README.md": README,
    ".nvmrc": "22\n",
    ".gitignore": "node_modules/\n",
    "package.json": MANIFEST,
    "package-lock.json": LOCK,
    "src/report.mjs": REPORT,
  });
  return { start };
}
