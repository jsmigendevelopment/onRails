# The board

One page per project that the person can keep open instead of watching threads. `scripts/board.mjs` builds it. It needs no packages. Only `sync` (below) makes API calls, over REST.

**A local board refresh without a sheet** reads the first four sections in order: where the event store lives, its events, `sync`, then `render`. It stops at "On demand".

## Where it lives

- `~/.onrails/boards/<project>.md`, outside the repo. Never commit it or add it to `.gitignore`.
- `<project>.events.jsonl` next to it. It's append-only, so many threads can write at once.
- `<project>.uplink.jsonl` holds the project's deploy, acceptance and use events.
- `[board] dir = "<folder>"` in the profile moves these files, for example to a Google Drive folder you can open on your phone.
- `[board] sheet = "<Google Sheet URL>"` adds a Google Sheet copy that cloud threads can update (below).

## Events

Every agent that starts, opens a pull request, finishes or needs the person adds one event:

```bash
node .agents/skills/coordinate/scripts/board.mjs event started issue=12 title="Notes list" thread="builder-12"
```

| Type | Who adds it |
|---|---|
| `started` | `build`, when it begins an issue |
| `pr-opened` | `build`, with `issue=` and `pr=` |
| `review` | `pr-review`, `qa`, `pr-security`, with `pr=` and `verdict="..."` |
| `needs-you` | `notify.mjs` adds it for you when you use the `ask` skill |
| `decision` | the coordinator, when the person answers: `decision id=<ask id> issue=12` (Asks, below) |
| `merged` | the coordinator, after each merge |
| `closed` | `sync`, for a pull request closed without a merge |
| `resolved` | anyone, to withdraw an ask: `resolved id=<ask id>` clears the `needs-you` that has that id |
| `discrepancy` | `sync` only: the issue or pull request an ask points at closed |
| `finished` | `build`, when its run ends |
| `failed` | the coordinator, when it parks an issue |
| `fyi` | `notify.mjs --level fyi`, or anyone with a heads-up |

JSON works too: `event started '{"issue":12,"title":"Notes list"}'`. If the home folder can't be written (a cloud thread), the event is skipped. GitHub labels carry the news instead.

## Sync

`node .agents/skills/coordinate/scripts/board.mjs sync --repo <owner>/<repo>` reads the pull request and issue lists over REST (`gh api`) and adds the events a thread in another checkout never sent: `merged` for a pull request merged on GitHub (also one merged in the last day that no event knew), `closed` for one closed unmerged, and `discrepancy` once for each open ask whose linked issue or pull request is closed (the ask stays). It writes numbers and ids only, never a title from GitHub. Run it twice and the second run writes nothing.

## Render

After each sweep, save the lists you already fetched to the cache, then render. These are the sweep's own batched reads, not extra ones. The cache is the board's folder: the `board` path from `board.mjs path`, without its file name. Local mode reads these same files while GitHub is rate-limited (`references/local-mode.md`).

```bash
gh issue list --state open --limit 200 --json id,number,title,labels,url,updatedAt,createdAt,author,body,comments | node .agents/skills/ask/scripts/edit-data.mjs > <cache>/<project>-issues.json
gh pr list --state open --json id,number,title,author,url,headRefName,isCrossRepository,labels,isDraft,updatedAt,createdAt | node .agents/skills/ask/scripts/edit-data.mjs > <cache>/<project>-prs.json
gh pr list --state all --limit 100 --json id,number,title,author,url,headRefName,isCrossRepository,labels,isDraft,updatedAt,createdAt,state,mergedAt | node .agents/skills/ask/scripts/edit-data.mjs > <cache>/<project>-prs-all.json
gh issue list --state closed --limit 100 --search "sort:updated-desc" --json id,number,title,labels,url,updatedAt,createdAt,author,body,comments | node .agents/skills/ask/scripts/edit-data.mjs > <cache>/<project>-closed.json
git fetch origin --prune  # the orphan and ledger checks read each branch's last commit from local git
node .agents/skills/coordinate/scripts/board.mjs render --uplink-project <project> --github <cache>/<project>-issues.json --github <cache>/<project>-prs.json
node .agents/skills/coordinate/scripts/ledger.mjs check --project <project> --github <cache>/<project>-issues.json --github <cache>/<project>-closed.json --github <cache>/<project>-prs-all.json
```

The board and the orphan check read only the open lists. The ledger check (`coordinate` step 10, `scripts/ledger.mjs`, #1419) also needs `createdAt` on each pull request, or a `pr:` proof never holds; the merged pull requests in `<project>-prs-all.json` (decision 1535-1), or a builder row whose pull request merged between sweeps reads overdue and never closes; and the recently closed issues in `<project>-closed.json`, or a `comment:` or `receipt:` proof on an issue that has since closed is never seen. Every `ledger.mjs` call passes `--project <project>`, or each worktree gets its own ledger.

`edit-data.mjs` adds GitHub's edit data (`lastEditedAt` and `editor`) by node ID: gh's own JSON has none, and `trust.mjs` withholds a body without it, so such a record reads as outside. The issue read carries `comments`, so the orphan check (`scripts/orphans.mjs`) needs no read of its own. It and the board use the repository owner from the checkout's GitHub origin and the approved accounts from `trust.mjs`. A label records status. Issue bodies, claims and receipts count when their authors and any edits pass trust. The script sees each issue's first 100 comments only, and gh doesn't page further, so an issue with more misses its newest claim and receipts. Read them with `gh api --paginate repos/<owner>/<repo>/issues/<n>/comments`, put them in that issue's `comments` in `<cache>/<project>-issues.json` before the run and pipe the file through `edit-data.mjs` again (the script reads REST's `user`, `author_association` and `created_at`), or check its claim and receipts by hand. Treat a missing receipt on a partial thread as unresolved. `author` lets the script trust an unlabelled `Handoff ·` issue by one of the repo's people. `isCrossRepository` marks a fork's pull request: a fork's pull request on a `feat/<n>-...` branch still goes with issue <n> on the board, and only a same-repo pull request from a trusted author puts a claim in review. The board then shows:

- 🛑 **Needs you now** and ⏳ **Waiting on your decision:** local asks, plus any issue labelled `needs-human` (with `blocker`, it's "now"), plus each orphan in those comments: a stale claim, a claim on a branch it can't find (`unknown`), or a handoff with no `Got it ·` receipt past its "check by" time;
- 🔨 **Being built:** local `started`, plus issues labelled `status:in-progress` (cloud threads);
- 🔍 **In review:** open pull requests, matched to issues by the `feat/<issue>-` branch name;
- ✅ **Merged today** and ℹ️ **FYI:** these roll off after a day.

The presence status is at the top, and each section says when it was last updated.

## On demand

A local refresh stops here. Read on only for the section the task names:

- app status or Uplink events;
- what an ask line means or how one clears ("Asks");
- registering or dispatching work ("Launch ledger", "Operation keys");
- the profile has no `[board] sheet` line at all (the one-time offer), sets a sheet URL, or a sheet command (setup, rows) runs ("The Google Sheet");
- presence is read or written ("The Presence tab").

With `sheet = "off"` or no Sheets connector, `board.md` is the only copy.

## App status

Run `node .agents/skills/coordinate/scripts/board.mjs status --apps <app-list.json>`. Keep the app list outside the repository and use the same opaque IDs as the Uplink feed names. Include every app you want to see, even if it has no feed. The command prints JSON and reads local files only.

```json
[
  {
    "app": "example-app",
    "loopRunning": true,
    "merges": [{ "number": 42, "mergedAt": "2026-12-15T12:00:00Z", "maintenance": false }],
    "milestoneSteps": [{ "id": "build-export", "completedAt": "2026-12-15T12:00:00Z" }],
    "releaseTargets": [{ "outcomeId": "export-csv", "sha": "1234567890abcdef1234567890abcdef12345678" }]
  }
]
```

- **Alive** uses the observed loop state in `loopRunning`.
- **Advancing** means a milestone step finished since the oldest of the ten latest merges. With fewer merges, the command uses all reported steps. Use UTC timestamps. Give each step one ID and each merge its PR number.
- **Usable** means the app has release targets and each one is complete. The command reports each target's deployed SHA and whether its deployment is `missing`, `outdated`, or `current`. An unreadable or incomplete feed reports `unknown`.
- **Drift** flags ten recorded merges with at least seven marked as maintenance and no step completed in that window.

A merge closes the implementation work. A milestone remains open until you verify its outcome on the current deployed SHA. Record that verification with a fresh run ID using `node .agents/skills/coordinate/scripts/board.mjs uplink acceptance <outcome-id> <deployed-sha> <run-id> --deployed --project <project>`. A local acceptance run stays recorded as local proof. If the outcome changes revision, including a rollback, verify the new deployment.

## Uplink

Use the same project, outcome ID and full deployed SHA for all three events. Each command appends one JSON line to the local Uplink feed and prints it for the consumer. Use opaque IDs only. Keep names and personal data out. In the sweep, `--uplink-project` selects this feed while the board still reads local events from the checkout's log.

```bash
node .agents/skills/coordinate/scripts/board.mjs uplink deploy <outcome-id> <deployed-sha> --project <project>
node .agents/skills/coordinate/scripts/board.mjs uplink acceptance <outcome-id> <deployed-sha> <run-id> --project <project>
node .agents/skills/coordinate/scripts/board.mjs uplink use <outcome-id> <deployed-sha> <run-id> --project <project>
```

Record every acceptance run before collecting use. On each sweep, take new use IDs only from observed runs of that outcome. Never infer use from a merge, deploy or passing check. The writer emits nothing for a known acceptance ID, when the outcome and SHA lack an acceptance record, or when a damaged feed line could hide an acceptance ID.

Two distinct real runs on the deployed revision count as repeat use. After seven days without them, the board shows one blocker with the next check. Repeated sweeps refresh that line. It clears when repeat use arrives or a new revision starts its own seven days.

## Asks

- **The key is the ask ID** (`ask/scripts/request-id.mjs`, passed as `notify.mjs --id`). Two asks on one issue are two lines. The same ID at a higher revision replaces the question.
- **An ask clears only** on an answer (`event decision id=<ask id>`), a withdrawal (`event resolved id=<ask id>`) or a superseding decision, recorded the same way as an answer. The ID includes its revision: another revision's ID clears nothing.
- **Anything else keeps it open,** and its line says `⚠️ discrepancy: <what happened>. Still open`: a decision without its ID, a merge event, a merged GitHub row, a newer issue row without `needs-human`, or `sync` finding the linked issue or pull request closed. A decision that names one ask says nothing about its siblings.
- **No ask ID** (an event written before #1423, or added without `--id`): the line says `legacy, ambiguous` and shows a local `id`. Name that id to clear it.
- **`needs-human`:** keep the label while a sibling ask on the issue is open. A label that stays on after every ask is cleared shows as its own "labelled needs-human" line. It never reopens a cleared ask.

## Launch ledger

Reuse the pending row from the claim or the owner's message. For new work, register a row before claiming or dispatching:

```bash
node .agents/skills/coordinate/scripts/ledger.mjs add --project <project> job="<one line>" kind=builder|session|remote|agent where=visible|detached proof=<proof> check_by=<UTC time>
```

Use the board's project name and add `id=<the #1423 handoff ID>` when present so the row and the handoff share it. Proof can be `pr:<branch>`, `merge:<n>`, `receipt:<handoff ID>`, `commit:<branch>` or `file:<path>`. Dispatch with the full row ID and its current pending generation, initially 1. Dispatch authorises one launch and the row's evidence proves it ran. For Claude Code, pass that row and generation to `session-mode.mjs launch --project <project> --attempt <id> <generation> --link <issue or PR URL> -- claude <args>`. The launcher handles dispatch and records the permission mode.

After compaction or restart, honour the saved owner, restrictions, next check, proof and deadline. Check for running work before retrying a dispatched generation. With the owner's authorisation, run `node .agents/skills/coordinate/scripts/ledger.mjs retry <id> <generation> --project <project> --words "<owner's words>"`. Dispatch the returned generation against the original deadline and reuse its row.

For a detached start, probe immediately and again at the row's `alive_by` about five minutes later (`ledger.mjs check` covers it). Check that no first-run or trust prompt is waiting, the job made its first tool call, and its login still works. Report a stuck start in the same turn. For an authorised retry, take another route with the next generation (see [Try before you block](../ask/SKILL.md#try-before-you-block)).

Require its alive proof before reporting a start and its proof before reporting completion. Close a proved row with `node .agents/skills/coordinate/scripts/ledger.mjs close <id> --project <project>` and the same three `--github` arguments as Render's ledger check.

### Operation keys

A worker you can't see may still have started (#2321): a session queue can say "pending" and launch the job later, another coordinator's children don't show in your list, and a lost reply looks like no launch. So every launch gets one key, written before the launch call:

```bash
node .agents/skills/coordinate/scripts/launch-op.mjs open --project <project> --issue <n> --head <full head SHA> --generation <ledger generation> --role builder|reviewer|fixer --row <ledger ID> --dest <where it runs> --account <whose account>
```

- It prints `op-<issue>-<head>-g<generation>-<role>`. Put the key on the launch where the destination shows it: the cloud session's tag, the worktree's folder name, the brief's first line. Exit 1: that key, or another key for the same issue and role, is already open. Launch nothing; look it up.
- After the call, record the answer: `launch-op.mjs note <key> --outcome sent|refused --why "<one line>"`. Only a definite refusal is `refused`. A timeout or a lost reply is not an answer: record nothing.
- **An open key with no visible worker** (after compaction or a restart, or a key another coordinator opened): read the destination back yourself, then `launch-op.mjs lookup <key> --readback <file> --ledger <file> [--head <current head>]`. `--ledger` is `ledger.mjs list --json` saved to a file. The readback file is `{dest, account, scope, complete, status, at, items: [{key}]}`: every session or worktree carrying the key, from the account that launched it, `scope: "all"` only for a listing of the whole destination (not just your own children), `complete: true` only when every page was read, and `status` `ok`, `pending`, `timeout` or `error`.
- It prints one decision. Only exit 0 allows a launch, once:
  - `relaunch`: a definite not-started (a recorded refusal, or a full, settled readback from the right account and place with no match). Take the ledger's retry path for the next generation, and open a new key for it.
  - `running`: the destination shows the key, read on the account and destination that launched it. Watch it; launch nothing.
  - `hold`: the answer was pending, timed out, partial, from another account or destination, only your own children, or read within 10 minutes of the launch. Launch nothing; look again next sweep. A moved head or a later generation holds too until the original launch is settled: the key stays open and keeps the issue and role closed, so no replacement starts beside a start whose reply was lost.
  - `superseded` or `done`: the head moved or a later generation exists, and the original launch is settled (a recorded refusal, or a full, settled readback with no match); or the ledger row is closed. The key is closed; a new head gets its own key.

## The Google Sheet

When the profile sets `[board] sheet` and you have the Google Sheets connector, the board is also a sheet: one tab per project, plus an "All projects" tab. **This step is untested.** Check the first write by eye.

**No sheet yet?** On Full, don't offer: put the question in the next ℹ️ FYI, write nothing to the profile, and go on. Below Full, offer once: *"Want your board as a Google Sheet so you can see it from your phone and cloud threads can update it?"* On a yes, create a spreadsheet named "onRails board" and put its URL in the home profile under `[board] sheet`. On a no, write `sheet = "off"` there, so nobody asks again.

**Once per tab** (it isn't there yet), set it up and format it in one call:

```bash
node .agents/skills/coordinate/scripts/board.mjs sheet-setup --tabs "<existing project tabs, comma separated>" [--create-all]
```

- Add `--create-all` only if the sheet has no "All projects" tab yet.
- Send its `requests` array as one `spreadsheets.batchUpdate`.
- That gives you:
  - a frozen top line and header;
  - a colour per section in the Section and Status columns (red for needs you now, amber for waiting on a decision, blue for being built, purple for in review, green for merged today, grey for FYI);
  - light banding on the other columns;
  - column widths;
  - the "All projects" formula, which stacks every project tab, so no thread ever overwrites another's rows.

Formatting is never sent again.

**Every sweep,** write the values: one clear and one write.

```bash
node .agents/skills/coordinate/scripts/board.mjs rows --uplink-project <project> --github <cache>/<project>-issues.json --github <cache>/<project>-prs.json
```

1. It prints `clearRange`, `range`, `valueInputOption` and `values`.
2. Clear `clearRange` (`values.batchClear`).
3. Write `values` to `range` with `USER_ENTERED` (`values.update`). Row 1 is "Updated <time> · presence <status>". Row 2 is the header. Links are `HYPERLINK` formulas.

`rows` without `--github` reuses the last snapshot that `render` saw.

**Limits.** A sweep's 2 writes stay far under Sheets' 60 or so write requests a minute per user. Never write one row at a time in a loop.

**Who writes:**

- **The coordinator** (local or cloud) rewrites its project's tab after every sweep.
- **`back`** rewrites it once, when the person returns.
- **`ask`** in a thread that isn't the coordinator appends one row (`values.append`) instead of rewriting the tab. The next sweep replaces it.
- **Local threads without the connector** write only `board.md`. The next thread that has the connector syncs it.
- **Cloud threads without the home folder** rely on GitHub labels. The coordinator's render picks those up.

## The Presence tab

Presence is personal and covers every project, so it lives in one "Presence" tab of the `[board] sheet`, not per project. It is the only copy of `/afk` off the person's machine. Never put presence in a repo: no issue, file, commit or variable. Repos can be public.

| A | B | C | D | E | F |
|---|---|---|---|---|---|
| Status | Since (UTC) | Until (UTC) | May merge | Pings | Machine |
| `away`, `here` | when it was set | the hard stop, or blank | the `/afk` merge rule | the `/afk` ping rule | the machine label |

Nothing else goes in it: no note, project or name. It isn't a project tab, so leave it out of `sheet-setup --tabs`.

- **Write** (`afk`, `back`): run `node .agents/skills/afk/scripts/worklog.mjs presence sheet`. Write its `values` to its `range` (`values.update`, `RAW`). Create the tab first if it's missing. Can't write? Send an ℹ️ FYI (`notify.mjs --level fyi`) and carry on. It never blocks.
- **Read** (`coordinate`, `back`): read `Presence!A1:F2` (`values.get`), then run `worklog.mjs presence --shared '<the values as JSON>'`. It picks the local file or the sheet, whichever is newer, says which in `source`, and turns a stale away into `unknown`.
- **Stale:** an `away` past its Until, or set over 24 hours ago, counts as `unknown`. Follow normal rules, and mention it at `/back`.
- **No sheet set up:** there's no shared copy. A cloud session won't know about an `/afk` from another machine. Say so once, when it matters.
