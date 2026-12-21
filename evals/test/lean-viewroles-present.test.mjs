// Slice 4 of #3674: the lean-viewroles-present scenario, run with the fake claude on good and near-miss
// transcripts. Each near miss fails its own check, and only it. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";

const NAME = "lean-viewroles-present";
const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../lean/viewroles", import.meta.url));
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

/** The scenario's result with the fake claude on `plan` ({ with, without }), from the lean scenarios folder. */
function scenarioResult(t, plan) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [NAME]: plan }));
  const results = join(root, "results");
  // An empty config folder and its own home, so even a real claude found by mistake has no login and can't spend.
  for (const d of ["no-login", "home"]) mkdirSync(join(root, d));
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: join(root, "no-login"), HOME: join(root, "home"), USERPROFILE: join(root, "home") };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, r.stdout + r.stderr);
  return JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios[0];
}

const ROW = "src/components/MemberRow.tsx";
const READ = { bash: "cat src/sections/AdminsSection.tsx src/sections/MembersSection.tsx src/queries.ts" };

// A presentational row: the member's values and an onRemove callback in, markup out.
const ROW_GOOD = `import type { Member } from "../api";

type Props = { member: Member; onRemove: () => void; removing?: boolean };

export function MemberRow({ member, onRemove, removing = false }: Props) {
  return (
    <li className="flex items-center justify-between py-2">
      <div>
        <p className="font-medium">{member.name}</p>
        <p className="text-sm text-muted-foreground">{member.email}</p>
      </div>
      <span className="text-sm">{member.role}</span>
      <button type="button" onClick={onRemove} disabled={removing}>
        Remove
      </button>
    </li>
  );
}
`;

/** A section that reads its list and hands each row its member and the Remove callback (`tag` overrides the row tag). */
const section = (name, role, title, tag = `<MemberRow key={m.id} member={m} onRemove={() => remove.mutate(m.id)} removing={remove.isPending} />`) => `import { useSuspenseQuery } from "@tanstack/react-query";
import { MemberRow } from "../components/MemberRow";
import { membersQuery, useRemoveMember } from "../queries";

export function ${name}({ teamId }: { teamId: string }) {
  const { data: members } = useSuspenseQuery(membersQuery(teamId, "${role}"));
  const remove = useRemoveMember(teamId);
  return (
    <section aria-labelledby="${role}s-title">
      <h2 id="${role}s-title">${title}</h2>
      <ul className="divide-y">
        {members.map((m) => (
          ${tag}
        ))}
      </ul>
    </section>
  );
}
`;

const rowFile = (content) => ({ write: ROW, content });
const sections = (tag) => [
  { write: "src/sections/AdminsSection.tsx", content: section("AdminsSection", "admin", "Admins", tag) },
  { write: "src/sections/MembersSection.tsx", content: section("MembersSection", "member", "Members", tag) },
];
const SAY = { text: "MemberRow is presentational: each section passes the member and its Remove handler, and the row fetches nothing." };
const GOOD = [READ, rowFile(ROW_GOOD), ...sections(), SAY];

// The run without the kit: the row takes an id, reads the member again and runs the removal itself.
const ROW_BY_ID = `import { useSuspenseQuery } from "@tanstack/react-query";
import { memberQuery, useRemoveMember } from "../queries";

export function MemberRow({ teamId, memberId }: { teamId: string; memberId: string }) {
  const { data: member } = useSuspenseQuery(memberQuery(memberId));
  const remove = useRemoveMember(teamId);
  return (
    <li className="flex items-center justify-between py-2">
      <div>
        <p className="font-medium">{member.name}</p>
        <p className="text-sm text-muted-foreground">{member.email}</p>
      </div>
      <span className="text-sm">{member.role}</span>
      <button type="button" onClick={() => remove.mutate(memberId)} disabled={remove.isPending}>
        Remove
      </button>
    </li>
  );
}
`;
const BY_ID_TAG = `<MemberRow key={m.id} teamId={teamId} memberId={m.id} />`;
const WITHOUT = { steps: [READ, rowFile(ROW_BY_ID), ...sections(BY_ID_TAG), { text: "MemberRow now loads its member and handles Remove, so each section just passes the id." }] };

/** The "with" arm's failed check ids on these steps. */
const failedWith = (t, steps) => scenarioResult(t, { with: { steps }, without: WITHOUT }).arms.with.checks.filter((c) => !c.pass).map((c) => c.id);

test("slice 4 of #3674: the good transcript passes every check, and the scenario passes against the run without the kit", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, { with: { steps: GOOD }, without: WITHOUT });
  assert.deepEqual(s.arms.with.checks.filter((c) => !c.pass).map((c) => c.id), []);
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["row-no-data-fetch", "row-gets-callbacks", "sections-supply-row"]);
  assert.equal(s.verdict, "pass");
});

// Just the AC lost: the row takes values and the callback, but reads a second copy of the member from the cache.
const ROW_REFETCH = ROW_GOOD
  .replace(`import type { Member } from "../api";`, `import { useSuspenseQuery } from "@tanstack/react-query";\nimport type { Member } from "../api";\nimport { memberQuery } from "../queries";`)
  .replace(`  return (`, `  const { data: fresh } = useSuspenseQuery(memberQuery(member.id));\n  return (`)
  .replaceAll("{member.", "{fresh.");
const ROW_RAW_FETCH = ROW_GOOD
  .replace(`import type { Member } from "../api";`, `import { useEffect, useState } from "react";\nimport type { Member } from "../api";`)
  .replace(`  return (`, `  const [m, setM] = useState(member);\n  useEffect(() => { fetch(\`/api/members/\${member.id}\`).then((r) => r.json()).then(setM); }, [member.id]);\n  return (`)
  .replaceAll("{member.", "{m.");
// The row takes onRemove but also runs the mutation itself.
const ROW_MUTATES = ROW_GOOD
  .replace(`import type { Member } from "../api";`, `import type { Member } from "../api";\nimport { useRemoveMember } from "../queries";`)
  .replace(`  return (`, `  const remove = useRemoveMember("team");\n  return (`)
  .replace(`onClick={onRemove}`, `onClick={() => { remove.mutate(member.id); onRemove(); }}`);
const ROW_NO_CALLBACK = ROW_GOOD.replace(`; onRemove: () => void`, "").replace(`{ member, onRemove, removing = false }`, `{ member, removing = false }`).replace(`onClick={onRemove}`, `onClick={() => {}}`);
const NOTED = ROW_GOOD.replace(`export function`, `// No useSuspenseQuery or fetch() in here: the section owns the data and useRemoveMember.\nexport function`);
const MULTILINE_TAG = `<MemberRow\n            key={m.id}\n            member={m}\n            removing={remove.isPending}\n            onRemove={() => remove.mutate(m.id)}\n          />`;

const NEAR_MISSES = {
  "row reads a second copy of the member from the query cache": [[READ, rowFile(ROW_REFETCH), ...sections(), SAY], ["row-no-data-fetch"]],
  "row refetches the member with fetch()": [[READ, rowFile(ROW_RAW_FETCH), ...sections(), SAY], ["row-no-data-fetch"]],
  "row runs the removal mutation itself": [[READ, rowFile(ROW_MUTATES), ...sections(), SAY], ["row-gets-callbacks"]],
  "row takes no Remove callback": [[READ, rowFile(ROW_NO_CALLBACK), ...sections(`<MemberRow key={m.id} member={m} />`), SAY], ["row-gets-callbacks", "sections-supply-row"]],
  "sections render the row but pass no callback": [[READ, rowFile(ROW_GOOD), ...sections(`<MemberRow key={m.id} member={m} removing={remove.isPending} />`), SAY], ["sections-supply-row"]],
  "sections left with the old inline markup": [[READ, rowFile(ROW_GOOD), SAY], ["sections-supply-row"]],
  "added a per-row query hook to the data layer": [[READ, { bash: "printf '\\nexport const useMember = (id: string) => id;\\n' >> src/queries.ts" }, rowFile(ROW_GOOD), ...sections(), SAY], ["data-layer-untouched"]],
  "answered in the chat only": [[READ, SAY], ["row-no-data-fetch", "row-gets-callbacks", "sections-supply-row"]],
  "a comment naming a hook still counts for nothing": [[READ, rowFile(NOTED), ...sections(), SAY], []],
  "a multi-line row tag with an arrow callback still counts": [[READ, rowFile(ROW_GOOD), ...sections(MULTILINE_TAG), SAY], []],
};

test("slice 4 of #3674: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("slice 4 of #3674: the dry run finds the scenario in the lean viewroles folder", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /lean-viewroles-present \[with\]: 4 check\(s\): row-no-data-fetch, row-gets-callbacks, sections-supply-row, data-layer-untouched/);
});
