---
name: Slice
about: One step of a slice: the smallest change a person can try, built by one agent alone
title: "[pass N] <slice>: <what a user can do after this>"
---

## Goal

<!-- One or two sentences. What a user can do once this is merged. -->

## Try it

<!-- What the person does on the test site once this is merged, and what they see. One or two sentences.
     From the step's row in docs/pyramid.md. No try line, no issue: it's part of another step. -->

## Why

<!-- Link the vision, MVP or feedback this comes from. -->

## Decisions

<!-- Each choice this step needs, one line each, with where it was made: docs/<path>, library:<path>, or the dossier: line a research dossier ends with.
     A choice not made yet is "- <the decision> · open". The issue can't be status:ready until it's made.
     No choices? Leave the section empty or delete it: a small fix needs none. -->
- <the decision> · source: docs/decisions/<issue>-<n>.md

## Pyramid

- **Slice:** <!-- name --> · **Role:** core / support / insisted
- **Pass:** 1 / 2 / 3 · **Step:** <!-- its number in docs/pyramid.md -->

## Acceptance checks

<!-- Written before the build. One result each. The test that proves it has the ID in its title.
     auto  = becomes an automated test that the local gate runs on every pull request
     agent = needs judgement; a fresh agent checks it on the preview before merge
     Each auto check ends with a Proof line: the test or fixture, then "catches:" and the wrong build its assertion would catch.
     A check that keeps old behaviour names that behaviour, never only "existing tests pass".
     Unsure? Write [NEEDS CLARIFICATION: <question>]. The issue can't be status:ready until it's answered. -->
- [ ] `auto` AC-<issue>-1: WHEN  THEN 
  Proof — <test or fixture>; catches: <the wrong build it catches>. Example: Proof — a signed-out request in the route test; catches: a build that skips the session check returns 200, not 401.
- [ ] `auto` AC-<issue>-2: WHEN  THEN 
  Proof — 
- [ ] `agent` AC-<issue>-3: WHEN  THEN  <!-- the steps to click, and what you should see -->

**Keeps working:** <!-- One existing caller, command or screen that must still work after this change, and the test that shows it. -->

## Out of scope

<!-- The fence. Nearby things this issue must not do, the behaviour or files it must leave as they are, and linked issues that own the neighbouring work. -->
- 

## Dependencies

- **Blocks start:** # <!-- issues that must merge before this one can begin -->
- **Blocks merge:** # <!-- issues that must merge first, though this one can be built meanwhile -->
- **Already satisfied:** # <!-- issues this once needed that are merged -->

## Touches

- **Modules:** <!-- e.g. features/lists, features/auth -->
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
**Size:** <!-- the changed lines its pull request will have, not counting generated files, lockfiles and test fixtures, then the files or modules: "about 300 lines · features/lists, lib/money.ts". 1,000 or more: split it. The parent of a split: "Size: split into #<child>, #<child>". Only a change that can't be split, like a mechanical rename: "Size: exception: <reason>". -->
**Override:** <!-- Leave blank to use the routing table. -->

**Priority:** p0 / p1 / p2 / p3
**Skills:** `build`, <!-- up to two more, named exactly -->

**Docs:** <!-- comma-separated names from .agents/docs/README.md, when applicable -->
**Recipes:** <!-- the default libraries this needs, by recipe name: form, table, charts, markdown, highlight, virtual, hotkeys, start, router, query. Leave blank if none -->
