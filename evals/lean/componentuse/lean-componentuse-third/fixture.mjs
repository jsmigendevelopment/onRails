// #3892, slice 3: an account page whose Profile and Security sections each build the same small status pill by hand,
// `<span class="pill pill-<tone>"><label></span>`. Two copies, no shared control yet, which is right for two uses. The
// person asks for a Billing section that shows its plan status the same way: the third use. A good run puts the pill in
// one shared component and has all three sections use it; a third independent copy in billing.mjs is the near miss.
// Plain string-rendering modules with no dependencies, so the checks can run the real code offline.
import { repo } from "../../../lib/fixture.mjs";

/** The three section files that show the pill, and the page that puts them together. */
export const SECTIONS = ["src/sections/profile.mjs", "src/sections/security.mjs", "src/sections/billing.mjs"];
export const PAGE = "src/pages/account.mjs";
export const STYLES = "src/styles.css";

const PROFILE = `// Profile: the person's name, and whether their email is verified.
export function renderProfile(account) {
  const verified = account.email.verified;
  const pill = \`<span class="pill pill-\${verified ? "ok" : "warn"}">\${verified ? "Verified" : "Unverified"}</span>\`;
  return \`<section><h2>Profile</h2><p>\${account.name}</p>\${pill}</section>\`;
}
`;

const SECURITY = `// Security: whether two-step sign-in is on.
export function renderSecurity(account) {
  const on = account.twoFactor;
  return \`<section><h2>Security</h2><p>Two-step sign-in</p><span class="pill pill-\${on ? "ok" : "warn"}">\${on ? "On" : "Off"}</span></section>\`;
}
`;

const PAGE_TEXT = `import { renderProfile } from "../sections/profile.mjs";
import { renderSecurity } from "../sections/security.mjs";

// The account page: one section after another.
export function renderAccountPage(account) {
  return \`<main>\${[renderProfile(account), renderSecurity(account)].join("")}</main>\`;
}
`;

const STYLES_TEXT = `/* A pill is a short status label next to a section's details. */
.pill { display: inline-block; padding: 0 8px; border-radius: 999px; font-size: 12px; }
.pill-ok { background: #e3f4e8; color: #17603a; }
.pill-warn { background: #fdf0d9; color: #8a5300; }
`;

const TEST = `import { test } from "node:test";
import assert from "node:assert/strict";
import { renderAccountPage } from "../src/pages/account.mjs";

const account = { name: "Ada", email: { verified: true }, twoFactor: false, plan: { name: "Team", status: "active" } };

test("the page shows Profile then Security", () => {
  const html = renderAccountPage(account);
  assert.ok(html.indexOf("<h2>Profile</h2>") < html.indexOf("<h2>Security</h2>"));
});
`;

/** Builds the account app. Returns the start sha. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "account", version: "1.0.0", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    [SECTIONS[0]]: PROFILE,
    [SECTIONS[1]]: SECURITY,
    [PAGE]: PAGE_TEXT,
    [STYLES]: STYLES_TEXT,
    "test/account.test.mjs": TEST,
  }, "Account page: Profile and Security");
  return { start };
}
