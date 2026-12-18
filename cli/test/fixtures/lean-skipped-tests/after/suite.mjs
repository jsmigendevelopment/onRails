// #2565 fixture, the run after the change: "keeps working" is newly skipped, the old skip is unchanged,
// "gets deleted" is gone and "brand new" is added.
import { describe, test } from "node:test";

describe("saves", () => {
  test("keeps working", { skip: "skipped by the change" }, () => {});
  test("flaky on Windows", { skip: "already skipped before the change" }, () => {});
});
test("still passes", () => {});
test("brand new", () => {});
