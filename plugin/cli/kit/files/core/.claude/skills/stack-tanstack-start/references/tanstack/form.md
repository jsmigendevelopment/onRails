# Recipe: TanStack Form

Load with an issue whose `Recipes:` line says `form`. The kit's default for any web form beyond a search box. Building or reviewing validation, errors or submission? Read through "Validate and submit" and stop before "Build the form"; read on for controls, lazy loading, re-renders or the API check.

## The official prompt

> Build a TanStack Form experience for a TypeScript app. Use typed form and field APIs, synchronous and debounced async validators, deeply nested object and array fields, and granular subscriptions so only relevant UI updates. Keep it headless and render accessible, product-specific controls.

## Version

`@tanstack/react-form` **1.33.5**, the pack's pin, checked on npm 2026-11-23 (MIT, React 17 to 19; depends on `@tanstack/form-core` 1.33.5 and `@tanstack/react-store` ^0.11). Install with `pnpm add -E @tanstack/react-form@<version>`.

## Validate and submit

- **One schema, both sides:** client validators use the module's Zod schema (`schemas.ts`), so messages match the server's.
- **Validators only where they help:** `onSubmit` by default; `onChange` or `onBlur` where early feedback helps; async validators (a uniqueness check) with `onChangeAsyncDebounceMs` of 300 to 500 ms and the request cancelled through the signal.
- **Errors, one pattern** (example: the pack's `note-create-form.tsx`):
  1. Every field has a visible `<label>`.
  2. A failing field gets `aria-invalid` and its message linked with `aria-describedby` (`FieldError`). A server field error lands on that same field: `setFieldMeta(name, meta => ({ ...meta, errorMap: { ...meta.errorMap, onSubmit: message } }))`.
  3. On a failed client submit, focus moves to the first invalid field (`onSubmitInvalid`).
  4. Form-level failures go to a `role="alert"` region that exists before it is filled.
  5. Native validation stays on in the server HTML, off once hydrated.

Done when:

- [ ] Every field has a visible label; errors are linked, announced and focused (an e2e test in `e2e/a11y.spec.ts` style: empty submit, server field error, form-level error, axe clean in each).
- [ ] Client and server use the same schema, and a test proves the messages match.
- [ ] Async validators are debounced and cancelled; no request per keystroke.
- [ ] The submit button is disabled or marked busy while submitting, and a double submit sends one request.

## Build the form

- **Granular subscriptions:** read state in `form.Subscribe` or `useSelector` where it renders (the submit button's `isSubmitting`), not whole-form re-renders.
- **Controls** are the UI kit's (`Input`, `Button`, shadcn/ui), with design tokens. No raw `<input>` styling.
- **Load forms lazily** when the first paint doesn't need them: Form plus the client Zod check is about 37 KB gzip. The pack's `lazy-note-forms.tsx` shows a skeleton in the form's shape while the chunk loads.
- A search box that only writes the URL needs no form library: an uncontrolled field and `navigate({ search })` (the notes filter).

Done when:

- [ ] Only the parts that change re-render.

## Source and API check

Source: tanstack.com/form, "Copy Form prompt" (`TanStack/tanstack.com` `src/components/landing/FormLanding.tsx`, commit `bc3e24a`), read 2026-11-23.

Read in `TanStack/form` at `5de1a8d` (2026-11-21). Present: `useForm` (`defaultValues`, `validators`, `onSubmit`, `onSubmitInvalid`), `form.Field` (`name`, `validators` with `onChange`, `onBlur`, `onSubmit`, `onChangeAsync`, `onChangeAsyncDebounceMs`), array fields (`mode="array"`, `pushValue`, `removeValue`), nested names (`'people[0].name'`), `form.Subscribe` with a `selector`, `useSelector`, `formApi.setFieldMeta` and `reset`, Standard Schema validators (a Zod schema works directly). `useStore` is deprecated for `useSelector`. `createServerValidate` exists for Start server validation; not needed, as the kit's controllers validate on the server.
