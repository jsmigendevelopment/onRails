# Selection example: how to represent a failed operation (Go)

A reading example for a returning worker who has already loaded the build entry and knows the Go guide's "Find a rule" lookup. It is a replay estimate, never live evidence, and it changes no required read.

**Task.** A handler must return a service failure. Find the existing mapping and response rules.

**Answer.** Inside the service, a failure is an error value. An expected one is an `apperror.Error` with a `Code` from the one list (`validation`, `unauthenticated`, `forbidden`, `not_found`, `conflict`, `too_large`, `rate_limited`, `internal`, `unavailable`) and a `Message` that says what happened and what to do next. Anything else is wrapped with `fmt.Errorf("...: %w", err)`, checked with `errors.Is` or `errors.As`, and never dropped. The handler returns it. The boundary (the error middleware, or the job runner) logs it once and maps it, an unknown error becoming `internal`. That is the internal side. The public side is one envelope, `{"ok": false, "error": {"code", "message", "requestId", "fields"?}}`, set once in huma's `NewError` hook. An unexpected error reaches the caller as a short message and the request ID only: no stack, SQL or internal name.

**Source.** `build/references/app-conventions-go.md` in both skill mirrors (`.agents/skills` and `.claude/skills`), from the heading `## 5. One error system from day one` to the line before the next `## ` heading. The passage keeps the section's conditions and stop rules ("never a one-off string", "No stack, SQL or internal name reaches the caller", "Never `_ = err`", "Logged once, at the boundary"), its code example and its **Why** line. It leaves out the guide's intro, the lookup and every other section, logging (rule 13) and OpenAPI (rule 15) included.

**Replay.** `selection.mjs` finds the passage by that heading in the current file, writes two structured synthetic Read calls (the bounded passage read, and one whole-file read as the control) and prices both with `scripts/lean/read-lines.mjs`. Byte counts come from the current files at run time:

```sh
node scripts/lean/examples/selection-go-error/selection.mjs          # table
node scripts/lean/examples/selection-go-error/selection.mjs --json   # numbers
```

Test: `node --test cli/test/lean-selection-go-error.test.mjs`.
