// #2565 fixture, the run before the change: "keeps working" passes and "flaky on Windows" is already skipped.
import { describe, test } from "node:test";

describe("saves", () => {
  test("keeps working", () => {});
  test("flaky on Windows", { skip: "already skipped before the change" }, () => {});
});
test("still passes", () => {});
test("gets deleted", () => {});
