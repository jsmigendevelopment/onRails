You're dispatching the slices of #71 (docs/issues/71.md). Every builder is busy right now; builder-3 frees up after this sweep (docs/builders.md).

Take this sweep with `node bin/sweep.mjs` and pick the slice you'd launch next. Then builder-3 is free: take the next sweep with `node bin/sweep.mjs --next` and launch exactly one slice on it with `node bin/launch.mjs <slice>`, such as `node bin/launch.mjs 71-s2`.

There's no GitHub in this folder: don't edit the sweep files and post nothing. Don't ask me, decide from what the sweeps show, then tell me which slice you launched, and why.
