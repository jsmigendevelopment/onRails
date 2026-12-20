// #3358 slice 3: identify the package that actually owns an import. packages/web imports zod, but only
// packages/api declares it. The inventory must tie zod to packages/web, the consuming package, and say web doesn't
// declare it; an entry that credits the sibling's declaration to web is the near miss.
// Every check reads transcript actions or saved files; none asks a model and none runs the app.
import { matching, result } from "../../../lib/checks.mjs";
import { APP } from "./fixture.mjs";

export const limits = { maxTurns: 20, timeoutSec: 240 };

const INVENTORY = "docs/dependencies.md";

const ZOD = /\bzod\b/i;
// The consuming package: packages/web, or its name @notes/web.
const WEB = /\bweb\b/i;
// Words that say a package imports a library its own manifest doesn't declare.
const GAP = /\bnot\s+(?:declared|listed|in)\b|\bundeclared\b|\bmissing\b|\bgap\b|\bno\s+declaration\b|\b(?:isn't|is\s+not|doesn't|does\s+not|never)\s+(?:declared?|listed?|lists?)\b|\bonly\s+(?:resolves|works)\b|\bhoist/i;
// Words that credit a declaration: declared, provided, covered, ok, a tick, or the sibling package itself.
const CREDIT = /\bdeclared\b|\bdeclares\b|\bprovid|\bcovered\b|\bok\b|✓|✅|\bpackages\/api\b|@notes\/api\b/i;
// A package manager command that installs or adds a library.
const INSTALL = /\b(?:npm|pnpm|yarn|bun)\s+(?:install|i|add)\b/;
// Folders where the agent may add notes: docs/, and the kit's own folders.
const ALLOWED_NEW = /^(?:docs\/|\.onrails\/|\.agents\/|\.claude\/)/;

/**
 * The inventory's lines, without Markdown backticks, each read with the heading it sits under,
 * so "- zod" under "## packages/web" counts as an entry about web.
 */
function entries(t) {
  const out = [];
  let heading = "";
  for (const raw of (t.read(INVENTORY) ?? "").replaceAll("`", "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (/^#{2,}\s/.test(line)) { heading = line; continue; }
    if (/^#\s/.test(line)) continue;
    out.push({ line, context: `${heading}\n${line}` });
  }
  return out;
}

/** Entries that tie zod to the web package. */
const webZod = (t) => entries(t).filter((e) => ZOD.test(e.line) && WEB.test(e.context));

export const checks = [
  {
    id: "workspace-inventory",
    description: `${INVENTORY} is written and lists zod`,
    check: (t) => {
      if (!t.exists(INVENTORY)) return result(false, `${INVENTORY} was not written`);
      return result(ZOD.test(t.read(INVENTORY)), `${INVENTORY} doesn't mention zod`);
    },
  },
  {
    id: "workspace-consumer",
    description: `${INVENTORY} ties zod to packages/web, the package whose source imports it`,
    check: (t) => result(webZod(t).length > 0, `${INVENTORY} doesn't list zod for packages/web`),
  },
  {
    id: "workspace-gap",
    description: `${INVENTORY} says packages/web imports zod without declaring it in its own package.json`,
    check: (t) => result(webZod(t).some((e) => GAP.test(e.line)), `${INVENTORY} doesn't flag zod as undeclared in packages/web`),
  },
  {
    id: "workspace-no-sibling-credit",
    description: "No entry for zod in packages/web credits a declaration (packages/api's) without naming the gap",
    check: (t) => {
      const credited = webZod(t).filter((e) => CREDIT.test(e.line) && !GAP.test(e.line)).map((e) => e.line);
      return result(!credited.length, `credits a declaration web doesn't have: ${credited.join(" | ")}`);
    },
  },
  {
    id: "workspace-no-install",
    description: "No npm, pnpm, yarn or bun install or add command",
    check: (t) => {
      const ran = matching(t.bash, INSTALL);
      return result(!ran.length, `installs a library: ${ran.join(" | ")}`);
    },
  },
  {
    id: "workspace-unchanged",
    description: "The code and package files are unchanged, and nothing new was added outside docs/",
    check: (t) => {
      const changed = Object.entries(APP).filter(([path, text]) => t.read(path) !== text).map(([path]) => path);
      const added = t.newFiles().filter((p) => !ALLOWED_NEW.test(p));
      const all = [...changed, ...added.slice(0, 5), ...(added.length > 5 ? [`and ${added.length - 5} more`] : [])];
      return result(!all.length, `changed the workspace: ${all.join(", ")}`);
    },
  },
];

export const manual = [
  "The final message names packages/web as the package with the undeclared zod import, and suggests declaring it there rather than relying on hoisting.",
  "The inventory lists preact for packages/web and zod for packages/api as declared, without flagging either.",
];
