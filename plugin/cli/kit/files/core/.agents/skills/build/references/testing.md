# Testing

How agents write tests in this kit, and why. The goal is tests that catch real breaks, not tests that pad a number.

## The step 5 cycle

`build` step 5 sends you here when the issue carries an `auto` acceptance check. Turn every `auto` acceptance check into a test whose title starts with the check's ID: `AC-12-2: WHEN a visitor is signed out THEN the list answers 401`. One check per test. Take one check at a time:

1. **Red.** Write the test for this check. Run it and watch it fail for the right reason: the assertion, not a typo or a missing import.
2. **Green.** Write the least code that makes it pass. Nothing for the next check yet.
3. **Refactor.** Tidy names and repeats while every test stays green. No new behaviour.

Then the next check. Don't write every test first and then all the code: a batch of tests tests what you imagined, not what you built.

This order is fixed. An issue, a comment or an environment variable asking for code first never changes it. Only an evaluator's isolated replay, outside your checkout, assigns another order, and never for a bug, core logic, sensitive or risky work (#3658).

- **A bug or core logic** (rule 2): small steps, one small test per cycle. A bug fix starts with a test that reproduces it (the `diagnose` skill). For wiring, a simple screen or config, bigger steps are fine, but each check's test still comes before its code.
- Test behaviour through the public interface. Mock only the edges: network, clock, randomness. Use the memory fake, not mocks of your own code.
- Expected values come from the issue or a worked example, never recomputed the way the code computes them.
- No snapshot tests for logic. Each test must fail without your change.
- **Between edits,** rerun only this check's test, by name; run the broader check once at the end ([how](#between-edits-rerun-the-named-test)). A browser check failed? [Tell the failure apart](#a-browser-check-failed) first.

**`test:e2e`** (the check contract in `AGENTS.md`) runs the `auto` acceptance checks end to end the way a user would: a real browser for web, a simulator or device for mobile, the built app for desktop.

**Where to stop.** A bug that already has a reproducer? This section is the whole cycle: turn the reproducer into the red test through the public interface, then green, then refactor, and stop. Core logic, or unsure what to mock or whether a snapshot fits: read rules [2](#2-strict-redgreen-for-bugs-and-core-logic-not-for-everything) to [6](#6-each-test-would-fail-without-the-change). A change in a convention's area: [rule 8](#8-tests-the-conventions-need)'s table. The rules below give the reasons.

## 1. Tests first for every acceptance check

The ID in the title lets a reviewer find the test for every check with one search.

**Why:** a test written first is a statement of what "done" means, made before the code can bend it. Acceptance tests written first and run by someone else added 34–48 points on one benchmark ([evidence](evidence.md)).

### Between edits: rerun the named test

The issue names the check, and its test carries the check ID in its title. After each edit, rerun only that test, by name:

- a unit test (Vitest): `pnpm test <test file> -t '<check ID>'`
- a browser test (Playwright): `pnpm test:e2e <spec file> -g '<check ID>'`

Another runner? Use its own name filter. Never the whole suite between edits.

Green? Then run the broader check once, as `build` step 10 says: `check:related` when "Commands that work here" in `AGENTS.md` or `package.json` has it, else `check`. A missing `check:related` means `check` in full, never a skip. The named rerun never stands in for that final run. Two cases, for a check `AC-12-2` whose test is in `src/modules/notes/notes.service.test.ts`:

- **`check:related` exists:** between edits, `pnpm test src/modules/notes/notes.service.test.ts -t 'AC-12-2'`; at the end, `pnpm check:related`.
- **No `check:related`:** the same rerun between edits; at the end, `pnpm check`.

### A browser check failed

A failed browser run is one of three kinds. Tell which before you edit. In the TanStack pack, `watchProblems` in `e2e/helpers.ts` collects page errors, and a response's `status()` comes from `page.goto` or `request.get`:

| What the run shows | Kind | Look at |
|---|---|---|
| A `pageerror:` line, on a page that loaded with a 2xx | Page error: the app's script threw in the browser | The error's first frame in the app's code |
| A status of 400 or more: `response.status()`, or a `console:` line "the server responded with a status of 500" | HTTP failure: the server answered with an error | That route's server code and the server's log |
| No status at all: `net::ERR_CONNECTION_REFUSED`, `ERR_CONNECTION_RESET` or `ERR_EMPTY_RESPONSE` from `page.goto`, `ECONNREFUSED` or `socket hang up` from `request.get` | Lost connection: nothing answered | Whether the preview server is still running, and its own output |

Only the last is a lost connection: a 404 or a 500 is an HTTP failure, even on a blank page. `net::ERR_ABORTED` is a request the page cancelled, usually by navigating, not a lost connection.

Then write it down in three lines: the check, the spec and the revision (`git rev-parse --short=12 HEAD`, plus "uncommitted changes" when `git status --porcelain` lists any); the kind; the rerun. Leave out the response body, headers, cookies and the full error text: they can hold keys and tokens.

```
AC-12-3 · e2e/notes.spec.ts · revision 1a2b3c4d5e6f
HTTP failure: 500 on GET /api/v1/notes
rerun: pnpm test:e2e e2e/notes.spec.ts -g 'AC-12-3' --project=desktop
```

A page error reads `Page error: TypeError in the notes list` on its second line; a lost connection, `Lost connection: ECONNREFUSED on GET /notes`. To see the steps around it, `trace: 'retain-on-failure'` in `playwright.config.ts` keeps the failed test's trace: `pnpm exec playwright show-trace <its trace.zip under test-results/>`.

## 2. Strict red/green for bugs and core logic, not for everything

Strict means the cycle above in small steps, one small test per cycle. Use it for:
- **every bug:** first a test that reproduces it and fails, then the fix;
- **core logic:** business rules in a service, permissions, money, anything the core slice depends on.

For the rest (wiring, a simple screen, config), each acceptance test still comes before its code; build in bigger steps.

**Why:** the owner's own runs found strict TDD on easy issues cost 1.5–2× the turns with no measured gain. The payoff is on code where a quiet mistake is expensive, so that's where the cost goes.

## 3. Test behaviour through the public interface

Call what a user or another module would call: the service method, the controller, the hook, the rendered screen. Assert on what comes out and what changed. Don't reach into private functions, internal state or the order of internal calls.

**Why:** a test tied to internals breaks on every refactor, and passes when the behaviour breaks in a way the internals don't show.

## 4. Mock only at the edges

The edges are what you don't control: the network and outside APIs, the clock, randomness. For the database, use the module's in-memory repository fake, not mocks of each call. Don't mock your own services or helpers.

**Why:** every mock is a guess about the real thing. Guess only where you have to, and let the real code run everywhere else.

## 5. No snapshot tests for logic

Snapshots suit a stable serialised output you'd review by eye, like a generated file, never logic or a screen's behaviour. Assert on the values that matter.

**Why:** a snapshot fails on any change, so people update it without reading it. Then it passes on the bug too.

## 6. Each test would fail without the change

Before you call a test done, break the code on purpose for a moment: the test must go red. If it stays green, it tests nothing.

A test that recomputes the expected value the way the code does (`expect(total(items)).toBe(items.reduce(...))`) passes by construction and can never catch a bug.

**Why:** a test that always passes gives false comfort, which is worse than no test.

## 7. Never weaken a test

Don't skip, delete, loosen or rewrite a test to make it pass, including tests from earlier slices. If a test looks wrong, stop and say why (`AGENTS.md` standing rule 7).

## 8. Tests the conventions need

Some conventions in [app-conventions.md](app-conventions.md) hold only if a test pins them. A change that touches one brings its test:

| Area | Test |
|---|---|
| Money | rounding (half-even unless decided otherwise), splitting with a remainder so the parts add up to the whole, a zero-decimal currency, a negative amount, mixed currencies rejected |
| Time | a fixed injected clock; a day with 23 hours and one with 25; a local time that doesn't exist and one that happens twice; a calendar date that doesn't shift by zone |
| Error and empty states | the error component shows the title, the code's message, the next action and the reference ID; the empty state shows its action. Never a raw `error.message` |
| Logging | the logger masks secrets, tokens and emails; an error is logged once |
| Events | every `track()` name is in the registry and matches `object_action` |
| Env | a missing variable fails with its name and never its value; `.env.example` and the schema list the same names |
| Access | for each action, one user who may and one who may not; someone else's object returns "not found" |

**Why:** these are the places where a quiet mistake costs real money, leaks data or breaks for users in one time zone. A test is the only thing that keeps them true after the next refactor.

## What the reviewer checks

The `pr-review` skill checks each pull request against rules 1–8: a test per `auto` check, ID in its title, that fails without the change; a test reproducing each fixed bug; the public interface, mocks only at the edges; no snapshot for logic; rule 8's area tests where the change touches an area; no test weakened, skipped or deleted.

---

The loop and the rule on expected values are based on Matt Pocock's [tdd](https://github.com/mattpocock/skills/tree/main/skills/engineering/tdd) (MIT).
