// A repo on Full automation with a kit from before the Full override (#143). Those kits still stop for
// gates that Full and the person's recorded decisions lift. doctor and update both say so.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { automationLevel as levelFromStack } from "./automation-level.mjs";
import { toNative } from "./files.mjs";
import { FIX, FOLDER, STACK, TABLE, fullRow, isDecisionPath } from "./full-row.mjs";

/** The first kit with `automation`'s central Full override, where Full stopped asking. */
export const FULL_OVERRIDE_KIT = "0.7.0";

/** The automation level in docs/stack.md ("- **Level:** full"), the same read as agent-files.mjs. */
export function automationLevel(projectDir) {
  const path = toNative(projectDir, "docs/stack.md");
  if (!existsSync(path)) return "recommended";
  return levelFromStack(readFileSync(path, "utf8")) ?? "recommended";
}

const parts = (v) => String(v).split(/[.+-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);

/** True when version a comes before version b, comparing major, minor and patch as numbers. */
export function olderThan(a, b) {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
}

/** The warning for a repo on Full with an old kit, or null. */
export function fullOnOldKit(projectDir, kitVersion) {
  if (!kitVersion || automationLevel(projectDir) !== "full" || !olderThan(kitVersion, FULL_OVERRIDE_KIT)) return null;
  return `Full automation on kit v${kitVersion}: kits before v${FULL_OVERRIDE_KIT} still stop for gates that Full and your decisions lift`;
}

/** The one-line fix for a repo on Full with no row of the person's own (#1607). */
export const ROW_FIX = FIX[0].toUpperCase() + FIX.slice(1);

/**
 * The ⚠️ line for a repo whose docs/stack.md says Full with no decision row from the person naming Full (#1607), or null.
 * It reads the checkout: it only warns, and the merge guard reads main's commit itself.
 */
export function fullWithoutRow(projectDir) {
  if (automationLevel(projectDir) !== "full") return null;
  const files = new Map();
  const add = (path) => {
    const native = toNative(projectDir, path);
    if (existsSync(native) && statSync(native).isFile()) files.set(path, readFileSync(native, "utf8"));
  };
  add(STACK);
  add(TABLE);
  if (existsSync(toNative(projectDir, FOLDER))) for (const name of readdirSync(toNative(projectDir, FOLDER))) if (isDecisionPath(FOLDER + name)) add(FOLDER + name);
  if (fullRow(files).ok) return null;
  return "⚠️ Full automation needs your own decision row (#1607): docs/stack.md says Full, but no decision row from you names Full automation, so the merge guard treats agent-file changes as below Full and they need the human-approved label";
}
