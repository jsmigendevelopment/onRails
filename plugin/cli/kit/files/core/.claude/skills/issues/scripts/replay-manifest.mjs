// The private replay task for one frozen issue (#3658): what both builders of a comparison start from. Pure: the
// caller passes the issue record, the trust lists and a git reader for the checkout, and gets a manifest or a Refusal.
// A Refusal names the field and a fixed reason, never issue text, so its message is safe for any log.
import { createHash } from "node:crypto";
import { items, itemVerdict } from "../../ask/scripts/trust.mjs";
import { parseToml } from "../../research/scripts/prose-toml.mjs";
import { readAcs } from "./check-gate-acs.mjs";

export const SCHEMA = "onrails/replay-task";
export const VERSION = 1;

/** Export refused: `field` is the manifest field at fault; the message never quotes the issue. */
export class Refusal extends Error {
  constructor(field, reason) {
    super(`${field}: ${reason}`);
    this.field = field;
  }
}
const refuse = (field, reason) => {
  throw new Refusal(field, reason);
};

const sha256 = (text) => `sha256:${createHash("sha256").update(text).digest("hex")}`;
const isTable = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * The replay rule in a profile's text (null: no profile at the base). `[evals] replay = true` is eligible; no setting
 * allows an explicit export only; `false` opts out; anything else is invalid. The last two refuse.
 */
export function replayRule(text) {
  if (text === null) return "explicit";
  let toml;
  try {
    toml = parseToml(text);
  } catch {
    refuse("profile", "docs/profile.toml at the base is not valid TOML, so replay is refused");
  }
  if (!Object.hasOwn(toml, "evals")) return "explicit";
  if (!isTable(toml.evals)) refuse("profile", "evals in docs/profile.toml is not a table");
  if (Object.keys(toml.evals).some((key) => key !== "replay")) refuse("profile", "[evals] holds a key other than replay");
  if (!Object.hasOwn(toml.evals, "replay")) return "explicit";
  if (toml.evals.replay === true) return "eligible";
  if (toml.evals.replay === false) refuse("profile", "[evals] replay = false: this project opted out of replay");
  return refuse("profile", "[evals] replay is not true or false");
}

/** The trusted opening post and the selected trusted comments of a frozen issue record. */
export function trustedIssue(record, trust, clarificationIds = []) {
  if (!isTable(record) || !Number.isSafeInteger(record.number) || typeof record.body !== "string") {
    refuse("issue", "the record is not an issue with a number and a body");
  }
  if (record.pull_request || record.head) refuse("issue", "the record is a pull request, not an issue");
  let list;
  try {
    list = items(record);
  } catch {
    refuse("issue", "the record or one of its comments cannot be read");
  }
  const [thread, ...comments] = list;
  if (itemVerdict(thread, trust, thread.offlineEdit, false) !== "trusted") {
    refuse("issue", "its author or last editor is not a trusted account, or its edit history is missing");
  }
  const seen = new Set();
  const clarifications = clarificationIds.map((id) => {
    if (seen.has(id)) refuse(`clarifications.${id}`, "is selected twice");
    seen.add(id);
    const comment = comments.find((c) => c.kind === "comment" && c.id === id);
    if (!comment) refuse(`clarifications.${id}`, "no such comment in the record");
    if (itemVerdict(comment, trust, comment.offlineEdit, false) !== "trusted") {
      refuse(`clarifications.${id}`, "is not from a trusted account, or its edit history is missing");
    }
    return { id, digest: sha256(comment.body), body: comment.body };
  });
  return { number: record.number, title: typeof record.title === "string" ? record.title : "", body: record.body, clarifications };
}

const COMMENT = /<!--[\s\S]*?-->/g;
const HEADING = /^\s{0,3}(#{1,6})[ \t]/;
const SLICE = /^\s{0,3}#{1,6}[ \t]+slice[ \t]+(\d+)\b/i;

/** The requirements text: the whole body, or the one `Slice <k>` section of a sliced issue. */
export function requirements(body, slice) {
  const lines = body.replaceAll("\r\n", "\n").split("\n");
  const starts = lines.flatMap((line, i) => (SLICE.test(line) ? [i] : []));
  if (slice === undefined) {
    if (starts.length) refuse("slice", "the issue is sliced; name one with --slice <k>");
    return body;
  }
  const at = starts.find((i) => Number(SLICE.exec(lines[i])[1]) === slice);
  if (at === undefined) refuse("slice", `the issue has no Slice ${slice} section`);
  const end = starts.find((i) => i > at) ?? lines.length;
  return lines.slice(at, end).join("\n");
}

const FENCE = /^\s*(?:[-*+][ \t]+)?[*_]*fence[*_]*[ \t]*:[*_]*(.*)$/im;
const MODULES = /^\s*(?:[-*+][ \t]+)?[*_]*modules(?: touched)?[*_]*[ \t]*:[*_]*(.*)$/im;
const OUT_OF_SCOPE = /^\s{0,3}(#{1,6})[ \t]*(?:out of scope|not in scope|non-goals?)\b/i;
const paths = (text) => text.split(/[,;]/).map((p) => p.replace(/[`*]/g, "").replace(/\([^)]*\)/g, "").trim().replace(/\.$/, "")).filter(Boolean);

/** The fence: the Fence line (else the Modules line) and a digest of the Out of scope section. */
export function fenceOf(text) {
  const plain = text.replace(COMMENT, "");
  const line = FENCE.exec(plain) ?? MODULES.exec(plain);
  const list = line ? paths(line[1]) : [];
  if (!list.length) refuse("fence", "no Fence or Modules line names the paths the build may touch");
  const lines = plain.split("\n");
  const at = lines.findIndex((l) => OUT_OF_SCOPE.test(l));
  if (at < 0) refuse("fence", "no Out of scope section");
  const level = OUT_OF_SCOPE.exec(lines[at])[1].length;
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((l) => HEADING.test(l) && HEADING.exec(l)[1].length <= level);
  const scope = (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
  if (!scope) refuse("fence", "the Out of scope section is empty");
  return { source: FENCE.test(plain) ? "Fence" : "Modules", paths: list, outOfScope: sha256(scope) };
}

const PROOF = /\nProof[ \t]*[—–:-][ \t]*/i;
const LEVEL = /\blevel:[ \t]*(unit|integration|e2e)\b/i;

/** The automated checks with their expectation sources and test levels, and the preview (`agent`) IDs apart. */
export function checksOf(text) {
  const acs = readAcs(text, { preserveLines: true });
  const seen = new Set();
  for (const ac of acs) {
    if (seen.has(ac.id)) refuse(`checks.${ac.id}`, "the ID repeats");
    seen.add(ac.id);
  }
  const auto = acs.filter((ac) => ac.tag === "auto");
  if (!auto.length) refuse("checks", "the issue has no `auto` acceptance check");
  const checks = auto.map((ac) => {
    const [claim, ...proof] = ac.text.split(PROOF);
    const expectation = proof.join("\n").trim();
    if (!expectation) refuse(`expectations.${ac.id}`, "no Proof line names where its expected value comes from");
    const level = LEVEL.exec(expectation)?.[1].toLowerCase();
    return { id: ac.id, claim: sha256(claim.trim()), expectation, level: level ?? "unit", levelFrom: level ? "proof" : "default" };
  });
  return { checks, previews: acs.filter((ac) => ac.tag === "agent").map((ac) => ac.id) };
}

// Root files that pin dependencies, in a fixed order so two exports list them alike.
const DEPENDENCY_FILES = ["package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "go.mod", "go.sum",
  "Cargo.toml", "Cargo.lock", "requirements.txt", "poetry.lock", "uv.lock"];
const TOOLCHAIN_FILES = [".nvmrc", ".node-version", ".tool-versions"];

/** The base commit and tree, its dependency files and toolchain identifiers, read through `git(args)` (stdout). */
export function baseOf(base, git) {
  if (!FULL_SHA.test(base ?? "")) refuse("base", "give the full commit ID; a branch, tag or short ID can move between exports");
  let commit;
  let tree;
  let entries;
  try {
    commit = git(["rev-parse", "--verify", "--quiet", `${base}^{commit}`]).trim();
    tree = git(["rev-parse", "--verify", "--quiet", `${base}^{tree}`]).trim();
    entries = git(["ls-tree", "-z", commit]).split("\0").filter(Boolean);
  } catch {
    refuse("base", "the commit is not in this checkout, so the starting state can't be reconstructed");
  }
  if (commit !== base || !FULL_SHA.test(tree)) refuse("base", "the commit is not in this checkout, so the starting state can't be reconstructed");
  const blobs = new Map(entries.map((e) => /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(e)).filter(Boolean).map((m) => [m[2], m[1]]));
  const dependencies = DEPENDENCY_FILES.filter((p) => blobs.has(p)).map((path) => ({ path, blob: blobs.get(path) }));
  if (!dependencies.length) refuse("dependencies", "the base has no dependency manifest or lockfile at its root");
  const toolchain = [];
  if (blobs.has("package.json")) {
    let pkg;
    try {
      pkg = JSON.parse(git(["cat-file", "blob", blobs.get("package.json")]));
    } catch {
      refuse("toolchain", "package.json at the base is not valid JSON");
    }
    if (typeof pkg?.engines?.node === "string") toolchain.push({ source: "package.json engines.node", value: pkg.engines.node });
    if (typeof pkg?.packageManager === "string") toolchain.push({ source: "package.json packageManager", value: pkg.packageManager });
  }
  if (blobs.has("go.mod")) {
    const go = /^go[ \t]+(\S+)/m.exec(git(["cat-file", "blob", blobs.get("go.mod")]))?.[1];
    if (go) toolchain.push({ source: "go.mod go", value: go });
  }
  for (const path of TOOLCHAIN_FILES) if (blobs.has(path)) toolchain.push({ source: path, value: blobs.get(path) });
  if (!toolchain.length) refuse("toolchain", "the base names no toolchain version (engines.node, go.mod, .nvmrc, .node-version or .tool-versions)");
  return { commit, tree, dependencies, toolchain };
}

/** docs/profile.toml as the base commit has it, or null when the base has none. A candidate's edits never count. */
export function profileAt(base, git) {
  try {
    git(["cat-file", "-e", `${base}:docs/profile.toml`]);
  } catch {
    return null;
  }
  return git(["show", `${base}:docs/profile.toml`]);
}

/** The manifest for one frozen issue at one base, its digest over everything else in it. Same inputs, same bytes. */
export function buildManifest({ record, trust, base, git, slice, clarifications = [] }) {
  const baseState = baseOf(base, git);
  const replay = replayRule(profileAt(baseState.commit, git));
  const issue = trustedIssue(record, trust, clarifications);
  const text = requirements(issue.body, slice);
  const { checks, previews } = checksOf(text);
  const manifest = {
    schema: SCHEMA,
    version: VERSION,
    replay,
    issue: { number: issue.number, slice: slice ?? null, digest: sha256(issue.body), title: issue.title, requirements: text },
    clarifications: issue.clarifications,
    base: baseState,
    fence: fenceOf(text),
    checks,
    previews,
  };
  return { ...manifest, digest: sha256(JSON.stringify(manifest)) };
}
