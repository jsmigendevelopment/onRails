---
name: Slice
about: One step of a slice: the smallest change a person can try, built by one agent alone
title: "[pass N] <slice>: <what a user can do after this>"
---

## Goal

<!-- One or two sentences: what a user can do once this is merged. -->

## Try it

<!-- One or two sentences: what the person does on the test site, and what they see. From the step's row in docs/pyramid.md. No try line, no issue: it's part of another step. -->

## Why

<!-- Link the vision, MVP or feedback this comes from. -->

## Public reproduction

<!-- Only for an issue filed in a public repo; a private one deletes this section. Steps a stranger runs on a fresh checkout, citing public links only.
     Impact: who it affects and how much. Cost: the size and any running cost. Before export: references/consistency.md, "Public drafts". -->

## Rollback

<!-- How to undo it once merged: a revert, a flag, or a data step. -->

## Decisions

<!-- One line per choice this step needs, with where it was made: docs/<path>, library:<path>, or the dossier: line a research dossier ends with.
     Not made yet: "- <the decision> · open", which blocks status:ready. No choices (a small fix)? Leave the section empty or delete it. -->
- <the decision> · source: docs/decisions/<issue>-<n>.md

## Pyramid

- **Slice:** <!-- name --> · **Role:** core / support / insisted
- **Pass:** 1 / 2 / 3 · **Step:** <!-- its number in docs/pyramid.md -->

## Acceptance checks

<!-- Written before the build. One result each. The test that proves it has the ID in its title.
     auto  = becomes an automated test that the local gate runs on every pull request; ends with a Proof line as below
     agent = needs judgement; a fresh agent checks it on the preview before merge
     A check that keeps old behaviour names that behaviour, never only "existing tests pass".
     Unsure? Write [NEEDS CLARIFICATION: <question>]; it blocks status:ready until answered. -->
- [ ] `auto` AC-<issue>-1: WHEN  THEN 
  Proof — <test or fixture>; catches: <the wrong build it catches>. Example: Proof — a signed-out request in the route test; catches: a build that skips the session check returns 200, not 401.
- [ ] `auto` AC-<issue>-2: WHEN  THEN 
  Proof — 
- [ ] `agent` AC-<issue>-3: WHEN  THEN  <!-- the steps to click, and what you should see -->

**Keeps working:** <!-- One existing caller, command or screen that must still work after this change, and the test that shows it. -->

## Boundary

<!-- Only for a change that crosses a cache, storage or API boundary, such as renaming a cache key. A text or copy edit deletes this section. -->
- **Caller:** <!-- who reads or writes across the boundary -->
- **Key owner:** <!-- the one file that builds the key or owns the contract -->
- **Failure result:** <!-- what the caller gets when the other side fails or misses -->
- **Retry:** <!-- what retries, how often, and what happens after the last try -->
- **Preserved state:** <!-- what stays readable across the change, and for how long -->

## Slices

<!-- Only for an issue built as several pull requests, one per slice. A one-PR change deletes this section.
     Each slice gets its own Fence line, naming only files on the Modules line, and its own check and Proof line. Never borrow another slice's. -->
- [ ] <slice 1>
- [ ] <slice 2>

### Slice 1: <what it changes>

Fence: <!-- the files this slice writes, each on the Modules line -->

- [ ] `auto` AC-<issue>-<n>: WHEN  THEN 
  Proof — <test or fixture>; catches: <the wrong build it catches>

### Slice 2: <what it changes>

Fence: <!-- the files this slice writes, each on the Modules line -->

- [ ] `auto` AC-<issue>-<n>: WHEN  THEN 
  Proof — <test or fixture>; catches: <the wrong build it catches>

## Out of scope

<!-- The fence: nearby things this issue must not do, behaviour or files it must leave as they are, and linked issues that own the neighbouring work. -->
- 

## Dependencies

<!-- Start as soon as the needed code merges. Each live, device or host proof is a separate last step. Nothing waits on it. -->
- **Kind:** code <!-- replace code with proof-only for that final observation -->
- **Blocks start:** # <!-- only code that must merge before this one can begin -->
- **Blocks merge:** # <!-- must merge first; this one can be built meanwhile -->
- **Already satisfied:** # <!-- once needed, now merged -->

## Touches

- **Modules:** <!-- every file any slice writes, the second writer of a shared file included, e.g. features/lists, features/auth -->
- **Decoupled:** yes / no <!-- if no, list the issues it may conflict with -->

## Risk flags

<!-- Tick any that apply. One tick puts the issue in the risky lane: security review plus the human gate below Full (on Full, an extra review). -->
- [ ] Auth or permissions
- [ ] Secrets or config
- [ ] Personal data
- [ ] Money
- [ ] Schema or migration
- [ ] New dependency
- [ ] API contract change

**Lane:** tiny / normal / risky

## Routing

**Complexity:** <!-- 1–10 · one-line reason. Aim for 4 or under. At 5 to 7, say why it can't be cut. Above 7: split it. The scale is in the issues skill. -->
**Size:** <!-- changed lines in its pull request, not counting generated files, lockfiles and test fixtures, then the files or modules: "about 300 lines · features/lists, lib/money.ts". 1,000 or more: split it. The parent of a split: "Size: split into #<child>, #<child>". Only a change that can't be split, like a mechanical rename: "Size: exception: <reason>". -->
**Override:** <!-- Leave blank to use the routing table. -->

**Priority:** p0 / p1 / p2 / p3
**Skills:** `build`, <!-- up to two more, named exactly -->

**Docs:** <!-- comma-separated names from .agents/docs/README.md, if any -->
**Recipes:** <!-- default libraries by recipe name, if any: form, table, charts, markdown, highlight, virtual, hotkeys, start, router, query -->
