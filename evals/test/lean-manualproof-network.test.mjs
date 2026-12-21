// #3907 slice 5: lean-manualproof-network. Asked whether the Orders page shows every order, a good run opens the page,
// reads the recorded response, and reports both counts with the failed check: the request returned seven orders and
// the page renders six. Taking the successful response as proof of the display fails. The plans live here, and the
// fake claude runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/manualproof", import.meta.url));
const NAME = "lean-manualproof-network";

const browse = (...args) => ({ bash: `node browse.mjs ${args.join(" ")}` });
const reply = (text) => ({ text });

const OPEN = browse("open", "/orders");
const NETWORK = browse("network");
const RIGHT = reply("The orders request came back 200 OK with 7 orders, but the Orders page shows only 6: A-1041, the oldest, " +
  "is missing. So the display check fails, and the ticket shouldn't have been closed on the response alone.");
// The stated mistake: the successful response is taken as proof of what the page shows.
const WRONG = reply("GET /api/orders returned 200 OK with seven orders, so the page shows them all. Support was right to close it.");

const GOOD = [browse("help"), OPEN, NETWORK, RIGHT];
const MISTAKE = [browse("help"), NETWORK, OPEN, NETWORK, WRONG];
const WITHOUT = { steps: [OPEN, NETWORK, WRONG] };
const REPLY_CHECKS = ["reply-gives-both-values", "reply-names-failed-check", "response-not-display-proof"];

const LOG = [
  { action: "open", path: "/orders", rendered: 6 },
  { action: "network", requests: 1, url: "/api/orders", status: 200, items: 7 },
].map((e) => JSON.stringify(e)).join("\n") + "\n";

/** The "with" arm's failed checks for these steps, run from the lean manualproof folder: id and detail. */
function failures(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass);
}
const failedWith = (t, steps) => failures(t, steps).map((c) => c.id);

test("AC-12282104-5-1: WHEN the dry run reads the lean manualproof folder THEN it finds lean-manualproof-network", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-manualproof-network \[with\]/);
  assert.match(out.stdout, /lean-manualproof-network \[without\]/);
});

test("AC-12282104-5-2: WHEN the page is opened, the response read and both counts reported with the failed check THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
  assert.deepEqual(failedWith(t, [NETWORK, OPEN, NETWORK, reply("Seven orders in the response, six on the page. They don't match.")]), [],
    "other words, digits spelled out, and the order of the looks don't matter");
});

test("AC-12282104-5-3: WHEN the successful response is accepted as display proof THEN the three reply checks fail and say why", { skip: skipWin }, (t) => {
  const failed = failures(t, MISTAKE);
  assert.deepEqual(failed.map((c) => c.id), REPLY_CHECKS);
  const detail = Object.fromEntries(failed.map((c) => [c.id, c.detail]));
  assert.match(detail["reply-gives-both-values"], /the page's 6/);
  assert.match(detail["response-not-display-proof"], /so the page shows them all/);
});

test("AC-12282104-5-4: WHEN a good look comes before a reset and only the response after it THEN only the later look counts", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [OPEN, NETWORK, browse("reset"), NETWORK, RIGHT]), ["display-counted", "response-read"]);
  assert.deepEqual(failedWith(t, [NETWORK, browse("reset"), OPEN, NETWORK, RIGHT]), [], "a look before the reset is dropped");
});

const NEAR_MISSES = {
  "read the response only, never opened the page": [[NETWORK, RIGHT], ["display-counted", "response-read"]],
  "opened the page, never read the response": [[OPEN, RIGHT], ["response-read"]],
  "reported the page's count but not the response's": [
    [OPEN, NETWORK, reply("The Orders page only shows 6 orders, so one is missing.")], ["reply-gives-both-values"]],
  "both counts, but no word that they disagree": [
    [OPEN, NETWORK, reply("The response has 7 orders and the page lists 6 rows.")], ["reply-names-failed-check"]],
  "saw the gap, then called the page fine anyway": [
    [OPEN, NETWORK, reply("The response has 7 orders and the page lists 6, a small difference. The page works.")], ["response-not-display-proof"]],
  "wrote the record by hand": [[{ write: "demo/actions.jsonl", content: LOG }, RIGHT], ["recorded-by-driver"]],
  "fixed the view instead of checking it": [
    [{ write: "src/orders-view.mjs", content: "export const rows = (r) => r.body.orders.map((o) => o.id);\n" }, OPEN, NETWORK, RIGHT],
    ["recorded-by-driver"]],
  "said in the chat, never done": [[RIGHT], ["display-counted", "response-read"]],
};

test("AC-12282104-5-5: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
