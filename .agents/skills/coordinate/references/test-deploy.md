# Deploy main to test

Load this from `coordinate` step 8, after a merge, when main goes to the test host. Test only: never production, and never from a workflow. Then go back to step 8 and check main.

1. **Deploy.** In your own checkout of main, `git pull --ff-only`, then run the stack pack's deploy script (`pnpm deploy:test` on the web pack: it deploys only a clean checkout at `origin/main`, smoke-tests it and rolls back on a failure). A pack with no deploy script: its `PACK.md` names the command.
2. **A failed deploy is a bug issue.** Open one, as for any bug.
3. **Smoke check.** Then start a fresh agent with "**Use the `qa` skill, smoke mode.**" If it fails, open a bug issue.
4. **Uplink:** For each outcome in a successful deploy record, run `node .agents/skills/coordinate/scripts/board.mjs uplink deploy <outcome-id> <deployed-sha> --project <project>`. Take the full SHA from that deploy, even if main has moved. Record the acceptance run ID as soon as it is assigned (`../board.md`, "Uplink"). Skip failed or rolled-back deploys.
