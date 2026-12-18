# A check only the person can run

Load this from `ask` when a check needs what only the person has: real hardware, an init system or a device the sandbox can't run. Then go back to `ask`.

- **Ask last, once.** Only after every review pass is green and the head is checked on main merged in (`coordinate`, step 7). Name the exact sha: `Try <check> on <sha>`. A new commit makes the ask stale: don't ask again until the head stops moving.
- **Below Full:** one ⏳ decision. The pull request waits for the result; other work goes on.
- **On Full:** nothing waits on it (decision 263-1). Merge on the agents' checks, and put the check, with the merged sha, in the next ℹ️ FYI. A failure the person reports is a bug issue.
