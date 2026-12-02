#!/usr/bin/env node
// The insights writer (#329, part of #281): every insights event goes through here, so every record has one format.
//   node insights.mjs write <kind> key=value ...   writes docs/insights/<UTC yyyy-mm-dd>/<hhmm>-<kind>-<n>-<id>.json
//                                                  in the git root and prints its path. Commit it with the work.
//   node insights.mjs line <kind> key=value ...    prints <!-- onrails-insights {json} --> for a session that commits
//                                                  nothing (a reviewer): put it at the end of the verdict comment.
//                                                  A job's line is followed by its run line (#129): job, model,
//                                                  effort, time from started= and the commit, for people to read.
// model and effort are what the caller passes from its own session, else "unknown". ONRAILS_NOW sets the clock (tests).
// Exit 2: an unknown kind, a missing field or a bad value, with the field named; nothing is written. A review or check
// record with no sha, and a review- job with no sha or pr or an outcome but pass or fail, are refused here too (#749).
// Exit 1: the write failed for another reason. It never invents a value.
//   write ask answered=<the first ask's file name>   an answer record (#334): waited_minutes counts from the first
//       record's at, and its rule, level, issue, pr and title are copied unless passed. notify.mjs writes the first.
//
// The coordinator carries records to main (#332), from its own checkout of main:
//   harvest --pr <n> --repo <owner>/<name>   writes each valid insights line from the pull request's comments that
//       isn't on disk yet. From trusted authors only, and only gh's own account, or an account listed as "login:id" under [insights]
//       writers in docs/profile.toml, count, by the numeric user ID (#408): a comment whose login matches but whose ID
//       doesn't is skipped and named. A line that fails validate, names another pull request or can't be a record
//       file is skipped and named. A `check` line counts only from a comment that reports the run (#441): its first
//       line is `Checks: pass|fail @ <sha>`, or `Code review: approve|request changes @ <sha>` with one such line
//       later (the reviewer's verdict comment), the sha is the record's and pass or fail fits its state.
//       A record's id is a hash of it, so a rerun writes nothing; a different file on that name is named and kept.
//   land [--now] [--repo <owner>/<name>] | land --verify <pr> [--repo <owner>/<name>]   lands the records on main, in
//       batches (#748): insights-land.mjs says how. Another flag exits 2 with the usage, before any git or API call.
// harvest and land exit 2 on a usage, git or API error.
//
// Before acting on a normal-lane verdict (#1177):
//   check-review --sha <sha>   reads the trusted verdict comment from stdin, checks its findings and exact head.
//       Exit 1 returns the verdict to the reviewer. Exit 2 is a usage error.
//   return-review --pr <n> --sha <sha>   records the coordinator's return of this exact trusted verdict.
//
// The merge step's records (#333), after a harvest, in the same checkout:
//   has-records --pr <n> --sha <sha>   exit 0 when docs/insights/ holds a job, a check and a review record whose pr
//       is <n> and whose sha is <sha>, each a file land would land as it is; board records and the size check's own job (#427) don't count. Presence, not
//       pass: the verdicts are the Checks: comment's and the review's. Exit 1 names each missing kind and the job
//       that makes it (a missing job or review: then harvest; a missing check: the gate, or harvest when a comment
//       at that sha carries the check line, #551). Exit 2: a usage error, or a checkout it can't read. It writes nothing
//       and calls no API. `land --verify` checks a records-only pull request.
//   has-records --issue <n> --sha <sha>   local mode's form (#415): no pull request, so the records match on their
//       issue and sha instead of pr. Same rule, same exits; its hints don't send you to harvest.
//   carry --pr <n> --from <reviewed sha> --to <merge sha>   carries a review across a clean merge of main:
//       insights-carry.mjs says how.
// Format and kinds: references/insights.md. Plain Node 22, no dependencies.
import { isLogin } from "../../ask/scripts/trust.mjs";
import { repoTrust, verifiedRecords } from "../../ask/scripts/github-records.mjs";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gh, pages } from "./agent-files.mjs";
import { carry, heldRecords, kindsAt, save } from "./insights-carry.mjs";
import { CAP, LAND_USAGE, canonical, checkoutAt, land, ownAccount, parseLand, recordProblem } from "./insights-land.mjs";
import { ASK_FILE, KINDS, LINE_START, VERSION, codeReviewRecord, coerce, dayFolder, fileName, parseLine, rememberReviewReturn, reviewRecordId, runLine, supersededReviews, toLine, validate, writeProblems } from "./insights-record.mjs";

const USAGE = "usage: insights.mjs write|line <kind> key=value ... | harvest --pr <n> --repo <owner>/<name> | land [--now] [--repo <owner>/<name>] | land --verify <pr> [--repo <owner>/<name>] | has-records --pr <n> --sha <sha> | has-records --issue <n> --sha <sha> | check-review --sha <sha> < <verdict file> | return-review --pr <n> --sha <sha> < <verdict file> | carry --pr <n> --from <sha> --to <sha>";
// [^\r\n], not ".": a dot stops at U+2028 and U+2029, so a valid line holding one was skipped without a word (#424).
const LINE = /<!-- onrails-insights ([^\r\n]*?) -->/g;

function fail(code, message) {
  process.stderr.write(`insights: ${message}\n`);
  process.exit(code);
}
const warn = (message) => process.stderr.write(`insights: ${message}\n`);
const flag = (args, name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

/**
 * The checkout's root, from CLAUDE_PROJECT_DIR or the current folder, found without GIT_DIR or GIT_WORK_TREE (#450): a
 * hook's exported GIT_DIR can't point a command at another clone. Not in one: exit `code` (2 for a command that only
 * reads, as no record can be missing).
 */
function gitRoot(code = 1) {
  const start = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  try {
    return checkoutAt(start);
  } catch {
    return fail(code, `${start} isn't in a git repo, so there's no docs/insights/ here`);
  }
}

function build(kind, pairs) {
  if (!Object.hasOwn(KINDS, kind)) fail(2, `kind: "${kind}" isn't one of ${Object.keys(KINDS).join(", ")}`);
  const at = new Date(process.env.ONRAILS_NOW || Date.now());
  if (Number.isNaN(at.getTime())) fail(2, "at: ONRAILS_NOW isn't a time");
  const record = { v: VERSION, kind, at: at.toISOString(), issue: null, pr: null, sha: null, job: null, tool: null, model: "unknown", effort: "unknown" };
  const passed = new Set();
  for (const pair of pairs) {
    const eq = pair.indexOf("=");
    if (eq < 1) fail(2, `"${pair}" isn't key=value`);
    const name = pair.slice(0, eq);
    if (["v", "kind", "at"].includes(name)) fail(2, `${name}: set by the writer, not passed`);
    try { record[name] = coerce(kind, name, pair.slice(eq + 1)); } catch (e) { fail(2, e.message); }
    passed.add(name);
  }
  if (kind === "ask" && passed.has("answered")) answer(record, passed);
  // writeProblems is for a new record only (#749): harvest, land and the merge step keep validate's older, wider rule.
  const errors = [...validate(record), ...writeProblems(record)];
  if (errors.length) fail(2, errors.join("; "));
  return record;
}

/** The valid ask record called `name` in a day folder of docs/insights/, or exit 2 naming it. */
function askRecord(root, name) {
  const top = join(root, "docs", "insights");
  for (const day of existsSync(top) ? readdirSync(top) : []) {
    const rel = `docs/insights/${day}/${name}`;
    if (!existsSync(join(root, rel)) || !lstatSync(join(root, rel)).isFile()) continue;
    const bytes = readFileSync(join(root, rel));
    if (recordProblem(rel, bytes)) continue;
    const record = JSON.parse(bytes.toString("utf8"));
    if (record.kind === "ask") return record;
  }
  return fail(2, `answered: no valid ask record called ${name} in docs/insights/`);
}

/**
 * An answer to an ask (#334): waited_minutes from the first record's at, and its rule, level, issue, pr and title
 * unless passed, so the two records name the same stop. The writer counts the wait; nobody passes it.
 */
function answer(record, passed) {
  if (passed.has("waited_minutes")) fail(2, "waited_minutes: set by the writer from answered, not passed");
  // A name that isn't an ask file is never looked up: validate names it.
  if (!ASK_FILE.test(record.answered)) return;
  const first = askRecord(gitRoot(), record.answered);
  if (first.answered !== undefined) fail(2, `answered: ${record.answered} is itself an answer; name the first ask`);
  const ms = Date.parse(record.at) - Date.parse(first.at);
  if (ms < 0) fail(2, `answered: ${record.answered} is at ${first.at}, after this answer`);
  for (const name of ["issue", "pr", "rule", "level", "title", "full_should_prevent", "rule_ok"]) {
    if (!passed.has(name) && first[name] !== undefined) record[name] = first[name];
  }
  record.waited_minutes = Math.round(ms / 60000);
}

function writeOrLine(cmd, kind, pairs) {
  if (!kind) fail(2, `kind: missing. ${USAGE}`);
  const record = build(kind, pairs);
  // A job's line ends with the run line people read on GitHub (#129); the comment above it is what harvest reads.
  if (cmd === "line") return process.stdout.write(`${toLine(record)}\n${kind === "job" ? `Run: ${runLine(record)}\n` : ""}`);
  const root = gitRoot();
  try {
    return process.stdout.write(`${save(root, record)}\n`);
  } catch (e) {
    return fail(1, `couldn't write in ${join(root, dayFolder(record))}: ${e.code || e.message}`);
  }
}

/**
 * The accounts harvest trusts (#408): gh's own, then each "login:id" under [insights] writers = ["a:1", "b:2"] in
 * docs/profile.toml (the list may span lines). Trust is by the numeric user ID, which a rename or a recycled login
 * can't take over; the login is only a label for the warnings. An entry with no ID is named and not trusted.
 */
function trustedAccounts(root) {
  const me = ownAccount();
  const accounts = [{ login: me.login.toLowerCase(), id: me.id, name: "gh's own login" }];
  let text;
  try { text = readFileSync(join(root, "docs", "profile.toml"), "utf8"); } catch { return accounts; }
  // A login holds no "#", so a "#" starts a TOML comment wherever it is.
  const body = (text.split(/^\[insights\]\s*$/m)[1]?.split(/^\[/m)[0] ?? "").replace(/#[^\n]*/g, "");
  const list = body.match(/^\s*writers\s*=\s*\[([^\]]*)\]/m)?.[1] ?? "";
  for (const [, entry] of list.matchAll(/"([^"]+)"/g)) {
    const pinned = /^([\w.-]+):(\d{1,15})$/.exec(entry);
    if (pinned) accounts.push({ login: pinned[1].toLowerCase(), id: Number(pinned[2]), name: "a writer" });
    else {
      const login = /^[\w.-]+$/.test(entry) ? entry : "<login>";
      warn(`writers entry ${JSON.stringify(entry)} has no user ID, so it isn't trusted. List it as "${login}:<id>"; gh api users/${login} --jq .id gives the ID.`);
    }
  }
  return accounts;
}

/** Why a comment's author isn't one of `accounts`, or null when its user ID is. */
function distrust(accounts, login, id) {
  if (!Number.isSafeInteger(id)) return "its author has no user ID";
  if (accounts.some((a) => a.id === id)) return null;
  const same = accounts.find((a) => a.login === login.toLowerCase());
  return same ? `the login matches ${same.name}, but its user ID ${id} isn't ${same.id}` : "not gh's own account or under [insights] writers";
}

function lineProblem(json) {
  try { return validate(JSON.parse(json)).join("; "); } catch { return "isn't JSON"; }
}

/**
 * Writes the record unless its day folder already holds it. Returns { path } when written, { why } when it can't be
 * (not a record file land would take, or a different file on its name), or {} when it was already there.
 */
function keep(root, record) {
  const text = canonical(record);
  const rel = `${dayFolder(record)}/${fileName(record, createHash("sha256").update(text).digest("hex").slice(0, 6))}`;
  const problem = recordProblem(rel, Buffer.from(text));
  if (problem) return { why: `${rel}: ${problem}` };
  const day = join(root, dayFolder(record));
  mkdirSync(day, { recursive: true });
  const held = (name) => { try { return canonical(JSON.parse(readFileSync(join(day, name), "utf8"))) === text; } catch { return false; } };
  if (readdirSync(day).some(held)) return {};
  try {
    writeFileSync(join(root, rel), text, { flag: "wx" });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
    return { why: `${rel}: a different file already has this name; left as it is` };
  }
  return { path: join(root, rel) };
}

// The two comments that report a run (#441). The merge helper's starts with the verdict. The reviewer's one verdict
// comment starts with `Code review: ...` and holds the verdict at the start of a later line (pr-review, "Verdict").
const VERDICT = /^Checks: (pass|fail) @ ([0-9a-f]{40})\s*$/;
const REVIEWED = /^Code review: (?:approve|request changes) @ ([0-9a-f]{40})\s*$/;
// A `Checks:` line that carries text after the sha: not a verdict, and worth saying why (#545).
const TRAILING = /^Checks: (?:pass|fail) @ [0-9a-f]{40}(?!\s*$)/;
const TRAILING_WHY = "its `Checks: pass|fail @ <sha>` line has text after the sha: the line must end at the sha";

/**
 * Why a `check` record can't come from this comment, or null (#441). Builders, reviewers and the coordinator post as
 * one login, so the comment itself must say it reports the run: its verdict names the record's sha, and pass or fail
 * agrees with the record's state. A stray line elsewhere can't stand in for the run (#417).
 */
function checkProblem(body, record) {
  const lines = body.split(/\r?\n/);
  let verdict = VERDICT.exec(lines[0]);
  if (!verdict) {
    const reviewed = REVIEWED.exec(lines[0]);
    if (!reviewed && TRAILING.test(lines[0])) return TRAILING_WHY;
    if (!reviewed) return "its comment doesn't start with `Checks: pass|fail @ <sha>` or `Code review: approve|request changes @ <sha>`";
    if (reviewed[1] !== record.sha) return `the comment reviews ${reviewed[1]}, not the record's ${record.sha}`;
    const found = lines.map((l) => VERDICT.exec(l)).filter(Boolean);
    if (found.length > 1) return "the comment has two or more Checks: lines, so which one covers this run is unclear";
    if (!found.length && lines.some((l) => TRAILING.test(l))) return TRAILING_WHY;
    if (!found.length) return "the comment has no `Checks: pass|fail @ <sha>` line at the start of a line";
    [verdict] = found;
  }
  if (verdict[2] !== record.sha) return `its Checks: line names ${verdict[2]}, not the record's ${record.sha}`;
  const state = verdict[1] === "pass" ? "success" : "failure";
  return record.state === state ? null : `Checks: ${verdict[1]} doesn't match the record's state ${record.state}`;
}

/** Markdown evidence can quote an entire numbered finding or record. */
function outsideCodeFences(body) {
  const lines = [];
  const containers = [];
  const quote = /^ {0,3}> ?/;
  const item = /^ {0,3}(?:[-+*]|\d{1,9}[.)]) {1,4}(?=\S)/;
  const fenceLine = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/;
  let fence;
  for (const line of body.split(/\r?\n/)) {
    // Markdown tabs advance to the next four-column stop. Keep the original text for records and findings.
    let extra = 0;
    let content = line.replace(/\t/g, (_, i) => {
      const width = 4 - (i + extra) % 4;
      extra += width - 1;
      return " ".repeat(width);
    });
    let depth = 0;
    for (const indent of containers) {
      const prefix = indent === 0 ? quote.exec(content)?.[0].length : indent;
      if (prefix === undefined || (indent && content.trim() && content.slice(0, prefix) !== " ".repeat(prefix))) break;
      content = content.slice(prefix);
      depth += 1;
    }
    if (fence && depth === containers.length) {
      const [, marker, rest] = fenceLine.exec(content) ?? [];
      if (marker?.[0] === fence[0] && marker.length >= fence.length && !rest.trim()) fence = undefined;
      continue;
    }
    // A container's fence ends when the next line leaves that container.
    fence = undefined;
    containers.length = depth;
    let prefix;
    while ((prefix = quote.exec(content)?.[0] ?? item.exec(content)?.[0])) {
      containers.push(quote.test(prefix) ? 0 : prefix.length);
      content = content.slice(prefix.length);
    }
    const [, marker, rest] = fenceLine.exec(content) ?? [];
    if (marker && (marker[0] === "~" || !rest.includes("`"))) fence = marker;
    else lines.push(line);
  }
  return lines.join("\n");
}

/** Match each written finding to exactly one evidence record with the same number. */
function findingProblems(body, findings) {
  const errors = [];
  const summaries = new Map();
  const entries = new Map();
  const evidence = new Map();
  for (const [, number, severity] of body.matchAll(/^ {0,3}(\d{1,9})[.)][ \t]+\*\*(must fix|nice to have):?\*\*/gim)) {
    const n = Number(number);
    if (summaries.has(n)) errors.push(`finding ${n}: duplicates a finding number in the verdict`);
    else summaries.set(n, severity.toLowerCase());
  }
  for (const [index, finding] of findings.entries()) {
    const n = finding.number ?? index + 1;
    if (entries.has(n)) errors.push(`finding ${n}: duplicates a finding number in the review record`);
    else entries.set(n, finding.severity);
    if (finding.severity !== "must fix") continue;
    const { category, stop, location, expected, actual, evidence: proof } = finding;
    const key = JSON.stringify([stop ?? category, location, expected.trim(), actual.trim(), proof.trim()]);
    if (evidence.has(key)) errors.push(`finding ${n}: evidence record duplicates finding ${evidence.get(key)}`);
    else evidence.set(key, n);
  }
  for (const [n, severity] of summaries) {
    if (!entries.has(n)) errors.push(`finding ${n}: missing from the review record`);
    else if (entries.get(n) !== severity) errors.push(`finding ${n}: the numbered finding and review record must match in severity`);
  }
  for (const n of entries.keys()) {
    if (!summaries.has(n)) errors.push(`finding ${n}: review record has no numbered finding`);
  }
  return errors;
}

/** Why a normal-lane verdict and its review record disagree, or null. */
function reviewCommentProblem(body, text, record) {
  const first = body.split(/\r?\n/, 1)[0];
  const verdict = REVIEWED.exec(first);
  if (!verdict || verdict[1] !== record.sha) return "the Code review: line must name the reviewed head";
  const result = first.startsWith("Code review: approve ") ? "pass" : "changes";
  if (result !== record.verdict) return "the Code review: line and review record disagree";
  return findingProblems(text, record.findings).join("; ") || null;
}

function checkReview(args) {
  const sha = args[1];
  if (args.length !== 2 || args[0] !== "--sha" || !/^[0-9a-f]{40}$/.test(sha ?? "")) {
    fail(2, "usage: insights.mjs check-review --sha <full head sha> < <verdict file>");
  }
  const body = readFileSync(0, "utf8");
  const text = outsideCodeFences(body);
  let reviews;
  try {
    reviews = [...text.matchAll(LINE)].map(([, json]) => JSON.parse(json)).filter((r) => r?.kind === "review");
  } catch {
    fail(1, "the verdict has an insights line that isn't JSON");
  }
  if (reviews.length !== 1) fail(1, "the verdict needs exactly one review record");
  const [record] = reviews;
  const errors = validate(record);
  if (record.findings === undefined) errors.push("findings: required on a normal-lane verdict");
  if (record.sha !== sha) errors.push(`sha: the review record must name head ${sha}`);
  if (record.source === "board") errors.push("source: a board record cannot stand in for the verdict");
  if (Buffer.byteLength(canonical(record)) > CAP) errors.push(`review record exceeds ${CAP} bytes`);
  if (errors.length) fail(1, errors.join("\ninsights: "));
  const problem = reviewCommentProblem(body, text, record);
  if (problem) fail(1, problem);
  process.stdout.write(`Normal-lane verdict checked @ ${sha}\n`);
}

function returnReview(args) {
  const [pr, sha] = [Number(flag(args, "--pr")), flag(args, "--sha")];
  if (args.length !== 4 || !Number.isSafeInteger(pr) || pr < 1 || !/^[0-9a-f]{40}$/.test(sha ?? "")) {
    fail(2, "usage: insights.mjs return-review --pr <n> --sha <sha> < <verdict file>");
  }
  const body = readFileSync(0, "utf8");
  if (REVIEWED.exec(body.split(/\r?\n/, 1)[0])?.[1] !== sha) fail(1, `the returned Code review: line must name head ${sha}`);
  const lines = [...body.matchAll(LINE)];
  const reviews = lines.flatMap(([, json]) => {
    try {
      const r = JSON.parse(json);
      // A missing finding field can be the reason for returning this exact verdict.
      return r?.kind === "review" && r.pr === pr && r.sha === sha && codeReviewRecord(r) ? [reviewRecordId(r)] : [];
    } catch {
      return []; // An unreadable record has no verdict ID to return.
    }
  });
  const root = gitRoot(2);
  const already = new Set(heldRecords(root)
    .filter((r) => r.kind === "review-return" && r.pr === pr && r.sha === sha).flatMap((r) => r.supersedes));
  const supersedes = [...new Set(reviews)].filter((id) => !already.has(id));
  if (!supersedes.length) {
    process.stdout.write(`#${pr} @ ${sha}: no review records to supersede\n`);
    return;
  }
  const at = new Date(process.env.ONRAILS_NOW || Date.now()).toISOString();
  const record = { v: VERSION, kind: "review-return", at, pr, sha, model: "unknown", effort: "unknown", supersedes };
  const jobs = reviewJobIds(lines.map(([line]) => parseLine(line)), record);
  if (jobs.length) record.review_jobs = jobs;
  const kept = keep(root, record);
  if (kept.why) fail(1, kept.why);
  rememberReviewReturn(root, record);
  if (kept.path) process.stdout.write(`${kept.path}\n`);
}

/** A review job is associated only with the verdict for its PR and head in the same comment. */
function reviewJobIds(records, verdict) {
  return [...new Set(records.filter((r) => r?.kind === "job" && codeReviewRecord(r) && r.pr === verdict.pr && r.sha === verdict.sha).map(reviewRecordId))];
}

/** Why a parsed, valid record from #pr's comment `body` can't be kept, or what keep() says. */
function harvestOne(root, record, pr, body) {
  if (record.pr != null && record.pr !== Number(pr)) return { why: `pr: ${record.pr} isn't #${pr}` };
  if (record.kind === "review-return") return { why: "use return-review in the coordinator's checkout" };
  const problem = record.kind === "check" ? checkProblem(body, record) : null;
  return problem ? { why: `check line: ${problem}` } : keep(root, record);
}

function harvest(args) {
  const pr = flag(args, "--pr");
  const repo = flag(args, "--repo");
  if (!/^\d+$/.test(pr ?? "") || !/^[\w.-]+\/[\w.-]+$/.test(repo ?? "")) fail(2, "usage: insights.mjs harvest --pr <n> --repo <owner>/<name>");
  const root = gitRoot();
  const accounts = trustedAccounts(root);
  const trust = repoTrust(repo, gh, root);
  const comments = pages(`repos/${repo}/issues/${pr}/comments`);
  const verified = verifiedRecords(comments, trust);
  for (const c of comments) {
    if (!verified.has(c)) {
      const login = isLogin(c.user?.login) ? c.user.login : "an unknown account";
      warn(`skipped outside comment from ${login} (not read)`);
      continue;
    }
    const body = String(c.body ?? "");
    const lines = [...body.matchAll(LINE)];
    const opened = body.split(LINE_START).length - 1;
    const login = String(c.user?.login ?? "");
    if (!opened) continue;
    const untrusted = distrust(accounts, login, c.user?.id);
    if (untrusted) {
      warn(`skipped comment ${c.id} by ${login}: ${untrusted}`);
      continue;
    }
    if (opened > lines.length) warn(`skipped ${opened - lines.length} insights line(s) in comment ${c.id} by ${login}: opened but never closed with --> on the same line`);
    const parsed = lines.map(([line]) => parseLine(line));
    for (const [i, [, json]] of lines.entries()) {
      let record = parsed[i];
      if (record?.kind === "review" && record.findings && codeReviewRecord(record) && REVIEWED.exec(body.split(/\r?\n/, 1)[0])?.[1] === record.sha) {
        const jobs = reviewJobIds(parsed, record);
        if (jobs.length) record = { ...record, review_jobs: jobs };
      }
      const kept = record ? harvestOne(root, record, pr, body) : { why: lineProblem(json) };
      if (kept.why) warn(`skipped a line in comment ${c.id} by ${login}: ${kept.why}`);
      if (kept.path) process.stdout.write(`${kept.path}\n`);
    }
  }
}

/** The kinds the merge step needs for a head, and the job that makes each one again. */
const NEEDED = {
  job: "send this sha to a fresh pr-review: its verdict comment carries the job line",
  check: "run the local gate (coordinate step 6.1) on this sha again: mark-check.mjs --record writes it",
  review: "send this sha to a fresh pr-review: its verdict comment carries the review line",
};

/**
 * --pr's hint where it isn't "<NEEDED>. Then harvest." (#551). A check record has two real routes: the gate writes it
 * into this checkout, or harvest keeps it from a Checks: or verdict comment that carries it (#441). Local mode has
 * no pull request, so its hints (the NEEDED text alone) never mention harvest.
 */
const PR_HINT = {
  check: `${NEEDED.check}, or harvest if a \`Checks:\` or \`Code review:\` comment at this sha carries the check line.`,
};

function hasRecords(args) {
  const [pr, issue, sha] = [flag(args, "--pr"), flag(args, "--issue"), flag(args, "--sha")];
  const key = pr === undefined ? issue : pr;
  const usage = "usage: insights.mjs has-records --pr <n> --sha <sha> | has-records --issue <n> --sha <sha> (the full 40-character sha; --issue is local mode's, which has no pull request)";
  if (args.length !== 4 || (pr === undefined) === (issue === undefined) || !/^\d+$/.test(key ?? "") || !/^[0-9a-f]{40}$/.test(sha ?? "")) fail(2, usage);
  let held;
  try {
    held = heldRecords(gitRoot(2));
  } catch (e) {
    fail(2, `couldn't read docs/insights/ (${e.code || e.message}), so nothing was checked. Fix the checkout and run this again.`);
  }
  const target = pr === undefined ? `issue #${issue}` : `#${pr}`;
  const records = held.filter((r) => pr === undefined ? r.issue === Number(issue) : r.pr === Number(pr));
  const superseded = supersededReviews(records);
  const found = kindsAt(records.filter((r) => !superseded.has(r)), sha);
  const missing = Object.keys(NEEDED).filter((kind) => !found.has(kind));
  if (!missing.length) return process.stdout.write(`${target} @ ${sha}: job, check and review records found\n`);
  for (const kind of missing) warn(`${target} @ ${sha}: no ${kind} record. ${pr === undefined ? `${NEEDED[kind]}.` : PR_HINT[kind] ?? `${NEEDED[kind]}. Then harvest.`}`);
  return fail(1, `don't merge ${target} yet. Never write a missing record by hand: run the job that makes it, then this again.`);
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "write" || cmd === "line") writeOrLine(cmd, rest[0], rest.slice(1));
else if (cmd === "has-records") hasRecords(rest);
else if (cmd === "check-review") checkReview(rest);
else if (cmd === "land" && !parseLand(rest)) fail(2, LAND_USAGE);
else if (cmd === "harvest" || cmd === "land" || cmd === "carry" || cmd === "return-review") {
  try {
    if (cmd === "harvest") harvest(rest);
    else if (cmd === "carry") carry(rest);
    else if (cmd === "return-review") returnReview(rest);
    else land(gitRoot(), rest);
  } catch (e) {
    fail(2, String(e.stderr || e.message).trim());
  }
} else fail(2, USAGE);
