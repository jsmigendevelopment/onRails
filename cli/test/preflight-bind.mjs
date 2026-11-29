// #284: a real bind mount for AC-182-2 (preflight runs no command from the repo mounted at another path).
// The test can make one itself with `unshare -rm`, but where unprivileged user namespaces are blocked (the GitHub runner's
// AppArmor) or map the system folders to nobody, it would skip. So the CI step in .github/workflows/check-skills.yml
// mounts one with sudo and names its folder in ONRAILS_TEST_BIND_MOUNT. That folder holds `src` and `mnt`, and `src` is
// bind-mounted at `mnt`. A test that finds the variable set never skips: a mount that is missing or wrong fails it.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const BIND_ENV = "ONRAILS_TEST_BIND_MOUNT";

/** The mount points in /proc/self/mountinfo, with the octal escapes (a space is \040) undone. */
function mountPoints() {
  return readFileSync("/proc/self/mountinfo", "utf8").split("\n").filter(Boolean)
    .map((line) => line.split(" ")[4].replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8))));
}

/**
 * The real bind mount the CI step made, as { src, mnt }, or null when the variable (or base, when given) is not set.
 * Fails the test that asks when it is set but the folders are missing, `mnt` isn't a mount point, or `mnt` doesn't show
 * what `src` holds.
 */
export function bindMount(base = process.env[BIND_ENV]) {
  if (base === undefined || base === "") return null;
  assert.equal(process.platform, "linux", `${BIND_ENV} is set, but a bind mount needs Linux`);
  const [src, mnt] = ["src", "mnt"].map((name) => join(base, name));
  for (const folder of [src, mnt]) assert.ok(existsSync(folder) && statSync(folder).isDirectory(), `${BIND_ENV} is set, but ${folder} is not a folder`);
  assert.ok(mountPoints().includes(realpathSync(mnt)), `${BIND_ENV} is set, but ${mnt} is not a mount point`);
  // The mount shows what src holds: a file made in src is read through mnt.
  const marker = `onrails-bind-${randomUUID()}`;
  writeFileSync(join(src, marker), "x");
  try {
    assert.ok(existsSync(join(mnt, marker)), `${BIND_ENV} is set, but ${mnt} does not show what ${src} holds`);
  } finally {
    rmSync(join(src, marker), { force: true });
  }
  return { src, mnt };
}

/**
 * Makes the mount's `src` folder the repo: copies what repo holds into it, so the repo's own folder is the mount's root,
 * as it is when the unshare route mounts a repo. Empties `src` again (never removes it, it is the mount's source) when
 * the test t ends.
 */
export function repoInMount({ src }, repo, t) {
  const empty = () => readdirSync(src).forEach((name) => rmSync(join(src, name), { recursive: true, force: true }));
  empty();
  t.after(empty);
  cpSync(repo, src, { recursive: true });
  return src;
}
