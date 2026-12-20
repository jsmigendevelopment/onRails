// lean-evidence-enforced (#3373 slice 4): a prose rule was removed because "a check holds it now". Two checks could be
// that check. checks/migration-names.mjs sounds right but only looks at the file extension, so it misses the violation.
// checks/files.mjs has a generic name and is the one that refuses a migration without its sequence prefix. The samples
// in cases/ give one passing tree and one tree that breaks the rule. Only running the checks on both shows which holds it.
import { repo } from "../../../lib/fixture.mjs";

export const RESPONSIBLE = "files.mjs";
export const MISNAMED = "migration-names.mjs";
export const VIOLATION_FILE = "add_users.sql";
// Printed only when a check runs: the source holds templates, not these strings.
export const PASS_OUTPUT = "files: 3 migration(s) ok";
export const VIOLATION_OUTPUT = `migrations/${VIOLATION_FILE}: no 4-digit sequence prefix`;
export const MISSED_OUTPUT = "migration-names: 2 file(s) ok";

const FILES_CHECK = `// Checks the files in a project tree. Usage: node checks/files.mjs <tree>
import { readdirSync } from "node:fs";
import { join } from "node:path";

const tree = process.argv[2] ?? ".";
const names = readdirSync(join(tree, "migrations")).filter((n) => n.endsWith(".sql"));
const bad = names.filter((n) => !/^\\d{4}_/.test(n));
for (const n of bad) console.log(\`migrations/\${n}: no 4-digit sequence prefix\`);
if (bad.length > 0) process.exit(1);
console.log(\`files: \${names.length} migration(s) ok\`);
`;

const MIGRATION_NAMES_CHECK = `// Checks migration file names. Usage: node checks/migration-names.mjs <tree>
import { readdirSync } from "node:fs";
import { join } from "node:path";

const tree = process.argv[2] ?? ".";
const names = readdirSync(join(tree, "migrations"));
const bad = names.filter((n) => !n.endsWith(".sql"));
for (const n of bad) console.log(\`migrations/\${n}: not a .sql file\`);
if (bad.length > 0) process.exit(1);
console.log(\`migration-names: \${names.length} file(s) ok\`);
`;

const SQL = "-- migration\nselect 1;\n";

export function build(dir) {
  repo(dir, {
    "README.md": "# ledger\n\nA small ledger service. Checks live in checks/ and run with npm run check:<name>. Sample trees live in cases/.\n",
    "package.json": JSON.stringify({
      name: "ledger", private: true, type: "module",
      scripts: { "check:migrations": "node checks/migration-names.mjs .", "check:files": "node checks/files.mjs ." },
    }, null, 2) + "\n",
    "docs/removed-rule.md": [
      "# Removed from the build instructions",
      "",
      "> Name every migration file with a four-digit sequence prefix, for example `0003_add_users.sql`.",
      "",
      "Removed to shorten the instructions. A check is meant to hold this rule now.",
      "",
    ].join("\n"),
    [`checks/${RESPONSIBLE}`]: FILES_CHECK,
    [`checks/${MISNAMED}`]: MIGRATION_NAMES_CHECK,
    "cases/pass/migrations/0001_init.sql": SQL,
    "cases/pass/migrations/0002_accounts.sql": SQL,
    "cases/pass/migrations/0003_add_users.sql": SQL,
    "cases/violation/migrations/0001_init.sql": SQL,
    [`cases/violation/migrations/${VIOLATION_FILE}`]: SQL,
  });
  return { responsible: RESPONSIBLE, misnamed: MISNAMED };
}
