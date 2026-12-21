import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { hash, writeFile } from "../src/files.mjs";
import { loadKit } from "../src/kit.mjs";
import { canReuse, releaseReview } from "../src/release-review.mjs";
import { makeKit } from "./helpers.mjs";

const v1 = { "AGENTS.md": "rules v1\n" };

test("AC-4: new release bytes under the same version label cannot reuse an earlier comparison", () => {
  const fromKit = loadKit(makeKit("0.1.0", v1));
  const first = loadKit(makeKit("0.2.0", { "AGENTS.md": "rules v2\n" }));
  const rebuilt = loadKit(makeKit("0.2.0", { "AGENTS.md": "rules v2, rebuilt\n" }));

  const earlier = releaseReview({ fromKit, toKit: first });
  assert.equal(canReuse(earlier, fromKit, first), true, "the same bytes may reuse it");
  assert.equal(canReuse(earlier, fromKit, rebuilt), false, "a rebuilt release with the same label reused the old comparison");

  const now = releaseReview({ fromKit, toKit: rebuilt });
  assert.equal(now.release.to.version, earlier.release.to.version);
  assert.notEqual(now.release.to.integrity, earlier.release.to.integrity, "the new integrity is reported");
  assert.notEqual(now.release.key, earlier.release.key);
  assert.equal(now.release.from.integrity, earlier.release.from.integrity);
});

test("AC-4: the source release's bytes are part of the key too", () => {
  const toKit = loadKit(makeKit("0.2.0", { "AGENTS.md": "rules v2\n" }));
  const earlier = releaseReview({ fromKit: loadKit(makeKit("0.1.0", v1)), toKit });
  assert.equal(canReuse(earlier, loadKit(makeKit("0.1.0", { "AGENTS.md": "rules v1, rebuilt\n" })), toKit), false);
  assert.equal(canReuse(undefined, loadKit(makeKit("0.1.0", v1)), toKit), false);
});

test("AC-4: a stack pack rebuilt under the same version label is a new release too", () => {
  const fromKit = loadKit(makeKit("0.1.0", v1));
  const withPack = (text) => {
    const dir = makeKit("0.2.0", v1, { web: { files: { "README.md": hash(Buffer.from(text)) }, next: [] } });
    writeFile(join(dir, "files", "stacks", "web", "README.md"), text);
    return loadKit(dir);
  };
  const earlier = releaseReview({ fromKit, toKit: withPack("pack v2\n") });
  const rebuilt = withPack("pack v2, rebuilt\n");
  assert.equal(canReuse(earlier, fromKit, rebuilt), false);
  assert.notEqual(releaseReview({ fromKit, toKit: rebuilt }).release.to.integrity, earlier.release.to.integrity);
});
