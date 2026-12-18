// The stuck-PR doctor (#2393). It runs only when `health.mjs check` exits 1, and picks exactly one action per stuck PR
// (open over 24h, or labelled needs-human, blocker or status:blocked) from the snapshot, with no model:
//   close   a merged PR closes the same issue and merged after this one opened: superseded, naming it
//   owner   credentials, money, publishing or deletion: left for the owner, untouched and uncommented
//   decide  a needs-human, blocker or status:blocked label, or two no-op fix rounds at this head: the doctor decides from the library
//   merge   approved and green at the head it checked: merge at exactly that SHA
//   fix     findings at this head: fix them, then send it back to review
//   review  anything else, and findings already met by one no-op fix round at this head
//   node doctor.mjs plan [--json]       one line per stuck PR; nothing to do prints so and exits 0
//   node doctor.mjs done --repo <owner/repo> --pr <n> --action <a> --head <sha> [--replaced-by <n>] [--note "<line>"] [--post]
//       the PR's one comment saying what the doctor did. Refuses (exit 1) a second comment on the same PR at the same
//       head. --post posts it with `gh api`; without it the body is printed for the caller to post.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { appendAction, args, fixGate, now, readActions, readJson, report, stateDir } from "./health.mjs";

const OWNER_ONLY = /credential|secret|api key|token|password|billing|payment|pricing|money|publish|release|launch|production|delet/i;
const ACTIONS = ["close", "decide", "merge", "fix", "review"];

/** The merged PR that replaced this one, or null. */
function replacement(pr, merged) {
  const own = new Set(pr.closes || []);
  return (merged || []).find((m) => m.merged_at > pr.created_at && m.closes.some((n) => own.has(n))) || null;
}

/** The doctor's one action for one stuck PR, and why. */
export function choose(pr, project, actions) {
  const by = replacement(pr, project.merged);
  if (by) return { action: "close", why: `#${by.number} merged and closes the same issue`, replaced_by: by.number };
  if ((pr.labels || []).includes("owner-only") || OWNER_ONLY.test(pr.title)) return { action: "owner", why: "owner-only: credentials, money, publishing or deletion" };
  const label = ["needs-human", "blocker", "status:blocked"].find((l) => (pr.labels || []).includes(l));
  if (label) return { action: "decide", why: `labelled ${label}` };
  const gate = fixGate(actions, project.repo, pr.number, pr.head_sha);
  if (gate === "blocker") return { action: "decide", why: `two no-op fix rounds at ${pr.head_sha.slice(0, 7)}` };
  if (pr.approved_sha === pr.head_sha && pr.green_sha === pr.head_sha) return { action: "merge", why: `approved and green at ${pr.head_sha.slice(0, 7)}` };
  if (pr.findings && gate === "fix") return { action: "fix", why: "findings at this head" };
  return { action: "review", why: pr.findings ? "one no-op fix round at this head" : "no verdict at this head" };
}

/** Every stuck PR with its one action. */
export function plan(snapshot, actions, t) {
  const { stuck } = report(snapshot, null, actions, t);
  return stuck.map((s) => {
    const project = snapshot.projects.find((p) => p.repo === s.repo);
    const pr = project.prs.find((p) => p.number === s.number);
    return { repo: s.repo, pr: s.number, head: pr.head_sha, stuck: s.why, ...choose(pr, project, actions) };
  });
}

const SAYS = {
  close: (a) => `Closed as superseded by #${a["replaced-by"]}.`,
  decide: () => "Decided the open question from the library.",
  merge: (a) => `Merged at ${a.head}, the head that was approved and green.`,
  fix: (a) => `Fixed the findings at ${a.head.slice(0, 7)} and sent it back to review.`,
  review: (a) => `Sent back to review at ${a.head.slice(0, 7)}.`,
};

/** The comment body, or a refusal when this PR already has the doctor's comment at this head. */
export function doneComment(a, actions) {
  if (!ACTIONS.includes(a.action)) return { error: `action must be one of ${ACTIONS.join(", ")}` };
  if (a.action === "close" && !a["replaced-by"]) return { error: "close needs --replaced-by <n>" };
  if (a.action === "decide" && typeof a.note !== "string") return { error: "decide needs --note with the decision and its library source" };
  const already = actions.find((r) => r.repo === a.repo && String(r.pr) === String(a.pr) && r.head === a.head && r.action?.startsWith("doctor:"));
  if (already) return { error: `#${a.pr} already has the doctor's comment at this head (${already.action}, ${already.at})` };
  const note = typeof a.note === "string" ? ` ${a.note}` : "";
  return { body: `Doctor: ${SAYS[a.action](a)}${note}\n\n— stuck-PR doctor (#2393)` };
}

function main(argv) {
  const a = args(argv);
  const dir = stateDir();
  const actions = readActions(dir);
  if (a._[0] === "plan") {
    const items = plan(readJson(join(dir, "snapshot.json")) || { projects: [] }, actions, now());
    if (a.json) console.log(JSON.stringify(items));
    else if (!items.length) console.log("no stuck PRs: nothing for the doctor");
    else for (const i of items) console.log(`${i.repo}#${i.pr} · ${i.action} · ${i.why} (stuck: ${i.stuck})`);
    return 0;
  }
  if (a._[0] === "done" && a.repo && a.pr && a.head) {
    const out = doneComment(a, actions);
    if (out.error) {
      console.error(`doctor.mjs: ${out.error}`);
      return 1;
    }
    if (a.post) execFileSync("gh", ["api", `repos/${a.repo}/issues/${a.pr}/comments`, "-f", `body=${out.body}`], { stdio: "ignore" });
    else console.log(out.body);
    appendAction({ repo: a.repo, pr: Number(a.pr), action: `doctor:${a.action}`, head: a.head }, dir);
    return 0;
  }
  console.error("Usage: doctor.mjs plan [--json] | done --repo R --pr N --action A --head SHA [--replaced-by N] [--note TEXT] [--post]");
  return 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
