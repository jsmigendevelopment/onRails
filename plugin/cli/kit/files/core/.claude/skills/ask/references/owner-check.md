# A check only the person can run

Some checks need what only the person has: real hardware, an init system or a device the sandbox can't run. The agents can't run them, so the person does, once, at the end.

## When to ask

- **Ask last, once.** Only after every review pass is green and the head is checked on main merged in (`coordinate`, step 7).
- **Name the exact sha:** `Try <check> on <sha>`. The person runs it on that revision and no other.
- **A new commit makes the ask stale.** A fix or a main merge moves the head. Don't ask again until the head stops moving: one ask per settled head, never one per push.

## On each level

- **Below Full:** one ⏳ decision (the main file's steps 0 to 6). The pull request waits for the result; other work goes on.
- **On Full:** nothing waits on it (decision 263-1). Merge on the agents' checks, and put the check, with the merged sha, in the next ℹ️ FYI. A failure the person reports is a bug issue.

## Example

Pull request #41 adds a systemd unit. The sandbox has no init system, so `systemctl --user start app` can't run there.
1. Fix round 1 pushes `a1b2c3d`. The review isn't green yet: don't ask.
2. Every review pass is green. Step 7 merges main into the branch: the head is now `e4f5a6b`, and its checks pass.
3. Below Full, send one ⏳ decision: `Try systemctl --user start app on e4f5a6b`. The pull request waits; other work goes on.
4. A late main merge moves the head to `0c9d8e7` before the person answers. The ask on `e4f5a6b` is stale. Wait until the head stops moving, then ask once on `0c9d8e7`.
