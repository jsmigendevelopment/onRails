import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { capture } from "./agent-identity-fakes.mjs";
import { safeEnv, logger, tmp } from "./helpers.mjs";
import { fakeSys, HEALTHY, project } from "./preflight-fakes.mjs";
import { main } from "../../.agents/skills/ask/scripts/preflight.mjs";

test("AC-1094-1: WHEN /back runs preflight on main THEN it records locally and leaves tracked files alone", async () => {
  const dir = project({ "docs/state.md": "# State\n" });
  const home = tmp("onrails-back-home-");
  const git = (...args) => {
    const result = capture("git", args, dir, safeEnv());
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  git("init", "--quiet", "--initial-branch=main");
  git("add", "docs/state.md");
  const back = readFileSync(new URL("../../.agents/skills/back/SKILL.md", import.meta.url), "utf8");
  const [, flags] = /node \.agents\/skills\/ask\/scripts\/preflight\.mjs ([^`]+)`/.exec(back);
  const argv = [dir, ...flags.split(" ")];
  const system = () => ({ ...fakeSys({ answers: HEALTHY }), home });
  assert.equal(await main(argv, { sys: system(), log: logger(), bases: [] }), 0);
  assert.equal(git("diff", "--name-only"), "");
  assert.equal(git("ls-files", "--others", "--exclude-standard"), "");
  const records = join(home, ".onrails", "preflight");
  const files = readdirSync(records);
  assert.equal(files.length, 1);
  assert.match(readFileSync(join(records, files[0]), "utf8"), /\*\*Environment:\*\* ok · checked/);

  const again = system();
  const log = logger();
  assert.equal(await main(argv, { sys: again, log, bases: [] }), 0);
  assert.deepEqual(again.calls, []);
  assert.match(log.text(), /Skipped the probes/);
});
