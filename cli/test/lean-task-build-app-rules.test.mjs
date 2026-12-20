import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// #3051 slice 1: a filter that should survive refresh. build's step 7 sends application code to
// build/references/app-rules.md and says to follow every rule in it, so the caller still reads the whole file:
// the saving is in its wording. A shorter file must not lose the branch between local state and typed search
// params, the UI layer and loading rules beside it, or any other rule the caller names.
const SOURCE = ".agents/skills/build/references/app-rules.md";
const COPY = ".claude/skills/build/references/app-rules.md";
const CALLER = ".agents/skills/build/SKILL.md";
const url = (p) => new URL(`../../${p}`, import.meta.url);
const read = (p) => readFileSync(url(p), "utf8");
// The whole file on 42d8d9313 (and on aimain eada98c9), which every app-code build read.
const BEFORE_BYTES = 3972;

const text = read(SOURCE);
const rule = (label) => text.split("\n").find((l) => l.startsWith(`- **${label}`)) ?? "";

test("AC-1913011-1: WHEN a filter should survive refresh THEN the caller reaches the whole file and its State rule picks typed search params over local state", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  for (const caller of [CALLER, CALLER.replace(".agents", ".claude")]) {
    const skill = read(caller);
    const section = skill.slice(skill.indexOf("\n## App rules\n"), skill.indexOf("\n## Never"));
    // A filter lives in a route or screen: application code, so the caller loads the file and every rule in it.
    assert.match(section, /\*\*Application code in scope\*\* \(a route, screen, component[^)]*\)[^?]*\? Read \[`references\/app-rules\.md`\]\(references\/app-rules\.md\)[^.]*, and follow every rule in it: state, UI layers, loading and error states,/, `${caller} sends a screen change to every app rule`);
  }
  assert.match(text, /^Load this at step 7 when application code is in scope: a route, screen, component,/m);
  assert.match(text, /A mixed change \(kit prose beside application code\) loads this file too/);
  // The branch: local by default, refresh-safe or shareable state (a filter) in typed search params.
  const state = rule("State:");
  const local = state.indexOf("local `useState` or `useReducer` by default.");
  const search = state.indexOf("Anything shareable or refresh-safe (filters, tabs, the selected item, the page) in typed search params.");
  assert.ok(local >= 0, "State keeps local useState or useReducer as the default");
  assert.ok(search > local, "State then sends filters that survive refresh to typed search params");
  for (const s of ["Zustand only for complex shared client state.", "Server data in TanStack Query, never copied to a store.",
    "Forms in TanStack Form, tables in TanStack Table.", "No props through more than two levels."]) {
    assert.ok(state.includes(s), `State keeps: ${s}`);
  }
});

test("AC-1913011-1: WHEN the filtered view loads THEN the UI layer and loading rules stay beside the State rule", () => {
  const ui = rule("UI layers:");
  for (const s of ["the route prefetches and passes params", "the view is static layout and never fetches",
    "each section is `Suspense` > error boundary > content", "components are presentational"]) {
    assert.ok(ui.includes(s), `UI layers keeps: ${s}`);
  }
  const loading = rule("Loading, empty and error states");
  for (const s of ["for every dynamic area.", "Skeletons match the real layout's shape and size.",
    "`ErrorState`: icon, title, the code's message, a next action, the reference ID.",
    "`EmptyState`: icon or illustration, a sentence, the primary action.",
    "Never a bare \"Error\", a raw `error.message` or a grey box.", "Queries in parallel."]) {
    assert.ok(loading.includes(s), `Loading keeps: ${s}`);
  }
  // Every rule the caller names is still there, in order, and the conventions guides still resolve.
  const labels = ["Rule of three:", "State:", "UI layers:", "Loading, empty and error states", "Errors:", "Logs:", "API:",
    "Money:", "Time:", "Database:", "Env:", "Access:", "Text and events:"];
  assert.deepEqual(text.split("\n").filter((l) => l.startsWith("- **")).map((l) => labels.find((x) => l.startsWith(`- **${x}`))), labels);
  for (const [, href] of text.matchAll(/\]\(([^)#]+)\)/g)) {
    assert.ok(existsSync(new URL(href, url(SOURCE))), `${SOURCE} links ${href}, which exists`);
  }
  assert.match(text, /\[`app-conventions\.md`\]\(app-conventions\.md\) for a TypeScript backend or a static site, \[`app-conventions-go\.md`\]\(app-conventions-go\.md\) for Go\. Rule numbers match in both\./);
});

test("AC-1913011-2 support: WHEN replaying the filter change THEN the whole file the caller requires is fewer UTF-8 bytes than before", () => {
  const now = Buffer.byteLength(text, "utf8");
  assert.ok(now < BEFORE_BYTES, `app-rules.md reads ${now} B, under ${BEFORE_BYTES} B`);
});
