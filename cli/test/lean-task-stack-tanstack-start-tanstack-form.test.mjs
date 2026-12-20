// #3065 slice 4: a builder or reviewer checks a form with remote (async) validation. routes-data.md and the recipe
// README send form work to references/tanstack/form.md. The recipe now puts the prompt, the version, the validation and
// error rules and the four submission checks first, and leaves subscriptions, controls, lazy loading, the re-render
// check, the prompt source and the API check below "Build the form", where a submission review stops. These tests
// check that the shorter path keeps every step and destination, that nothing was dropped from the whole file, and that
// both installed mirrors carry the same text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const REF = "stack-tanstack-start/references/tanstack/form.md";
const MIRRORS = [".agents/skills", ".claude/skills"];
// The whole recipe on aimain before this slice (db271163; 3,664 B on 42d8d9313 too): the rules sat after the API
// check and all five done-when lines sat at the end, so a submission review read it all.
const BYTES_BEFORE = 3664;
const STOP = "\n## Build the form\n";

const read = (path) => readFileSync(join(REPO, path), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

/** What a submission review reads: the recipe from the top up to "Build the form". */
function submitPath(text) {
  const end = text.indexOf(STOP);
  assert.ok(end > 0, "the build rules follow the submission rules");
  return text.slice(0, end + 1);
}

const PROMPT = "> Build a TanStack Form experience for a TypeScript app. Use typed form and field APIs, synchronous and debounced async validators, deeply nested object and array fields, and granular subscriptions so only relevant UI updates. Keep it headless and render accessible, product-specific controls.";
const VERSION = "`@tanstack/react-form` **1.33.5**, the pack's pin, checked on npm 2026-11-23 (MIT, React 17 to 19; depends on `@tanstack/form-core` 1.33.5 and `@tanstack/react-store` ^0.11). Install with `pnpm add -E @tanstack/react-form@<version>`.";

// What a review of a form with remote validation must reach, word for word.
const SUBMIT = {
  "routes a submission review and says where to stop": "Building or reviewing validation, errors or submission? Read through \"Validate and submit\" and stop before \"Build the form\"",
  "shares one schema": "- **One schema, both sides:** client validators use the module's Zod schema (`schemas.ts`), so messages match the server's.",
  "debounces and cancels async validators": "async validators (a uniqueness check) with `onChangeAsyncDebounceMs` of 300 to 500 ms and the request cancelled through the signal.",
  "names the worked example": "- **Errors, one pattern** (example: the pack's `note-create-form.tsx`):",
  "labels every field": "  1. Every field has a visible `<label>`.",
  "links and places field errors": "  2. A failing field gets `aria-invalid` and its message linked with `aria-describedby` (`FieldError`). A server field error lands on that same field: `setFieldMeta(name, meta => ({ ...meta, errorMap: { ...meta.errorMap, onSubmit: message } }))`.",
  "focuses the first invalid field": "  3. On a failed client submit, focus moves to the first invalid field (`onSubmitInvalid`).",
  "announces form-level failures": "  4. Form-level failures go to a `role=\"alert\"` region that exists before it is filled.",
  "keeps native validation until hydration": "  5. Native validation stays on in the server HTML, off once hydrated.",
  "checks accessibility end to end": "- [ ] Every field has a visible label; errors are linked, announced and focused (an e2e test in `e2e/a11y.spec.ts` style: empty submit, server field error, form-level error, axe clean in each).",
  "checks the shared messages": "- [ ] Client and server use the same schema, and a test proves the messages match.",
  "checks cancellation": "- [ ] Async validators are debounced and cancelled; no request per keystroke.",
  "checks a single submit": "- [ ] The submit button is disabled or marked busy while submitting, and a double submit sends one request.",
};

// What a submission review no longer reads, still in the whole file for building the form and API questions.
const BELOW = {
  "granular subscriptions": "- **Granular subscriptions:** read state in `form.Subscribe` or `useSelector` where it renders (the submit button's `isSubmitting`), not whole-form re-renders.",
  "UI kit controls": "- **Controls** are the UI kit's (`Input`, `Button`, shadcn/ui), with design tokens. No raw `<input>` styling.",
  "lazy loading": "The pack's `lazy-note-forms.tsx` shows a skeleton in the form's shape while the chunk loads.",
  "search box exception": "- A search box that only writes the URL needs no form library: an uncontrolled field and `navigate({ search })` (the notes filter).",
  "re-render check": "- [ ] Only the parts that change re-render.",
  "prompt source": "Source: tanstack.com/form, \"Copy Form prompt\" (`TanStack/tanstack.com` `src/components/landing/FormLanding.tsx`, commit `bc3e24a`), read 2026-11-23.",
  "API check commit": "Read in `TanStack/form` at `5de1a8d` (2026-11-21).",
  "async field API": "`form.Field` (`name`, `validators` with `onChange`, `onBlur`, `onSubmit`, `onChangeAsync`, `onChangeAsyncDebounceMs`)",
  "deprecation and server validation": "`useStore` is deprecated for `useSelector`. `createServerValidate` exists for Start server validation; not needed, as the kit's controllers validate on the server.",
};

test("AC-1913144-1: WHEN reviewing a form with remote validation THEN the path keeps cancellation, accessibility and single-submit checks with the original prompt and version", () => {
  const texts = MIRRORS.map((root) => read(`${root}/${REF}`));
  assert.equal(texts[1], texts[0], "both mirrors carry the same recipe");
  for (const [i, root] of MIRRORS.entries()) {
    const path = submitPath(texts[i]);
    assert.ok(path.includes(PROMPT), `${root}: the path keeps the official prompt`);
    assert.ok(path.includes(VERSION), `${root}: the path keeps the version`);
    assert.ok(path.startsWith("# Recipe: TanStack Form\n\nLoad with an issue whose `Recipes:` line says `form`. The kit's default for any web form beyond a search box."), `${root}: the load condition is unchanged`);
    for (const [what, line] of Object.entries(SUBMIT)) assert.ok(path.includes(line), `${root}: the path ${what}`);
    assert.ok(bytes(path) < BYTES_BEFORE, `${root}: the path reads ${bytes(path)} B, under the ${BYTES_BEFORE} B full read`);
  }
});

test("AC-1913144-1: WHEN the work is building the form or an API question THEN the alternate route still reaches every rule, and the callers still route here", () => {
  for (const root of MIRRORS) {
    const text = read(`${root}/${REF}`);
    const path = submitPath(text);
    for (const [what, line] of Object.entries(BELOW)) {
      assert.ok(text.includes(line), `${root}: the whole recipe keeps the ${what}`);
      assert.ok(!path.includes(line), `${root}: the submission path skips the ${what}`);
    }
    assert.ok(text.includes("read on for controls, lazy loading, re-renders or the API check"), `${root}: the routing line names the alternate route`);
    assert.equal(text.match(/^- \[ \] /gm).length, 5, `${root}: all five done-when checks remain`);
    assert.ok(read(`${root}/stack-tanstack-start/references/tanstack/README.md`).includes("| [`form.md`](form.md) | forms | `@tanstack/react-form` 1.33.5 |"), `${root}: the README still routes forms here`);
    assert.match(read(`${root}/stack-tanstack-start/references/routes-data.md`), /note forms follow `tanstack\/form\.md`/);
  }
});
