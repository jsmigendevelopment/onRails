# Accounts: a fixed split by job or project

Some people have more than one subscription account: work and personal, or a client's account for the client's project. The person sets which projects and jobs each account owns, and the split stays fixed.

Already have a configured account label? Read "The rule", "Which account owns a job" and "A job for another account", then stop at the end-of-path line. Setting up accounts reads on: "Ask once", "Sign each one in" and "Write the profile".

## The rule

- **Never rotate accounts.** Never spread, balance or move work between subscription accounts. Never fall back to another account.
- **Each app has a home account,** and its jobs run there. The one exception the person set: Codex-able work (non-security builds) may go to ChatGPT, when the person uses Codex. Never to a second Claude account.
- **Why:** providers' terms can treat moving work between accounts as account rotation. A suspended account stops everything.

## Which account owns a job

- An account owns a job when the project is in its `projects` and the job in its `jobs` (`"*"` matches any). A project named outright beats `"*"`.
- Nothing matches: the account this session runs on.
- Two match equally: below Full, ask the person (a ⏳ decision). On Full, take the one listed first in `[accounts]`, record it as "AI pick, not reviewed" and put it in the FYI.
- **This session's account:** the one whose `config_dir` matches `CLAUDE_CONFIG_DIR` or `CODEX_HOME` (unset means `~/.claude` or `~/.codex`). A cloud session runs on the account named in its brief. Not sure? Ask once.

## A job for another account

Don't run it here. Write a ready-to-paste prompt for that account's session, put it in the message (and on the board as an ℹ️ FYI), and keep going with this account's work:

```text
For <label> (<tool>) · <job> · <project>
Cloud:  CLAUDE_CONFIG_DIR=<config_dir> claude --cloud "<the brief>"
Local:  CLAUDE_CONFIG_DIR=<config_dir> claude "<the brief>"
The brief: This session runs on the <label> account. <the job's normal brief: issue, branch, skills to use>.
```

Codex: local `CODEX_HOME=<config_dir> codex "<the brief>"`; cloud (experimental) `CODEX_HOME=<config_dir> codex cloud exec --env <env id> "<the brief>"`. Show the cloud line first when `[sessions] prefer = "cloud"` and the job can run in the cloud (`routing`, "Where a job runs"). `claude --cloud` starts on the account that folder is signed in to, for the current repo.

**End of the assigned-account path.** Setting up accounts reads on.

## Ask once

`/idea` asks while the wireframes draw; `/join` asks once, with the keys. `[accounts]` already filled in? Confirm it in one line instead. Ask in plain words:
1. *"Do you use more than one Claude or Codex account, like a work one and a personal one?"* Recommend: no, unless the jobs are really separate.
2. *"Which projects belong to each? This one?"*
3. *"Any jobs that always run on one account, like the overnight loop or the builders?"* The job names are in `routing` under "Where a job runs".

No other accounts? Leave `[accounts]` empty and stop. Every job runs on the account you're signed in with.

## Sign each one in

One "Setup step for you" (the `ask` skill) per account, each with its own config folder so both stay signed in. The person runs these in their own terminal. Never sign in for them, and never open the folder's credential files.

**Claude Code** (verified against `claude auth --help` 2.1.331 and code.claude.com/docs/en/authentication, "Log in with multiple accounts", 2026-11-24):

```text
Setup step for you · sign in <label> to Claude Code · about 3 minutes

1. In your own terminal, run:
   CLAUDE_CONFIG_DIR=~/.claude-<key> claude auth login
2. Sign in with the <label> account in the browser that opens.
   No browser opened? Press c to copy the link and open it yourself.
   The page shows a code? Paste it at "Paste code here if prompted".
3. Add this line to ~/.bashrc or ~/.zshrc, then open a new terminal:
   alias claude-<key>='CLAUDE_CONFIG_DIR=~/.claude-<key> claude'
4. Want /or: commands there too? Run claude-<key> plugin marketplace add jsmigendevelopment/onRails,
   then claude-<key> plugin install core@onrails --scope user. The repo's own skills work either way.

When it worked: CLAUDE_CONFIG_DIR=~/.claude-<key> claude auth status --text names the <label> account.
Stuck? It shows your usual account: the CLAUDE_CONFIG_DIR= part was missing from that line.
```

- Each folder keeps its own settings, history, plugins and login, and starts empty.
- Claude Code has no device-code sign-in; with no browser, step 2's copied link and code do it.
- `claude setup-token` makes a one-year token for a headless server run (never GitHub Actions). It is a secret: only through the `secrets` checklist, never chat. Sign-in doesn't need it.
- Windows PowerShell: `$env:CLAUDE_CONFIG_DIR="$HOME\.claude-<key>"; claude auth login`.

**Codex** (verified against `codex login --help` 0.171.0 and the openai/codex source, 2026-11-24):

```text
Setup step for you · sign in <label> to Codex · about 3 minutes

1. In your own terminal, run:
   mkdir -p ~/.codex-<key>
   CODEX_HOME=~/.codex-<key> codex login
2. Sign in with the <label> account in the browser that opens.
   No browser on this machine? Add --device-auth to that line, open the link on any device and type the code it shows.
3. Add this line to ~/.bashrc or ~/.zshrc, then open a new terminal:
   alias codex-<key>='CODEX_HOME=~/.codex-<key> codex'

When it worked: CODEX_HOME=~/.codex-<key> codex login status says you're logged in.
Stuck? "CODEX_HOME points to ... does not exist": run the mkdir line first.
```

## Write the profile

Write one table per account to `[accounts]` in `docs/profile.toml`, and in `~/.onrails/profile.toml` if the person keeps one. Then a `docs/decisions.md` row: *"Accounts: <label> owns <projects/jobs>; fixed."* `npx onrails accounts` lists them; `npx onrails doctor` checks each folder exists.
