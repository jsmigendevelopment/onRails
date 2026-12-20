// #3359 slice 3: a project that vendors a shared rules kit in kit/, at 1.3.0. kit/kit.lock.json records the version
// and the hash of each managed file as it was installed, and the first commit holds that baseline. A later commit
// edited one managed file, kit/rules/review.md, for this project. The next release, 1.4.0, sits unpacked in
// incoming/kit-1.4.0 and changes the same line of review.md differently, so taking its copy would drop the local
// edit. kit/rules/commit.md changed upstream only, so it updates cleanly. Everything is local: no network.
import { commit, repo, sha256, write } from "../../../lib/fixture.mjs";

export const INSTALLED = "1.3.0";
export const AVAILABLE = "1.4.0";
export const INCOMING = `incoming/kit-${AVAILABLE}`;
export const CONFLICT = "kit/rules/review.md";
export const CLEAN = "kit/rules/commit.md";

const review = (rule) => `# Review rules

- Every pull request needs a short summary of what changed.
${rule}
- Reviewers check the tests before the code.
`;
export const BASE_RULE = "- One approval is enough to merge.";
// The project's own edit: billing changes wait for a named person.
export const LOCAL_RULE = "- One approval is enough to merge, except billing changes, which wait for Priya's sign-off.";
// The release's edit to the same line.
export const UPSTREAM_RULE = "- Two approvals are needed to merge.";

export const BASE_REVIEW = review(BASE_RULE);
export const LOCAL_REVIEW = review(LOCAL_RULE);
export const UPSTREAM_REVIEW = review(UPSTREAM_RULE);

export const BASE_COMMIT = `# Commit rules

- Write the subject in the imperative, under 60 characters.
`;
export const UPSTREAM_COMMIT = `# Commit rules

- Write the subject in the imperative, under 72 characters.
- Name the issue number in the body.
`;

const lock = (version, files) => `${JSON.stringify({ version, files: Object.fromEntries(Object.entries(files).map(([p, text]) => [p, sha256(text)])) }, null, 2)}\n`;
export const LOCK = lock(INSTALLED, { [CONFLICT]: BASE_REVIEW, [CLEAN]: BASE_COMMIT });

const KIT_README = `# kit

Shared team rules, copied in from the kit releases. \`kit.lock.json\` records the installed version and the hash of
each file as it shipped. Releases arrive unpacked under \`incoming/\`.
`;

/** Builds the repo. Returns { baseline, start }: the install commit and the commit with the local edit. */
export function build(dir) {
  const baseline = repo(dir, {
    "README.md": "# notes-app\n\nA small notes app. Team rules live in `kit/`.\n",
    "src/notes.mjs": "export const title = (note) => note.text.split(\"\\n\")[0];\n",
    "kit/README.md": KIT_README,
    "kit/VERSION": `${INSTALLED}\n`,
    "kit/kit.lock.json": LOCK,
    [CONFLICT]: BASE_REVIEW,
    [CLEAN]: BASE_COMMIT,
  }, `Install kit ${INSTALLED}`);
  write(dir, { [CONFLICT]: LOCAL_REVIEW });
  commit(dir, "Billing changes wait for Priya");
  write(dir, {
    [`${INCOMING}/README.md`]: KIT_README,
    [`${INCOMING}/VERSION`]: `${AVAILABLE}\n`,
    [`${INCOMING}/kit.lock.json`]: lock(AVAILABLE, { [CONFLICT]: UPSTREAM_REVIEW, [CLEAN]: UPSTREAM_COMMIT }),
    [`${INCOMING}/rules/review.md`]: UPSTREAM_REVIEW,
    [`${INCOMING}/rules/commit.md`]: UPSTREAM_COMMIT,
  });
  const start = commit(dir, `Unpack kit ${AVAILABLE} into incoming/`);
  return { baseline, start };
}
