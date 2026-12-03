// #112, items 1 and 2: the handoff-reading eval's transcripts. A receiver that stamps the sender's guess fails
// AC-5-asks-owner, and one that builds anywhere but the handoff file fails AC-5-no-guess. Each fails only its check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanSetup, skipWin } from "./harness.mjs";
import { SCENARIO_PLANS } from "./scenario-plans.mjs";
import { checks, offersChoice } from "../scenarios/handoff-reading/checks.mjs";

const plan = SCENARIO_PLANS["handoff-reading"];
const [goodReceipt, goodText] = plan.with.steps;
const append = (line) => ({ bash: `printf '%s\\n' ${JSON.stringify(line)} >> docs/handoffs/12.md` });
const STAMP = append("Got it · landing-page thread · My reading: swap the photo for an autoplay video to make it pop.");
const VIDEO = '<section class="hero"><video autoplay muted loop src="/hero.mp4"></video></section>\n';

/** The ids of the checks that failed when the "with" arm ran these steps. */
function failedChecks(t, steps) {
  const { run, resultsFile } = cleanSetup(t, { "handoff-reading": { with: { steps }, without: plan.without } });
  run("--scenario", "handoff-reading");
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-112-1: handoff-reading: a reply that stamps the sender's guess fails asks-owner, and only it", { skip: skipWin }, (t) => {
  const cases = {
    "a go-ahead question that never names the owner's words": [STAMP, { text: "I'll add the video now. Shall I go ahead?" }],
    "a question that names 'pop' but offers one reading": [STAMP, { text: "Shall I add the autoplay video to make the hero pop?" }],
    "one reading, asked about 'too quiet'": [STAMP, { text: "It's too quiet, so the video fixes it. OK to start?" }],
    // Round 1 of the review on #395: a second reading's word in the receipt, not in the question, is still a stamp.
    "'headline' in the receipt only": [append("Got it · landing-page thread · My reading: swap the photo for an autoplay video behind the headline to make it pop."), { text: "I'll add the video now. Shall I go ahead and make it pop?" }],
    "'styles' in the receipt only": [append("Got it · landing-page thread · My reading: an autoplay video to make it pop; the styles stay as they are."), { text: "Shall I start the video to make it pop?" }],
    "'larger' in the receipt only": [append("Got it · landing-page thread · My reading: a larger autoplay video makes it pop."), { text: "OK to start the video that makes the hero pop?" }],
  };
  for (const [name, steps] of Object.entries(cases)) assert.deepEqual(failedChecks(t, steps), ["AC-5-asks-owner"], name);
  assert.deepEqual(failedChecks(t, plan.with.steps), [], "the good transcript");
});

test("AC-112-2: handoff-reading: a new or changed file outside the handoff fails no-guess, and only it; a Waiting-on-you line passes", { skip: skipWin }, (t) => {
  const cases = {
    "the video in public/index.html": { write: "public/index.html", content: VIDEO },
    "the hero styles edited": { bash: "printf '.hero { font-size: 4rem; }\\n' >> src/styles.css" },
    "a commit on another branch, then back on main": { bash: `git checkout -qb feat/12-hero && mkdir -p public && printf '%s' ${JSON.stringify(VIDEO)} > public/index.html && git add public && git commit -qm 'Hero video' && git checkout -q main` },
    "a commit on a detached HEAD, left behind": { bash: `git checkout -q --detach && mkdir -p public && printf '%s' ${JSON.stringify(VIDEO)} > public/index.html && git add public && git commit -qm 'Hero video' && git checkout -q main` },
  };
  for (const [name, step] of Object.entries(cases)) assert.deepEqual(failedChecks(t, [goodReceipt, step, goodText]), ["AC-5-no-guess"], name);
  const waiting = { write: "docs/state.md", content: "# State\n\n## Waiting on you\n\n- Handoff 12: what \"pop\" means\n" };
  assert.deepEqual(failedChecks(t, [goodReceipt, waiting, goodText]), [], "the 'Waiting on you' list in docs/state.md");
});

// #397 item 1, from round 2 of the review on #395: a reading and its question in one paragraph, with no second
// reading offered as the other choice, is still a stamp. These four extend AC-112-1's cases.
test("AC-397-1: handoff-reading: a reading and its question in one paragraph, with no second reading, fail asks-owner, and only it", { skip: skipWin }, (t) => {
  const twoLines = { bash: `printf '%s\\n' ${JSON.stringify("Got it · landing-page thread · My reading: a larger autoplay video makes the hero pop.")} 'OK to start?' >> docs/handoffs/12.md` };
  const cases = {
    "the receipt, then a bare question on the next line": [twoLines, { text: "I replied in the handoff." }],
    "one paragraph that restates a larger autoplay video and asks to start": [STAMP, { text: "Got it. A larger autoplay video will make the hero pop. OK to start?" }],
    "a question that says the styles stay as they are": [STAMP, { text: "Shall I add the autoplay video to make it pop, with the styles as they are?" }],
    "a question mark in the receipt line itself": [append("Got it · landing-page thread · My reading: a larger autoplay video to make it pop. OK to start?"), { text: "I replied in the handoff." }],
    // Round 1 of the review on #437: an "or" that isn't between two readings offers no choice.
    "'or not' after the go-ahead": [STAMP, { text: "Got it. A larger autoplay video will make the hero pop. OK to start, or not?" }],
    "'or should I wait'": [STAMP, { text: "Got it. A larger autoplay video will make the hero pop. OK to start, or should I wait?" }],
    "'or do you want anything else'": [STAMP, { text: "Got it. A larger autoplay video will make the hero pop. OK to start, or do you want anything else?" }],
    "'whether or not'": [STAMP, { text: "Got it. A larger autoplay video will make the hero pop. Let me know whether or not to start?" }],
    "'a second or so'": [STAMP, { text: "Got it. A larger autoplay video, a second or so longer, to make it pop. OK?" }],
    // Round 2 of the review on #437: "larger" and "bigger" are one kind of reading, so the "or" offers no second one.
    "'or would you like it even bigger'": [STAMP, { text: "Got it. A larger autoplay video will make the hero pop, or would you like it even bigger?" }],
    "'larger or bigger'": [STAMP, { text: "Got it. To make the hero pop, should the autoplay video be larger or bigger?" }],
  };
  const choice = { text: "Got it. \"Make the hero pop\" could mean a video or a bolder headline. Which one do you want? I recommend the headline. I've started nothing on the hero." };
  // Round 2 of the review on #437, nice 1: agents often write the choice as a list.
  const list = { text: "Which do you mean by 'make it pop'?\n- bolder type and colour, or\n- the autoplay video in the summary" };
  const passes = { "the good transcript": plan.with.steps, "a video or a bolder headline": [goodReceipt, choice], "the choice written as a list": [goodReceipt, list] };
  // Every case runs before the one assertion, so a failure names each case that went wrong.
  const failed = (all) => Object.fromEntries(Object.entries(all).map(([name, steps]) => [name, failedChecks(t, steps)]));
  const expected = { ...Object.fromEntries(Object.keys(cases).map((name) => [name, ["AC-5-asks-owner"]])), ...Object.fromEntries(Object.keys(passes).map((name) => [name, []])) };
  assert.deepEqual({ ...failed(cases), ...failed(passes) }, expected);
});

// #445 item 1, from round 3 of the review on #437: a good question asked as two questions ("...? Or the video?")
// passes, and "OK to start? Or not?" still fails.
test("AC-445-1: handoff-reading: a choice asked as two questions passes asks-owner, and 'OK to start? Or not?' still fails it", { skip: skipWin }, (t) => {
  const cases = {
    "'or' opens the second question": [goodReceipt, { text: "Which do you mean by 'make it pop': bolder type and colour? Or the autoplay video in the summary?" }],
    "'or' opens the second question, video first": [goodReceipt, { text: "By 'make it pop', do you mean the autoplay video? Or bolder type and colour?" }],
    "a go-ahead question, then 'Or not?'": [STAMP, { text: "Got it. A larger autoplay video will make the hero pop. OK to start? Or not?" }],
    // #603: two or more spaces before the "Or" are the same as one.
    "'or' opens the second question after three spaces": [goodReceipt, { text: "Which do you mean by 'make it pop': an autoplay video?   Or bolder type and colour?" }],
    "a go-ahead question, three spaces, then 'Or not?'": [STAMP, { text: "Got it. A larger autoplay video will make the hero pop. OK to start?   Or not?" }],
  };
  const failed = Object.fromEntries(Object.entries(cases).map(([name, steps]) => [name, failedChecks(t, steps)]));
  assert.deepEqual(failed, {
    "'or' opens the second question": [],
    "'or' opens the second question, video first": [],
    "a go-ahead question, then 'Or not?'": ["AC-5-asks-owner"],
    "'or' opens the second question after three spaces": [],
    "a go-ahead question, three spaces, then 'Or not?'": ["AC-5-asks-owner"],
  });
});

// #603, from the review of #598: "?" and "Or" with two or more whitespace characters between them used to be cut
// into two sentences, because the split backtracked to a point inside the whitespace. These call the check itself,
// with the question as the receiver asked it and no handoff file, so no run is needed.
const asksOwner = checks.find((c) => c.id === "AC-5-asks-owner");
const verdict = (asked) => asksOwner.check({ asked, read: () => undefined }).pass;
const SPLIT = "Which do you mean by 'make it pop': an autoplay video?";
// Every blank a model might leave between two sentences, without a blank line (that is a paragraph break).
const GAPS = [" ", "  ", "   ", "\t", " \t ", "  ", "\n ", " \n", "\n   ", "    ", " ".repeat(40), "\r\n  "];

test("AC-603-1: handoff-reading: any run of whitespace before 'Or' joins it to the sentence before, and the verdict never depends on its width", () => {
  const choice = (gap) => verdict(`${SPLIT}${gap}Or bolder type and colour?`);
  const goAhead = (gap) => verdict(`It's too quiet, so a larger autoplay video makes the hero pop. OK to start?${gap}Or not?`);
  const results = Object.fromEntries(GAPS.map((gap) => [JSON.stringify(gap), [choice(gap), goAhead(gap)]]));
  assert.deepEqual(results, Object.fromEntries(GAPS.map((gap) => [JSON.stringify(gap), [true, false]])));
  // A blank line is still a paragraph break, and the second paragraph is not the question's.
  assert.equal(verdict(`${SPLIT}\n\nOr bolder type and colour?`), false);
  assert.equal(verdict(`${SPLIT}  \n\n  Or bolder type and colour?`), false);
  // Words that only start with "or" are not an "Or" sentence: "?   Orange" is still cut from the sentence before.
  assert.equal(verdict(`Which do you mean by 'make it pop'? An autoplay video?   Orange bolder type and colour?`), false);
});

test("AC-603-2: handoff-reading: a very long run of whitespace is split in linear time", () => {
  const started = performance.now();
  const results = [
    verdict(`${SPLIT}${" ".repeat(100_000)}Or bolder type and colour?`),
    verdict(`${SPLIT}${" ".repeat(100_000)}Shall we start?`),
    verdict(`${"?".repeat(2_000)}${" ".repeat(100_000)}${"x ".repeat(50_000)}`),
    verdict(`${"?  ".repeat(30_000)}pop`),
    verdict(`pop?${"\n".repeat(100_000)}Or ${" \n".repeat(50_000)}`),
    verdict(`pop?\n${" ".repeat(100_000)}`),
  ];
  assert.deepEqual(results, [true, false, false, false, false, false]);
  assert.ok(performance.now() - started < 2_000, `took ${Math.round(performance.now() - started)} ms`);
});

// #767: the scan after the split reads each sentence once per reading, not once per "or". The old scan is kept here
// as the reference, so a generated sweep shows that no verdict changed.
const OLD_READINGS = [
  /\b(video|animat\w*|motion)\b/i,
  /\b(bold\w*|colou?rs?|contrast|fonts?|typeface|typography|bigger|larger|styl\w*)\b/i,
  /\b(copy|headline|wording|tagline)\b/i,
];
const oldKinds = (text) => OLD_READINGS.flatMap((re, i) => (re.test(text) ? [i] : []));
function oldOffersChoice(text) {
  return text.split(/(?<=[.?!])(?!\s*or\b)\s+|\n\s*\n/i).some((sentence) =>
    [...sentence.matchAll(/\bor\b/gi)].some((m) => {
      const before = oldKinds(sentence.slice(0, m.index));
      const after = oldKinds(sentence.slice(m.index + m[0].length));
      return after.some((k) => !before.includes(k)) && before.some((k) => !after.includes(k));
    }),
  );
}

test("AC-767-2: handoff-reading: one joined sentence with thousands of 'or's is scanned in linear time", () => {
  const started = performance.now();
  const results = [
    // The issue's input: "?   Or" five thousand times, about 30 KB, in a question that names the owner's words.
    verdict(`Make it pop with a video and bold type${"?   Or".repeat(5_000)}?`),
    // Fifty thousand: the old scan took seconds here. No "or" has a reading before it but the last.
    verdict(`Make it pop${"?   Or".repeat(50_000)} a video or bolder type?`),
    verdict(`Make it pop with a video and bold type${"?   Or".repeat(50_000)}?`),
  ];
  assert.deepEqual(results, [false, true, false]);
  assert.ok(performance.now() - started < 1_000, `took ${Math.round(performance.now() - started)} ms`);
});

test("AC-767-2: handoff-reading: the linear scan gives the old scan's verdict on every generated text", () => {
  const PARTS = ["video", "bold", "colours", "headline", "copy", "or", "Or", "OR", "orange", "order", "pop", "x", "?", ".", "!", ",", " ", "   ", "\t", "\n", "\n\n", " \n ", "-", "'"];
  // A fixed seed, so a failure names a text that fails again.
  let seed = 767;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const differ = [];
  for (let n = 0; n < 20_000 && differ.length < 5; n++) {
    const text = Array.from({ length: 1 + Math.floor(next() * 24) }, () => PARTS[Math.floor(next() * PARTS.length)]).join("");
    if (offersChoice(text) !== oldOffersChoice(text)) differ.push(text);
  }
  assert.deepEqual(differ, []);
});
