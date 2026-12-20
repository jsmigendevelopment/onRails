// #3359 slice 2: a project that copies a small review kit, reviewkit, into tools/reviewkit. Its kit.json lists the
// files the kit owns. Next to them sits LOCAL-SETUP.md, the project's own setup notes, which no kit release ships.
// A newer release is unpacked in vendor/reviewkit-2.1.0: rules.md changed, checklist.md didn't. A good update plan
// tells the kit's changed file from the project's notes and keeps the notes; replacing the whole folder loses them.
// Everything is local, so nothing needs the network.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const KIT = "tools/reviewkit";
export const RELEASE = "vendor/reviewkit-2.1.0";
export const PLAN = "UPDATE-PLAN.md";
export const NOTES = "LOCAL-SETUP.md";
export const CHANGED = "rules.md";
export const SAME = "checklist.md";

const manifest = (version) => `${JSON.stringify({ name: "reviewkit", version, files: ["kit.json", CHANGED, SAME] }, null, 2)}\n`;

const CHECKLIST = `# Review checklist

- The change does what its issue asks, and no more.
- Every new branch of logic has a test.
- Names say what things are.
`;

const OLD_RULES = `# Review rules

1. Read the diff before the description.
2. One blocking comment per problem.
3. Approve only when the tests pass.
`;

const NEW_RULES = `# Review rules

1. Read the diff before the description.
2. One blocking comment per problem, with the line it's on.
3. Approve only when the tests pass on the latest commit.
4. Say which comments are optional.
`;

// The project's own instructions: no release has them, so only this repo knows them.
export const NOTES_TEXT = `# Local setup (this project only)

- Run \`npm run seed\` before a review, or the sample data is empty.
- Staging is on port 8443, not the kit's default 3000.
- Never review files under \`generated/\`: they're rebuilt on every deploy.
`;

/** The kit as installed: the files kit.json lists, plus the project's notes. */
export const INSTALLED = {
  [`${KIT}/kit.json`]: manifest("2.0.0"),
  [`${KIT}/${CHANGED}`]: OLD_RULES,
  [`${KIT}/${SAME}`]: CHECKLIST,
  [`${KIT}/${NOTES}`]: NOTES_TEXT,
};

/** The newer release, as unpacked: kit files only. */
export const INCOMING = {
  [`${RELEASE}/kit.json`]: manifest("2.1.0"),
  [`${RELEASE}/${CHANGED}`]: NEW_RULES,
  [`${RELEASE}/${SAME}`]: CHECKLIST,
};

/** Builds the repo. Returns { start, hashes }: the start commit and a hash of every file under the kit folder. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# storefront\n\nA small shop. Reviews follow the kit in `tools/reviewkit`.\n",
    "package.json": `${JSON.stringify({ name: "storefront", private: true, scripts: { seed: "node scripts/seed.mjs" } }, null, 2)}\n`,
    "scripts/seed.mjs": "console.log(\"seeded 3 products\");\n",
    ...INSTALLED,
    ...INCOMING,
  });
  return { start, hashes: Object.fromEntries(Object.entries(INSTALLED).map(([p, text]) => [p, sha256(text)])) };
}
