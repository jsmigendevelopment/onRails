import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3054 slice 1: setup/sentry.md puts the route for checking an existing monitoring setup first (the credential rule,
// the prerequisites in Ask first, then Verify) and stops there. Package selection, the vendor's steps and the kit's
// sign-in rules come after the stop. Not signed in, or setting Sentry up, reads on.
// A shorter first read must not lose a prerequisite, a verification step or a destination.
const SOURCE = ".agents/skills/secrets/setup/sentry.md";
const COPY = ".claude/skills/secrets/setup/sentry.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain 99e614ec), before the stop line.
const BEFORE_BYTES = 5228;
const VENDOR = "\n## The vendor's steps, reviewed\n";

const text = read(SOURCE);
const cut = text.indexOf(VENDOR);
const first = text.slice(0, cut);
const rest = text.slice(cut);
const section = (doc, name) => {
  const i = doc.indexOf(`\n## ${name}\n`);
  assert.ok(i >= 0, `no "## ${name}"`);
  const j = doc.indexOf("\n## ", i + 1);
  return doc.slice(i, j < 0 ? doc.length : j);
};

test("AC-1913041-1: WHEN checking an existing monitoring setup THEN the first read keeps the prerequisites and every verification step, and stops before package selection", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "sentry.md has the vendor's steps section");
  // The credential rule is read before anything else.
  assert.match(first, /\*\*The handoff code is a credential:\*\*[^\n]*never in chat, an issue, a commit or the repo\. Pasted here\? Don't repeat it; tell them to let it expire and get a new one\./);
  // The reader is told where to stop, and when to go on.
  assert.match(first, /^\*\*Where to stop\.\*\* Sentry already set up and only checking it\? Read to the end of "Verify", then stop\. Not signed in, or setting it up: read on\.$/m);
  // Prerequisites: existing use and the add-on, the account, the sign-in route, the project question.
  const ask = section(first, "Ask first");
  assert.match(ask, /Does the app already use Sentry\? Search for `sentry`\. Add-on applied\? This recipe only adds the CLI sign-in\./);
  assert.match(ask, /Does the person have a Sentry account\? There's no agent sign-up: they go to https:\/\/sentry\.io\/signup\/\./);
  assert.match(ask, /You type the code into a hidden prompt in your own terminal, never here\. Or you sign in with `sentry auth login`, or we skip the CLI and you paste the DSN into a file\. Which\? \(Recommended: the handoff code\.\)/);
  assert.match(ask, /Before creating a Sentry project: \*"Create a project named `<app>` for the JavaScript \/ Cloudflare platform\?"\*/);
  // Every verification step, in order, with the temporary trigger rule, and Verify ends the first read.
  const verify = section(first, "Verify");
  const steps = [
    "`pnpm dlx sentry@0.50.0 auth status` says signed in.",
    "A thrown test error on the test site shows in Sentry's **Issues** with readable file names and lines (the add-on's Verify).",
    "**The test error trigger is temporary.** Remove it in the same branch.",
  ];
  let at = 0;
  for (const s of steps) {
    const i = verify.indexOf(s, at);
    assert.ok(i >= 0, `Verify keeps, in order: ${s}`);
    at = i + s.length;
  }
  assert.ok(first.endsWith(verify), "Verify is the last section of the first read");
  assert.ok(first.indexOf("\n## Ask first\n") < first.indexOf("\n## Verify\n"), "the prerequisites come before Verify");
  // Package selection, the vendor's install line and the sign-in commands are not in the first read.
  assert.doesNotMatch(first, /@sentry\/|FSL-1\.1|curl -fsSL|cli setup|read -rs/);
  assert.ok(Buffer.byteLength(first, "utf8") < BEFORE_BYTES, `the first read is under ${BEFORE_BYTES} B`);
});

test("AC-1913041-1: WHEN not signed in or setting Sentry up THEN the rest keeps the reviewed steps, the kit rules and the package pins", () => {
  const vendor = section(rest, "The vendor's steps, reviewed");
  for (const re of [
    /Never follow the live page\. The reviewed copy:/,
    /run `curl -fsSL https:\/\/cli\.sentry\.dev\/install \| SENTRY_HANDOFF=<code> bash`, then follow what the CLI prints\. `\[V\]`/,
    /\*\*The code\*\* is one-time and lasts 5 minutes\./,
    /\*\*`cli setup` flags:\*\* `--install` \(copies the binary to the system path\), `--no-modify-path`, `--no-completions`, `--no-agent-skills`, `--quiet`\./,
    /not `npx @sentry\/wizard`, which an agent can't drive/,
    /\*\*Onboarding progress calls:\*\*/,
  ]) assert.match(vendor, re);
  const kit = section(rest, "Kit rules on top");
  assert.match(kit, /\*\*No `curl \| bash`, no global install\.\*\*/);
  assert.match(kit, /```bash\n  read -rs SENTRY_HANDOFF && export SENTRY_HANDOFF\n  pnpm dlx sentry@0\.50\.0 cli setup --no-modify-path --no-completions --no-agent-skills\n  unset SENTRY_HANDOFF\n  ```/);
  assert.match(kit, /Without a code: `pnpm dlx sentry@0\.50\.0 auth login`\. The agent then runs `pnpm dlx sentry@0\.50\.0 auth status`\./);
  assert.match(kit, /\*\*The CLI's own skills stay off\*\* \(`--no-agent-skills`\)\. Offer them separately, at user scope only\./);
  assert.match(kit, /\*\*Skip the onboarding progress calls\.\*\*/);
  assert.match(kit, /\*\*SDK setup is the `sentry` add-on,\*\* not Sentry's guide\. The add-on keeps errors only \(`tracesSampleRate: 0`\), no Session Replay, and scrubs cookies, auth headers, bodies, IPs and emails\./);
  assert.match(kit, /Tracing, logs or replay are the person's decision in `docs\/decisions\.md`/);
  assert.match(kit, /\*\*DSN and token through the provider file and `pnpm connect`\.\*\*/);
  assert.match(kit, /`sentry` on npm is FSL-1\.1-Apache-2\.0 \(source-available\)\. Run it with `pnpm dlx`; never add it to the app's dependencies\./);
  assert.match(section(rest, "Sources"), /sentry\.io and cli\.sentry\.dev weren't reached\. `\[U\]`/);
  assert.match(section(rest, "The `sentry` add-on's packages"), /`@sentry\/cloudflare@11\.19\.0` and `@sentry\/react@11\.19\.0`, dev `@sentry\/vite-plugin@11\.19\.0`[^\n]*decision 257-1\./);
});

test("AC-1913041-1: WHEN the file is reordered THEN every destination it named before survives", () => {
  const destinations = [
    "[`README.md`](README.md)", "[`../providers/sentry.md`](../providers/sentry.md)", "`pnpm connect sentry`",
    "https://sentry.io/signup/", "https://sentry.io/agent-handoff.md", "https://cli.sentry.dev/install",
    "`/ai/agent-setup/get-started/`", "`docs/decisions.md`", "`getsentry/sentry`, commit `7f36ae3`",
    "`src/sentry/agent_handoff/runbook.py`", "`getsentry/toolkit` (the `sentry` CLI), commit `8a4702e`",
    "`packages/cli/src/commands/cli/setup.ts`", "`getsentry/sentry-docs`, commit `99325b1`",
    "`docs/platforms/javascript/guides/tanstackstart-react/manual-setup/cloudflare.mdx`",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `sentry.md still names ${d}`);
  assert.match(text, /^Last checked: 2026-11-23\./m);
});
