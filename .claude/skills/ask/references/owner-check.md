# A check only the person can run

Real hardware, an init system or a device the sandbox can't run: the person runs the check, once, at the end.

- **Ask last, once.** Only after every review pass is green and the head is checked on main merged in (`coordinate`, step 7).
- **Name the exact sha:** `Try <check> on <sha>`. The person runs it on that revision and no other.
- **A new commit makes the ask stale.** A fix or a main merge moves the head. Don't ask again until the head stops moving: one ask per settled head, never one per push.
- **Below Full:** one ⏳ decision (the main file's steps 0 to 6). The pull request waits for the result; other work goes on.
- **On Full:** nothing waits on it (decision 263-1). Merge on the agents' checks, and put the check, with the merged sha, in the next ℹ️ FYI. A failure the person reports is a bug issue.

## Example

Pull request #41 adds a systemd unit. The sandbox can't run `systemctl --user start app`.
1. Fix round 1 pushes `a1b2c3d` before the review is green: don't ask.
2. All passes green, step 7 merges main: head `e4f5a6b`, checks pass. Below Full, ask `Try systemctl --user start app on e4f5a6b`.
3. A late main merge moves the head to `0c9d8e7` first. The ask on `e4f5a6b` is stale. Wait until the head stops moving, then ask once on `0c9d8e7`.
