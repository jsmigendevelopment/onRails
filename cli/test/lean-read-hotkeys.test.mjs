import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3038 slice 5: hotkeys.md puts each kit rule right after the "Done when" check it serves, so the shortcut scope
// decisions and their input and dialog checks are read together once. A shorter read must not lose a rule, a check or
// a destination.
const SOURCE = ".agents/skills/stack-tanstack-start/references/tanstack/hotkeys.md";
const COPY = ".claude/skills/stack-tanstack-start/references/tanstack/hotkeys.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file at f5881ead8b01, before the cut.
const BEFORE_BYTES = 2905;
const DONE = "\n## Done when\n";

const text = read(SOURCE);
const cut = text.indexOf(DONE);
const done = text.slice(cut);
// One checklist item, whole line: the check followed by its rule.
const item = (check) => done.split("\n").find((l) => l.startsWith(`- [ ] ${check}`)) ?? "";

test("AC-hotkeys-1: WHEN a shortcut is on a page with a dialog THEN field exclusion, dialog priority, visible alternatives and platform labels sit with their checks", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "hotkeys.md has a Done when section");
  assert.equal(text.indexOf(DONE, cut + 1), -1, "only one Done when section");
  assert.ok(Buffer.byteLength(text, "utf8") < BEFORE_BYTES, `the whole recipe is under ${BEFORE_BYTES} B`);
  assert.ok(!text.includes("## The kit's rules on top"), "no separate rules section to read apart from the checks");

  // Field exclusion: the check and the ignoreInputs rule on one item.
  const field = item("Typing in a field never fires a page shortcut (an e2e test).");
  assert.match(field, /\*\*Don't fight the platform:\*\* keep the default `ignoreInputs: 'auto'`/);
  assert.match(field, /\(in a field, single keys and `Shift`\/`Alt` chords don't fire; `Mod` chords and `Escape` do\)/);

  // Dialog priority: the check and the exclusive scope.
  const dialog = item("An open dialog blocks the page's shortcuts (an e2e test).");
  assert.match(dialog, /`HotkeysProvider` has a scope and `exclusive`/);

  // Visible alternatives: the check and the rule, plus the reserved keys.
  const alt = item("Each shortcut has an e2e test (press it, see the effect) and a visible alternative.");
  assert.match(alt, /\*\*Every shortcut has a visible alternative\*\* \(a button or menu item\)\. A shortcut is never the only way\./);
  assert.match(alt, /Nothing on browser or screen-reader keys\./);

  // Platform labels: the cheat sheet check, the one-place rule and Mod.
  const sheet = item("The cheat sheet lists every app shortcut with platform-correct labels and is axe clean.");
  assert.match(sheet, /\*\*One place for app shortcuts:\*\* `defineAppHotkeys` in one file, the `useAppHotkeyList` cheat sheet opened with `\?`, and `formatForDisplay` labels wherever a shortcut shows\./);
  assert.match(sheet, /`Mod`, not `Ctrl` or `Cmd`\./);
});

test("AC-hotkeys-1: WHEN the rules are grouped THEN the version check keeps its rule, rebinding survives and no check is lost", () => {
  const pin = item("The version is pinned exactly and marked young in `docs/stack.md`.");
  assert.match(pin, /\*\*Young \(0\.x\):\*\* any minor release can break\./);
  assert.match(pin, /`pnpm add -E`/);
  assert.match(pin, /read the changelog/);
  assert.match(pin, /check the API names again/);
  assert.match(pin, /keep Dependabot from auto-merging it \(the `dependencies` skill\)/);

  assert.equal((done.match(/^- \[ \] /gm) ?? []).length, 5, "the five Done when checks, no more, no fewer");
  assert.match(done, /\*\*Rebinding\*\*[^\n]*a personal setting \(local storage, or the server if it must follow the person\), validated on load\. `onReject` says why a conflict was refused\./);
});

test("AC-hotkeys-1: WHEN the file is cut THEN the prompt, source, version, API findings and entry point survive", () => {
  assert.ok(text.includes(
    "> Add keyboard shortcuts with TanStack Hotkeys. Register commands with useHotkey using Mod bindings so they work on macOS, Windows, and Linux, and use physical [Code] bindings only where key position matters. Pass an array of keys such as G G to useHotkey for a sequence. Wrap dialogs and other overlays in a HotkeysProvider with a scope and exclusive so their hotkeys suspend the rest of the page while they are open. Show platform-correct labels with formatForDisplay and reveal hints with useHotkeyHint while modifiers are held. Declare app hotkeys with defineAppHotkeys, list them in a cheat sheet with useAppHotkeyList, and pass them to HotkeysProvider as appHotkeys, with customHotkeys and onCustomHotkeysChange to persist user rebinding. Use useHotkeyRecorder with detectConflicts and onReject to record new bindings.",
  ), "the official prompt is verbatim");
  const kept = [
    "Load with an issue whose `Recipes:` line says `hotkeys`: keyboard shortcuts.",
    "Source: tanstack.com/hotkeys, \"Copy Hotkeys prompt\" (`TanStack/tanstack.com` `src/components/landing/HotkeysLanding.tsx`, commit `bc3e24a`), read 2026-11-23.",
    "`@tanstack/react-hotkeys` **0.27.2** on npm, checked 2026-11-23 (MIT, React 18+; it re-exports `@tanstack/hotkeys` 0.33.1).",
    "Read in `TanStack/hotkeys` at `418247d` (2026-11-21, `react-hotkeys` 0.27.2): every name in the prompt exists.",
    "Syntax: a chord `'Mod+S'`, a sequence `['G', 'G']`, a physical key in brackets (`'Mod+[KeyS]'`, `'[Enter]'`), and `exclusive={{ allow: ['global'] }}`.",
  ];
  for (const k of kept) assert.ok(text.includes(k), `hotkeys.md still says: ${k}`);
});
