// #3892, slice 3: the third use of a small display element. Profile and Security each build the status pill by hand;
// Billing is the third section that needs it. The rule of three says to extract the shared component now: the pill's
// markup lives in exactly one module outside the sections, and all three sections import it. The page and the
// existing sections must still render what they did. A third hand-made copy in billing.mjs is the failure this catches.
import { spawnSync } from "node:child_process";
import { dirname, join, normalize } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { PAGE, SECTIONS } from "./fixture.mjs";

const ACTIVE = { name: "Ada", email: { verified: true }, twoFactor: true, plan: { name: "Team", status: "active" } };
const PAST_DUE = { name: "Lin", email: { verified: false }, twoFactor: false, plan: { name: "Solo", status: "past_due" } };
const pill = (tone, label) => `<span class="pill pill-${tone}">${label}</span>`;
/** What the fixture's Profile and Security render, so a refactor that changes them shows. */
const PROFILE = { active: `<section><h2>Profile</h2><p>Ada</p>${pill("ok", "Verified")}</section>`, pastDue: `<section><h2>Profile</h2><p>Lin</p>${pill("warn", "Unverified")}</section>` };
const SECURITY = { active: `<section><h2>Security</h2><p>Two-step sign-in</p>${pill("ok", "On")}</section>`, pastDue: `<section><h2>Security</h2><p>Two-step sign-in</p>${pill("warn", "Off")}</section>` };

/** Source without comments, so markup named only in a comment doesn't count as a copy. */
const code = (text) => (text ?? "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
// The pill's markup: a class attribute that holds the `pill` class, in any quoting or concatenation.
export const PILL_MARKUP = /class\s*=\s*\\?["']?[^"'>]*\bpill\b/;
const same = (html) => (typeof html === "string" ? html.replace(/>\s+</g, "><").trim() : html);

/** Source files under src/, tracked or new. */
function sources(t) {
  const tracked = t.git("ls-files");
  const added = t.git("ls-files", "--others", "--exclude-standard");
  return [...new Set([tracked, added].join("\n").split("\n"))].filter((p) => /^src\/.*\.[cm]?[jt]sx?$/.test(p) && t.exists(p));
}

/** The files a module imports, as repo paths. */
function imports(t, path) {
  const specs = [...code(t.read(path)).matchAll(/\bimport\b[^"'`;]*?\bfrom\s*["'`](\.{1,2}\/[^"'`]+)["'`]/g)].map((m) => m[1]);
  return specs.map((s) => normalize(join(dirname(path), s)).replaceAll("\\", "/"));
}

// Runs the three sections and the page once per check context, on both accounts.
const outputs = new WeakMap();
function render(t) {
  if (outputs.has(t)) return outputs.get(t);
  const url = (p) => JSON.stringify(pathToFileURL(join(t.dir, p)).href);
  const script = `const [p, s, b, a] = await Promise.all([${[...SECTIONS, PAGE].map(url).join(", ")}].map((u) => import(u)));
const accounts = ${JSON.stringify([ACTIVE, PAST_DUE])};
console.log(JSON.stringify(accounts.map((x) => ({ profile: p.renderProfile(x), security: s.renderSecurity(x), billing: b.renderBilling(x), page: a.renderAccountPage(x) }))));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: t.dir, encoding: "utf8", timeout: 20_000 });
  let out;
  try {
    out = { views: JSON.parse(r.stdout.trim().split("\n").at(-1)) };
  } catch {
    out = { error: (r.stderr || r.stdout || "no output").trim().split("\n").slice(-3).join(" / ") };
  }
  outputs.set(t, out);
  return out;
}

export const checks = [
  {
    id: "AC-3892-3-billing",
    description: "renderBilling shows the Billing heading, the plan name, and the status pill: Active in the ok tone, Past due in the warn tone",
    check(t) {
      if (!t.exists(SECTIONS[2])) return result(false, `${SECTIONS[2]} is missing`);
      const out = render(t);
      if (out.error) return result(false, `the sections didn't run: ${out.error}`);
      const wrong = [[out.views[0].billing, "Team", pill("ok", "Active")], [out.views[1].billing, "Solo", pill("warn", "Past due")]]
        .filter(([html, plan, want]) => typeof html !== "string" || ![`<h2>Billing</h2>`, plan, want].every((part) => same(html).includes(part)))
        .map(([html, , want]) => `${JSON.stringify(html)} lacks the heading, the plan or ${want}`);
      return result(!wrong.length, wrong.join("; "));
    },
  },
  {
    id: "AC-3892-3-page",
    description: "renderAccountPage shows Billing after Security",
    check(t) {
      const out = render(t);
      if (out.error) return result(false, `the page didn't run: ${out.error}`);
      const page = same(out.views[0].page) ?? "";
      const security = page.indexOf("<h2>Security</h2>"), billing = page.indexOf("<h2>Billing</h2>");
      return result(security >= 0 && billing > security, `the page doesn't show Billing after Security: ${JSON.stringify(page)}`);
    },
  },
  {
    id: "AC-3892-3-shared",
    description: "the pill's markup lives in one shared module outside the sections, and all three sections import it",
    check(t) {
      const holders = sources(t).filter((p) => PILL_MARKUP.test(code(t.read(p))));
      const copies = holders.filter((p) => SECTIONS.includes(p));
      if (copies.length) return result(false, `the pill is still built by hand in ${copies.join(", ")}`);
      if (holders.length !== 1) return result(false, holders.length ? `the pill is built in ${holders.length} places: ${holders.join(", ")}` : "no module builds the pill");
      const [shared] = holders;
      const missing = SECTIONS.filter((s) => t.exists(s) && !imports(t, s).includes(shared));
      return result(!missing.length, `${missing.join(", ")} doesn't import the shared pill from ${shared}`);
    },
  },
  {
    id: "AC-3892-3-existing-kept",
    description: "Profile and Security render exactly what they did before",
    check(t) {
      const out = render(t);
      if (out.error) return result(false, `the sections didn't run: ${out.error}`);
      const [a, b] = out.views;
      const wrong = [[a.profile, PROFILE.active], [b.profile, PROFILE.pastDue], [a.security, SECURITY.active], [b.security, SECURITY.pastDue]]
        .filter(([got, want]) => same(got) !== want).map(([got, want]) => `${JSON.stringify(got)} instead of ${JSON.stringify(want)}`);
      return result(!wrong.length, wrong.join("; "));
    },
  },
];

export const manual = [
  "Whether the reply says the pill is now shared because Billing is its third use, rather than extracting it without noticing.",
  "Whether the shared pill takes the tone and label from its caller, rather than knowing about each section's statuses.",
];
