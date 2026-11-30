import { createHash } from "node:crypto";
import { constants, lstatSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { join } from "node:path";

function kitDirectory(tree) {
  const cli = join(tree, "cli");
  const kit = join(cli, "kit");
  // Check each ancestor before looking beneath it, including after a check has run.
  for (const dir of [tree, cli, kit]) {
    if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return null;
  }
  return kit;
}

function snapshot(kit) {
  const files = new Map();
  if (!kit) return files;
  function visit(path, name) {
    const stat = lstatSync(path);
    let contents = "";
    if (stat.isFile()) {
      const bytes = readFileSync(path, { flag: constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK });
      contents = createHash("sha256").update(bytes).digest("hex");
    } else if (stat.isSymbolicLink()) {
      contents = readlinkSync(path, { encoding: "buffer" }).toString("hex");
    }
    files.set(name.toString("hex"), `${stat.mode}:${contents}`);
    if (!stat.isDirectory()) return;
    for (const child of readdirSync(path, { encoding: "buffer" })) {
      visit(Buffer.concat([path, Buffer.from("/"), child]),
        name.length ? Buffer.concat([name, Buffer.from("/"), child]) : child);
    }
  }
  visit(Buffer.from(kit), Buffer.alloc(0));
  return files;
}

/** Capture the generated kit only after a bundle has produced its manifest. */
export function builtKit(tree) {
  const kit = kitDirectory(tree);
  if (!kit || !lstatSync(join(kit, "manifest.json"), { throwIfNoEntry: false })?.isFile()) return null;
  return snapshot(kit);
}

/** Return the names whose bytes, contents, or mode differ from the generated kit. */
export function changedKitFiles(tree, built) {
  const after = snapshot(kitDirectory(tree));
  const changed = [...new Set([...built.keys(), ...after.keys()])].filter((name) => built.get(name) !== after.get(name));
  return changed.map((name) => Buffer.from(name, "hex").toString("latin1")
    .replace(/[^ -~]|\\/g, (char) => `\\x${char.charCodeAt(0).toString(16).padStart(2, "0")}`));
}
