import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseProvider } from "../../stacks/tanstack-start/scripts/connect/providers.ts";

// #3066 slice 2: an Entra sign-in that reports "Needs admin approval" reads from the top of providers/entra.md to the end
// of "Why / if it goes wrong", which now sits right after "Before you start". That branch says consent is missing, not the
// secret, and keeps the admin's Grant admin consent; the expired-secret branch keeps the person's Add. A shorter path must
// not lose a branch, a destination, the setup walkthrough or the connect block.
const SOURCE = ".agents/skills/secrets/providers/entra.md";
const COPY = ".claude/skills/secrets/providers/entra.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On aimain db271163 (the file unchanged since 42d8d9313, 5,065 B) "Why / if it goes wrong" was the last section, so
// the scenario read the whole file.
const BEFORE_TROUBLESHOOTING = 5065;

const text = read(SOURCE);
const section = (doc, name) => {
  const i = doc.indexOf(`\n## ${name}`);
  assert.ok(i >= 0, `no "## ${name}"`);
  const j = doc.indexOf("\n## ", i + 1);
  return doc.slice(i, j < 0 ? doc.length : j);
};
const inOrder = (doc, parts, what) => {
  let at = 0;
  for (const p of parts) {
    const i = doc.indexOf(p, at);
    assert.ok(i >= 0, `${what} keeps, in order: ${p}`);
    at = i + p.length;
  }
};
const why = section(text, "Why / if it goes wrong");
const troublePath = text.slice(0, text.indexOf(why) + why.length);

test("AC-1913152-1: WHEN a provider reports that admin approval is needed THEN the lookup distinguishes approval from an expired credential and retains the owner boundary", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  // The pointer is reached before any setup step, and sends an existing setup straight to the next section.
  assert.match(text, /\n\*\*Already set up and it fails\?\*\* Read only the next section\. Setting up: start at "Set up"\.\n\n## Why \/ if it goes wrong\n/);
  assert.doesNotMatch(troublePath, /## Walkthrough|## Make each key|```json connect|## Free tier/);
  // The path keeps the three file names and the prerequisites, including the admin the consent needs.
  for (const s of ["ACCESS_ENTRA_CLIENT_ID=", "ACCESS_ENTRA_CLIENT_SECRET=", "ACCESS_ENTRA_TENANT_ID=", "`.env.cloudflare.local` (git-ignored)",
    "- your **team domain**, `<team>.cloudflareaccess.com` (setup-cloudflare prints it);",
    "- at least the **Application Developer** role in your tenant, and an admin for the consent."])
    assert.ok(troublePath.includes(s), `the path names ${s}`);
  const bullets = why.split("\n").filter((l) => l.startsWith("- "));
  assert.equal(bullets.length, 5, "five branches: admin approval, expired secret, ID not Value, groups, secret vs certificate");
  const [approval, expired, idNotValue, groups, cert] = bullets;
  // Approval: consent, not the secret; the admin clicks Grant admin consent, and no new secret is made.
  assert.equal(approval, "- **\"Needs admin approval\":** consent is missing, not the secret. Don't make a new secret: someone with admin rights must click **Grant admin consent** (**API permissions**, step 4).");
  assert.doesNotMatch(approval, /expired|step 3|setup-cloudflare/, "the approval branch does not send you to the expired-secret steps");
  // Expired: the secret, not the consent; the person still presses Add.
  assert.equal(expired, "- **Sign-in stops one day:** the client secret expired, not the consent. Make a new one (step 3; the person presses **Add**), update the file, run setup-cloudflare. `[V]`");
  assert.doesNotMatch(expired, /Grant admin consent|admin rights/, "the expired branch does not repeat the consent step");
  assert.equal(idNotValue, "- **Copied the secret's ID, not its Value:** sign-in fails. The Value is the long one.");
  assert.equal(groups, "- **Groups:** Cloudflare's tested set also adds `Directory.Read.All` and `GroupMember.Read.All` so Access can read groups. setup-cloudflare uses no groups: add them only if you need them. `[V]`");
  assert.equal(cert, "- Microsoft rates client secrets less safe than certificates for production; Cloudflare documents a secret for Access. `[V]`");
  // The steps the two branches point to still say what they did.
  const walk = section(text, "Walkthrough");
  assert.match(walk, /\n3\. \*\*Certificates & secrets\*\* → \*\*Client secrets\*\* → \*\*New client secret\*\*/);
  assert.match(walk, /\n4\. \*\*API permissions\*\* → \*\*Add a permission\*\*[\s\S]*Click \*\*Add permissions\*\*, then \*\*Grant admin consent\*\*\. `\[V\]`/);
  assert.ok(bytes(troublePath) < BEFORE_TROUBLESHOOTING, `the path is under ${BEFORE_TROUBLESHOOTING} B (now ${bytes(troublePath)})`);
});

test("AC-1913152-1: WHEN setting up THEN pnpm connect, the agent's table, the walkthrough and every destination still work", () => {
  // The alternate route: pnpm connect reads the block and its "steps" heading; an agent on Full reads the key table.
  const provider = parseProvider("entra", text);
  assert.equal(provider.order, 60);
  assert.equal(provider.lastChecked, "2026-11-23");
  for (const s of Object.values(provider.sections)) {
    assert.equal(s.heading, "Walkthrough · about 15 minutes");
    assert.equal(s.steps.length, 5, "five numbered steps");
  }
  const keys = section(text, "Make each key");
  const table = "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade";
  assert.ok(keys.includes(`| \`ACCESS_ENTRA_CLIENT_ID\`, \`ACCESS_ENTRA_TENANT_ID\` | ${table} |`), "the IDs' row");
  assert.ok(keys.includes(`| \`ACCESS_ENTRA_CLIENT_SECRET\` | ${table} |`), "the secret's row");
  assert.ok(keys.includes("Stop there: the person presses **Add**."), "the secret's button stays the person's");
  const walk = section(text, "Walkthrough");
  for (const s of ["https://<team>.cloudflareaccess.com/cdn-cgi/access/callback", "**Application (client) ID**", "**Directory (tenant) ID**",
    "email  offline_access  openid  profile  User.Read", "5. Put the secret's expiry date in your calendar.",
    "When it worked: setup-cloudflare says `exists  Microsoft Entra ID login`"])
    assert.ok(walk.includes(s), `the walkthrough keeps ${s}`);
  inOrder(section(text, "Set up"), ["**For `pnpm connect`.**", "Format: the `secrets` skill.", "```json connect"], "Set up");
  assert.ok(text.indexOf("\n## Set up\n") > text.indexOf(why), "Set up comes after the troubleshooting section");
  for (const d of ["https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/entra-id/",
    "https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app",
    "https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-redirect-uri",
    "https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials", "https://entra.microsoft.com", "## Free tier",
    "Every Entra tenant has app registrations. Plan limits: `[U]`."])
    assert.ok(text.includes(d), `entra.md still names ${d}`);
});
