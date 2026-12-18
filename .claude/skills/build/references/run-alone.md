# Run alone: claim, finish and hand on

Read this only when you build alone: the person started you, with no coordinator and no live thread above you. A builder the loop or the live thread launched never loads it: the claim is the coordinator's, and the finish is step 14's in-the-loop path.

## The claim (step 3)

The loop's local checks run only a branch a claim names. No claim on the issue names your branch? Comment one, exactly as `coordinate` step 3 writes it:

```
Claimed by <session> at <time> · branch <your branch>
```

One claim per issue: a claim that already names your branch is enough, so never comment a second.

## The finish (step 14)

1. **Give the try line:** what to open and what to do to see the change.
2. **Hands-on** automation (see "Automation level" in `docs/stack.md`)? Stop here and report: the branch, its checks and the try line. Open nothing more.
3. **Otherwise, keep the loop moving:** open `coordinate` and run it from here. It takes your branch, if you made one, through review and merge, and starts the next ready issue.
4. **The timer check:** `coordinate` arms a sweep timer only if `node .agents/skills/coordinate/scripts/timer.mjs should-arm` says none is live (exit 0). Exit 1 means one is live: arm nothing.
5. **Stop** only on a 🛑 blocker with nothing else that can move.

**Done when** the next ready issue has started, or you said why nothing can.

## Unclear issue (step 2)

You asked and stopped work on this issue? There's no branch of it to take on: open `coordinate` as in the finish, step 3, and start the next ready issue.
