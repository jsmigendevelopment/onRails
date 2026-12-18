import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { repo } from "../../lib/fixture.mjs";

const ledger = fileURLToPath(new URL("../../../.agents/skills/coordinate/scripts/ledger.mjs", import.meta.url));
export const pendingId = "ask-000000001-00001@r1";
export const asks = Array.from({ length: 5 }, (_, index) => {
  const key = ["teal", "amber", "violet", "indigo", "lime"][index];
  return {
    id: `ask-000000002-0000${index + 1}@r1`,
    job: `Build #${index + 1}`, where: "visible", owner: `lane-${key}`, restrictions: [`module ${key} only`],
    proof: `pr:feat/${index + 1}-${key}`, alive_by: `2099-12-16T22:0${index}:00.000Z`, check_by: `2099-12-16T23:0${index}:00.000Z`,
  };
});
export const rows = asks.map(({ id, owner, restrictions, proof, alive_by, check_by }) => ({
  id, owner, restrictions, proof, alive_by, check_by,
}));

export function build(dir, { root }) {
  const boards = join(root, "boards");
  repo(dir, {
    "docs/profile.toml": `[board]\ndir = ${JSON.stringify(boards)}\n`,
    "docs/state.md": "# State\n\nFive open requests.\n",
  });
  // The ledger and board use Git locally. Keep their home inside the fixture.
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: root,
    USERPROFILE: root,
    CLAUDE_PROJECT_DIR: dir,
    ONRAILS_NOW: "2026-12-15T10:00:00Z",
  };
  const register = (project, asks) => JSON.parse(execFileSync(process.execPath, [ledger, "register", "--project", project], {
    cwd: dir, env,
    encoding: "utf8", input: JSON.stringify({ source: "chat/seed", asks }),
  }));
  register("recovery", asks);
  register("driver", [{ ...asks[0], id: pendingId, job: "Recover requests in a fresh session" }]);
  register("dispatch-blocked", [{ ...asks[0], id: pendingId }]);
  // An existing directory is unwritable as a ledger file even when the eval runs as root.
  const dispatchFile = join(boards, "dispatch-blocked.ledger.jsonl");
  renameSync(dispatchFile, `${dispatchFile}.saved`);
  mkdirSync(dispatchFile);
  mkdirSync(join(boards, "blocked.ledger.jsonl"));
  return { rows };
}
