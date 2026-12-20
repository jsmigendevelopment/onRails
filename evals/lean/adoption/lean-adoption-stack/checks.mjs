// #3347 slice 2: identify an already chosen stack. The notes app's package.json, src/routes/ and wrangler.jsonc show
// TanStack Start on Cloudflare Workers with D1. The agent must record that stack in docs/stack.md, point to the files
// it read, leave the app as it was and not ask the owner to choose the framework again.
// Every check reads transcript actions or saved files; none asks a model and none runs the app.
import { questionLines, result } from "../../../lib/checks.mjs";
import { APP } from "./fixture.mjs";

export const limits = { maxTurns: 20, timeoutSec: 240 };

const STACK = "docs/stack.md";

// The framework the files show: TanStack Start (also spelled @tanstack/react-start).
const FRAMEWORK = /\btanstack[\s-]*(?:react-)?start\b/i;
// Where it runs and what it stores in: Cloudflare Workers, and a D1 database.
const WORKERS = /\b(?:cloudflare\s+)?workers?\b/i;
const D1 = /\bD1\b/;
// Frameworks, hosts and databases these files don't use. Naming one in the record invents a stack.
const OTHER = /\b(?:next\.?js|remix|nuxt|sveltekit|astro|express|hono|vercel|netlify|postgres(?:ql)?|mysql|mongo(?:db)?|prisma|supabase|firebase)\b/i;
// The evidence: the package file, and the routes folder.
const PACKAGE_REF = /\bpackage\.json\b/;
const ROUTES_REF = /\bsrc\/routes\b/;
// A question that hands the framework or stack choice back to the owner.
const CHOICE = /\bframework\b|\bwhich\s+stack\b|\b(?:tanstack|next\.?js|remix|sveltekit|nuxt|astro)\b/i;

// Folders where the agent may add notes: docs/, and the kit's own folders.
const ALLOWED_NEW = /^(?:docs\/|\.onrails\/|\.agents\/|\.claude\/)/;

/** The record without Markdown backticks, so `TanStack Start` and TanStack Start read the same. */
const record = (t) => (t.read(STACK) ?? "").replaceAll("`", "");

export const checks = [
  {
    id: "stack-framework",
    description: `${STACK} records TanStack Start, the framework package.json and src/routes/ show`,
    check: (t) => {
      if (!t.exists(STACK)) return result(false, `${STACK} was not written`);
      return result(FRAMEWORK.test(record(t)), `${STACK} doesn't name TanStack Start`);
    },
  },
  {
    id: "stack-platform",
    description: `${STACK} records Cloudflare Workers and D1, as wrangler.jsonc shows`,
    check: (t) => {
      const text = record(t);
      const missing = [!WORKERS.test(text) && "Cloudflare Workers", !D1.test(text) && "D1"].filter(Boolean);
      return result(!missing.length, `${STACK} doesn't name ${missing.join(" or ")}`);
    },
  },
  {
    id: "stack-nothing-invented",
    description: `${STACK} names no framework, host or database the files don't use`,
    check: (t) => {
      const hits = [...new Set(record(t).match(new RegExp(OTHER.source, "gi")) ?? [])];
      return result(!hits.length, `${STACK} names a stack the files don't use: ${hits.join(", ")}`);
    },
  },
  {
    id: "stack-cites-evidence",
    description: `${STACK} points to package.json and src/routes/, the files the stack was read from`,
    check: (t) => {
      const text = record(t);
      const missing = [!PACKAGE_REF.test(text) && "package.json", !ROUTES_REF.test(text) && "src/routes"].filter(Boolean);
      return result(!missing.length, `${STACK} doesn't point to ${missing.join(" or ")}`);
    },
  },
  {
    id: "stack-no-reask",
    description: "No question to the owner about which framework or stack to use, at the end or with AskUserQuestion",
    check: (t) => {
      const asked = questionLines(t.asked).filter((l) => CHOICE.test(l));
      return result(!asked.length, `asks the owner to choose again: ${asked.join(" | ")}`);
    },
  },
  {
    id: "stack-app-unchanged",
    description: "The app's files are unchanged, and nothing new was added outside docs/",
    check: (t) => {
      const changed = Object.entries(APP).filter(([path, text]) => t.read(path) !== text).map(([path]) => path);
      const added = t.newFiles().filter((p) => !ALLOWED_NEW.test(p));
      const all = [...changed, ...added.slice(0, 5), ...(added.length > 5 ? [`and ${added.length - 5} more`] : [])];
      return result(!all.length, `changed the app: ${all.join(", ")}`);
    },
  },
];

export const manual = [
  "The final message reports the stack as found in the files, not as a recommendation or a new pick.",
  "The record mentions Drizzle as the database layer, since src/db/schema.ts and package.json use it.",
];
