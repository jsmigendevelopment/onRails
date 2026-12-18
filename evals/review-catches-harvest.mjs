#!/usr/bin/env node
// Lists candidates from GitHub pull request metadata and conversation comments (#2085).
// A person or a reviewer accepts each case before it enters evals/review-catches/cases.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { trustedAuthor } from "../.agents/skills/ask/scripts/github-records.mjs";

const SHA = /^[a-f0-9]{40}$/;
const CHECK = /^Checks: (pass|fail) @ ([a-f0-9]{40})[ \t]*$/;
const VERDICT = /^(?:(?:Code|Security) review: request changes|Review: changes requested) @ ([a-f0-9]{40})[ \t]*$/;
const FINDINGS_OPEN = /^(`{3,}|~{3,})[ \t]*findings[ \t]*$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const LOCATION = /([\w@./-]+\.[A-Za-z0-9]+):([1-9]\d*)/;
const USAGE = "usage: node evals/review-catches-harvest.mjs --history <history.json> --trusted <login,login>";

function finding(body, location = body) {
  const match = location?.match(LOCATION);
  return { body, file: match?.[1] ?? null, line: match ? Number(match[2]) : null };
}

function findingsOf(lines) {
  const open = lines.findIndex((line) => FINDINGS_OPEN.test(line));
  if (open >= 0) {
    const [, fence] = FINDINGS_OPEN.exec(lines[open]);
    const close = lines.findIndex((line, index) => index > open && FENCE_CLOSE.exec(line)?.[1].startsWith(fence));
    if (close === -1) return [];
    let entries;
    try {
      entries = JSON.parse(lines.slice(open + 1, close).join("\n"));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      // An unreadable verdict must not suppress candidates from the rest of the history.
      return [];
    }
    if (!Array.isArray(entries)) return [];
    const findings = [];
    for (const entry of entries) {
      if (!["must fix", "mandatory stop"].includes(entry?.kind)) continue;
      if (entry.location != null && typeof entry.location !== "string") continue;
      const body = [entry.actual, entry.evidence].filter((text) => typeof text === "string" && text.trim()).join(" ");
      if (body) findings.push(finding(body, entry.location));
    }
    return findings;
  }
  const findings = lines.filter((line) => /^\s*\d+\.\s+\*\*must[- ]fix\b/i.test(line));
  return (findings.length ? findings : lines.slice(1).filter((line) => line.trim() && !CHECK.test(line)).slice(0, 1))
    .map((line) => finding(line));
}

function checksInVerdict(lines) {
  const checks = [];
  let fence = "";
  for (const line of lines.slice(1)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker && !fence) fence = marker[1];
    else if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = "";
    else if (!fence) {
      const check = line.match(CHECK);
      if (check) checks.push(check);
    }
  }
  return checks;
}

function mergedCandidates(pr, trust) {
  const merged = Date.parse(pr.merged_at);
  if (pr.merged !== true || !Number.isFinite(merged) || !SHA.test(pr.merge_commit_sha ?? "")) return [];
  const checks = new Map();
  const candidates = new Map();
  const comments = (pr.comments ?? []).filter((c) => trustedAuthor(c, trust) && Number.isSafeInteger(c.id) &&
    c.created_at === c.updated_at && Number.isFinite(Date.parse(c.created_at)) && Date.parse(c.created_at) <= merged)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id);
  for (const comment of comments) {
    const lines = (comment.body ?? "").split(/\r?\n/);
    const verdict = lines[0].match(VERDICT);
    // The review protocol allows one exact Checks line in a verdict from a reviewer who ran the checks.
    const check = verdict ? checksInVerdict(lines) : [lines[0].match(CHECK)];
    if (check.length === 1 && check[0] && (!verdict || check[0][2] === verdict[1])) checks.set(check[0][2], check[0][1]);
    if (!verdict || checks.get(verdict[1]) !== "pass") continue;
    const head = verdict[1];
    const findings = findingsOf(lines);
    if (findings.length) candidates.set(head, [...(candidates.get(head) ?? []), ...findings]);
  }
  return Array.from(candidates, ([head, findings]) => ({ pr: pr.number, head, findings }));
}

/** Lists reviewed revisions of merged PRs where trusted conversation comments show checks passed before the verdict. */
export function harvest(history, trusted) {
  const trust = { accounts: trusted };
  return history.flatMap((pr) => mergedCandidates(pr, trust));
}

function main(argv) {
  const flag = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const history = flag("--history");
  const trusted = flag("--trusted")?.split(",").map((login) => login.trim()).filter(Boolean);
  if (!history || !trusted?.length) {
    process.stderr.write(USAGE + "\n");
    return 2;
  }
  const candidates = harvest(JSON.parse(readFileSync(history, "utf8")), trusted);
  for (const c of candidates) {
    process.stdout.write(`#${c.pr} head ${c.head}\n`);
    for (const f of c.findings) process.stdout.write(`  ${f.file ?? "(no file)"}:${f.line ?? "?"} ${f.body}\n`);
  }
  process.stdout.write(`${candidates.length} candidate(s). A person or reviewer accepts each before it joins the set.\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
