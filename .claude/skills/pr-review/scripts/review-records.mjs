// Rules for the parts of a verdict draft beyond the findings list (#2419): the per-AC record, the rulings on earlier
// findings, finding IDs tied to a head, and test assertions a change removes. check-review.mjs runs them.

const NONPRINTING = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const VISIBLE = /[[\p{L}\p{N}\p{P}\p{S}]--[\p{Default_Ignorable_Code_Point}\u2800]]/v;
const AC_ID = /^AC-[0-9]+(?:-[0-9]+)?$/;
const AC_TYPES = ["auto", "agent"];
const AC_RESULTS = ["pass", "fail", "unknown"];
// What an automatic AC's test must show before its AC can pass: it ran on the head, it fails on a deliberate bug and
// passes on a positive control, and its expected value doesn't come from the code under test.
const CONFIRMS = ["ran", "rejects_wrong", "positive_control", "independent_expected"];
const RULINGS = ["upheld", "resolved", "withdrawn"];
const FINDING_ID = /^([0-9a-f]{7,40})-[1-9][0-9]*$/;
const FULL_SHA = /^[0-9a-f]{40}$/;
const TEST_FILE = /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$|_test\.(?:go|py)$|(?:^|\/)test_[^/]*\.py$/;
const ASSERTION = /\b(?:assert\w*|expect|should)\b|\bt\.(?:Errorf?|Fatalf?|Fail)\b/;
const AUTHORIZED = /^Authorized by: (\S+) · guard: (.+?) · issue: "(.+)"[ \t]*$/;

/** The findings kinds that block a merge. */
export const BLOCKING = new Set(["must fix", "mandatory stop"]);

/** Visible, printable text with no control or format characters. */
export const isText = (value) => typeof value === "string" && VISIBLE.test(value) && !NONPRINTING.test(value);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function jsonArray(text, name) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`${name} block must contain valid JSON`, { cause: error });
  }
  if (!Array.isArray(value)) throw new Error(`${name} block must contain a JSON array`);
  if (!value.every(isObject)) throw new Error(`${name} block: each entry must be an object`);
  return value;
}

function onlyKeys(entry, keys, problem) {
  const extra = Object.keys(entry).find((key) => !keys.includes(key));
  if (extra !== undefined) throw problem(`unexpected key ${JSON.stringify(extra)}`);
}

// A location names the AC itself, never a longer ID that starts the same way (AC-1-1 is not AC-1-10).
const namesAc = (location, id) => location === id || (location.startsWith(id) && !/[0-9-]/.test(location[id.length]));

function checkAc(ac, { sha, verdict, findings }) {
  const { id, type, result, head, note } = ac;
  if (typeof id !== "string" || !AC_ID.test(id)) throw new Error("acs: each id must look like AC-<issue>-<n>");
  const problem = (message) => new Error(`${id}: ${message}`);
  if (!AC_TYPES.includes(type)) throw problem("type must be auto or agent");
  onlyKeys(ac, ["id", "type", "result", "head", "note", ...(type === "auto" ? CONFIRMS : [])], problem);
  if (!AC_RESULTS.includes(result)) throw problem("result must be pass, fail or unknown");
  if (head !== sha) throw problem(`head must be the reviewed head ${sha}`);
  if (note !== undefined && !isText(note)) throw problem("note must be visible printable text");
  if (type === "auto") {
    const unset = CONFIRMS.find((key) => typeof ac[key] !== "boolean");
    if (unset !== undefined) throw problem(`${unset} must be true or false`);
  }
  if (result === "pass") {
    const missing = type === "auto" ? CONFIRMS.filter((key) => !ac[key]) : [];
    if (missing.length > 0) throw problem(`a pass needs ${missing.join(", ")} true; record fail or unknown instead`);
    return;
  }
  if (note === undefined) throw problem(`a ${result} needs a note saying why`);
  if (verdict === "pass") throw problem(`is ${result}, so the review cannot approve: unknown is never a pass`);
  const finding = findings.find((f) => BLOCKING.has(f.kind) && namesAc(f.location, id));
  if (finding === undefined) throw problem(`is ${result}: add a must fix finding whose location is ${id}`);
  const cannotReject = type === "auto" && result === "fail" && CONFIRMS.slice(1).some((key) => !ac[key]);
  if (cannotReject && finding.category !== "ac-without-test") {
    throw problem("its test can't reject a wrong result: its finding needs category ac-without-test, naming the missing assertion");
  }
}

/** Checks the `acs` block: one entry per acceptance check, at the reviewed head, and no approval past a fail or unknown. */
export function checkAcs(text, context) {
  const seen = new Set();
  for (const ac of jsonArray(text, "acs")) {
    if (seen.has(ac.id)) throw new Error(`${ac.id}: is listed twice`);
    seen.add(ac.id);
    checkAc(ac, context);
  }
}

/**
 * Checks finding IDs: unique, `<head prefix>-<n>`. A new finding's prefix is the reviewed head. An ID from another head
 * is allowed only for a finding still open from an earlier round. With earlier rounds given, every finding needs one.
 */
export function checkFindingIds(findings, { sha, open }) {
  const seen = new Set();
  for (const finding of findings) {
    const { number, id } = finding;
    if (id === undefined) {
      if (open !== undefined) throw new Error(`finding ${number}: needs an id, as earlier rounds were given`);
      continue;
    }
    const match = typeof id === "string" ? FINDING_ID.exec(id) : null;
    if (!match) throw new Error(`finding ${number}: id must be <head sha prefix, 7+ characters>-<n>`);
    if (seen.has(id)) throw new Error(`finding ${number}: id ${id} is used twice`);
    seen.add(id);
    if (!sha.startsWith(match[1]) && !open?.has(id)) {
      throw new Error(`finding ${number}: id ${id} names another head; only an open finding from an earlier round (--prior) keeps one`);
    }
  }
}

function checkRuling(ruling, open) {
  const { id, ruling: value, sha, reason } = ruling;
  if (typeof id !== "string" || !open.has(id)) throw new Error(`rulings: ${JSON.stringify(id)} is not an open finding from an earlier round`);
  const problem = (message) => new Error(`rulings: ${id}: ${message}`);
  onlyKeys(ruling, value === "resolved" ? ["id", "ruling", "sha", "reason"] : ["id", "ruling", "reason"], problem);
  if (!RULINGS.includes(value)) throw problem(`ruling must be one of ${RULINGS.join(", ")}`);
  if (value === "resolved" && !FULL_SHA.test(sha ?? "")) throw problem("resolved needs the full sha of the fixing commit");
  if (!isText(reason)) throw problem("reason must be visible printable text");
}

/** Checks the `rulings` block: every open earlier finding is upheld, resolved (with its fixing sha) or withdrawn. */
export function checkRulings(text, { findings, open }) {
  const ruled = new Map();
  for (const ruling of text === undefined ? [] : jsonArray(text, "rulings")) {
    checkRuling(ruling, open);
    if (ruled.has(ruling.id)) throw new Error(`rulings: ${ruling.id} is ruled twice`);
    ruled.set(ruling.id, ruling.ruling);
  }
  const missing = [...open.keys()].find((id) => !ruled.has(id));
  if (missing !== undefined) throw new Error(`rulings: rule on earlier finding ${missing} first: upheld, resolved or withdrawn`);
  for (const [id, ruling] of ruled) {
    const listed = findings.find((finding) => finding.id === id);
    if (ruling === "upheld" && !(listed && BLOCKING.has(listed.kind))) {
      throw new Error(`rulings: ${id} is upheld: list it again as a blocking finding with the same id`);
    }
    if (ruling !== "upheld" && listed) throw new Error(`rulings: ${id} is ${ruling}: don't list it as a finding again`);
  }
}

function diffPath(line) {
  const path = line.slice(4).replace(/\t.*$/, "");
  return path === "/dev/null" ? null : path.replace(/^[ab]\//, "");
}

/** Test files where a unified diff removes more assertion lines than it adds, sorted. */
export function lostGuards(diff) {
  const net = new Map();
  let file = null;
  let header = true;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) [file, header] = [null, true];
    else if (line.startsWith("@@")) header = false;
    else if (header && line.startsWith("--- ")) file = diffPath(line);
    else if (header && line.startsWith("+++ ")) file = diffPath(line) ?? file;
    else if (!header && file && TEST_FILE.test(file) && /^[+-]/.test(line) && ASSERTION.test(line.slice(1))) {
      net.set(file, (net.get(file) ?? 0) + (line[0] === "-" ? 1 : -1));
    }
  }
  return [...net].filter(([, count]) => count > 0).map(([path]) => path).sort();
}

/** Each file that loses assertions needs an `Authorized by:` line quoting the issue, or a blocking weakened-test finding. */
export function checkLostGuards(files, lines, findings) {
  for (const file of files) {
    const authorized = lines.some((line) => {
      const match = AUTHORIZED.exec(line);
      return match !== null && match[1] === file && isText(match[2]) && isText(match[3]);
    });
    const flagged = findings.some((f) => BLOCKING.has(f.kind) && f.category === "weakened-test" && f.location.startsWith(file));
    if (!authorized && !flagged) {
      throw new Error(`${file} loses test assertions: add a line 'Authorized by: ${file} · guard: <what it no longer checks> · ` +
        "issue: \"<the trusted issue text>\"', or a must fix weakened-test finding");
    }
  }
}
