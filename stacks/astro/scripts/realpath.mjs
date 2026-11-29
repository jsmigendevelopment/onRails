import fs from "node:fs";

// Astro and its tools must agree on the project path after Windows maps the subst drive.
const drive = process.env.ONRAILS_SUBST_DRIVE;
if (process.platform === "win32" && drive) {
  const native = fs.realpathSync.native;
  fs.realpathSync.native = (path, options) =>
    typeof path === "string" && path.slice(0, 2).toUpperCase() === drive
      ? fs.realpathSync(path, options)
      : native(path, options);
}
