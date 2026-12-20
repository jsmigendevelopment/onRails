# Run alone: claim, finish and hand on

Only for a builder the person started, with no coordinator or live thread above it. Launched by the loop or the live thread? Skip this: the coordinator claims; finish by step 14's in-the-loop path.

## The claim (step 3)

The loop's local checks run only a branch a claim names. None names yours? Comment one, as `coordinate` step 3 writes it:

```
Claimed by <session> at <time> · branch <your branch>
```

One already does? Then never comment a second.

## The finish (step 14)

1. **Give the try line:** what to open and do to see the change.
2. **Hands-on** automation ("Automation level" in `docs/stack.md`)? Stop here and report the branch, its checks and the try line. Open nothing more.
3. **Otherwise, keep the loop moving:** open `coordinate` and run it from here. It takes your branch, if any, through review and merge, and starts the next ready issue.
4. **The timer check:** `coordinate` arms a sweep timer only if `node .agents/skills/coordinate/scripts/timer.mjs should-arm` exits 0: none is live. Exit 1: one is live, arm nothing.
5. **Stop** only on a 🛑 blocker with nothing else that can move.

**Done when** the next ready issue has started, or you said why nothing can.

## Unclear issue (step 2)

You asked and stopped (build step 2)? No branch to take on: do the finish's step 3 to start the next ready issue.
