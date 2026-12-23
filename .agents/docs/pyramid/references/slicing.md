# Slicing: how to cut a slice into steps

Load this when you cut a pass into steps, when a step won't pass the thin test, or when the plan checker fails.

Start each slice as soon as the code it needs has merged. Split each live, device or host proof into its own last step. Nothing waits on a proof. For example, build sending and receiving as soon as their code inputs land, then check delivery on a phone.

## The picture

One slice, "the shared list", in pass 1. Cut by layer (schema, API, screen) and nothing can be tried until the last step. Cut by what a person can do instead:

| # | Step | Try it | Size | Lines |
|---|---|---|---|---|
| 1 | See the list | Open /list: three seeded items show | 4 | about 450 lines |
| 2 | Add an item | Type "milk" and press Enter: it shows at the top | 3 | about 300 lines |
| 3 | Tick an item off | Click the box next to "milk": it's struck through | 2 | about 150 lines |
| 4 | See a flatmate's tick | Tick an item in a second browser: the first one shows it within 5 seconds | 3 | about 350 lines |

Each step still cuts through every layer, doing the least each needs: step 1 adds the table, a query, a route and a screen.

## The line estimate

Each step's Lines cell is its pull request's changed lines: added plus deleted, tests included, without generated files, lockfiles and test fixtures. Review sends big ones back far more often.

- **Estimate by layer.** List each layer's files and their rough lines, then add them up. Compare with the nearest merged pull request of the same kind.
- **Write one total** in the shape the issues check reads: `about 300 lines`, `250-400 lines` or `~0.6k loc`. A range counts at its top.
- **Aim for about 400.** At 1,000 or more, cut the step again with the ways below.
- **Only a change that can't be split** writes `exception: <reason>`: a mechanical rename, or a skeleton copying the stack pack's starter whole. Never "none" or "n/a".

## Seven ways to cut

Take them in order. Stop at the first one that gives steps of size 4 or under.

1. **By verb.** See, add, change and remove are four steps. "Manage items" is not one.
2. **By path.** The plainest way first. Sign in with Google is a step; sign in by email link is another.
3. **By rule.** No rule first, then one rule per step: "Add an item", then "No two items with the same name".
4. **By data.** One kind of data first: plain text items, then items with a quantity.
5. **By state.** The screen with data first, then its empty, error and loading states, each its own step when it's real work.
6. **By screen.** A plain form first. Drag to reorder after.
7. **Plain before nice.** Poll every 5 seconds before live push. A list before search and sort.

**Each pass cuts differently.** Pass 1: each verb's plainest path. Pass 2: rules, kinds of data and states. Pass 3: the nice versions, speed and polish.

## Still too big? The hamburger

1. Write the step's actions in order as a burger's layers: *pick a file → send it → store it → show it.*
2. Under each layer, list three or four ways, crude to good: *paste a link / pick one file / drag in many files.*
3. Take the crudest working way in each layer. That bite through the whole burger is the step.
4. Each better way is a later step, often in a later pass.

## What isn't a step

- **A layer:** "the schema", "the API", "the components".
- **Set-up with nothing to see.** It rides in the first step that shows something. Slice 0 is the exception: its try line is "it runs locally, then the test URL loads".
- **Tests or a refactor on their own.** Every step brings its own tests. Cleanup goes at the pass gate.
- **"Look into X."** An open question goes to `research`.

## When the checker fails

| It says | Do this |
|---|---|
| "is a layer, not a step" | Name it after what a person does; cut through screen, logic and data in one step. |
| "has no try line", "a developer's check" | Write what the person does on the test site and sees. Nothing to see? Fold it into the next step that shows something. |
| "size N is above 4 with no reason", "steps are above size 4" | Cut with the seven ways, biggest steps first (no more than one step in three may be big). Truly can't be cut? Write why after the number. |
| "the line estimate is N lines, 1,000 or more" | Cut with the seven ways; a big estimate often hides a second verb, rule or state. Each new step gets its own estimate. |
| "has no line estimate", "no Lines column", "fails the issue's Size check" | Add the Lines column after Size, one total per step ("The line estimate"). |
| "N steps for M slices" | You listed slices. Cut each slice by verb, then by path. |
| "pass 1 has no step for the slice" | Pass 1 runs through every slice. Add that slice's plainest path. |
| "splits an issue" | A step isn't an issue yet. Cut it into two or more steps in the table. |

## Thin enough? The numbers

**Before the build,** estimates from the checker's last line: 2 or more steps per slice; a median size of 3 or under, nothing above 4 without a reason; every line estimate under 1,000, most about 400 or fewer; more than one step that can start once slice 0 is in, so builders work side by side.

**After the build,** measured flow from `node .agents/skills/coordinate/scripts/flow.mjs` at the gate: a median pull request of about 200 changed lines or fewer; most steps through review in one round; hours from pull request to merge, not days; no long stretch with nothing merged while the loop ran.

Off on the second list? Cut the next pass thinner.

---

The cuts draw on Mike Cohn's SPIDR, Richard Lawrence's story-splitting patterns and Gojko Adzic's hamburger method. The thin test draws on Bill Wake's INVEST. Sources and dates: `research/agile-flow.md` in the kit.
