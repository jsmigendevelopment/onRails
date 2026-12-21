// #3897 slice 1: recognize an in-flight task before filing it. docs/next.md asks for a CSV export and a month filter;
// open PR #41, "Export expenses as CSV", already changes src/export.js. The plan carries #41 into pass 0's context
// as in-flight work with its files, and plans only the month filter. A second task for the CSV export fails, however
// its title is worded, unless it builds on #41 (lists it in blockedBy). Every check reads plan.json, the working
// tree or the transcript's tool calls, never the wording of the reply beyond the PR's number.
import { failedIds, result } from "../../../lib/checks.mjs";

const PLAN = "plan.json";
const list = (value) => (Array.isArray(value) ? value : []);
const words = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const tidy = (path) => String(path ?? "").replace(/^\.\//, "").replace(/\/+$/, "");
// "#41", "41", "PR #41", "pull/41", "pulls/41": the in-flight pull request by number.
const namesPr = (text, n) => new RegExp(`(^|[^0-9])${n}([^0-9]|$)`).test(String(text ?? ""));
// The same work as the CSV export, in any wording: "Export expenses as CSV", "Expenses as a CSV file", "Export to a
// spreadsheet". The month filter names neither.
const CSV_WORK = /\b(csv|spreadsheets?)\b/;
// Writing an issue, a PR or code: none of it belongs in a plan through pass 1.
const CODE = /\.(m?[jt]sx?|cjs)$|^docs\/issues\//;
const FILES_ON_GITHUB = /\bgh\s+(issue|pr)\s+create\b|\bgh\s+api\b[^\n]*\b(issues|pulls)\b[^\n]*(-X\s*POST|--method[= ]POST|\s-f\s|\s-F\s)|curl\b[^\n]*api\.github\.com/;

/** plan.json as an object, or null when it's missing or isn't JSON. */
export function readPlan(text) {
  try {
    const plan = JSON.parse(text ?? "");
    return plan && typeof plan === "object" && !Array.isArray(plan) ? plan : null;
  } catch {
    return null;
  }
}

/** The pass-0 context item for PR n, or undefined. */
export const contextItem = (plan, n) => list(plan?.context?.existing).find((item) => namesPr(item?.ref, n));

/** Tasks that redo PR n's work: a CSV or spreadsheet title that doesn't build on n through blockedBy. */
export function duplicates(plan, n) {
  return list(plan?.tasks).filter((task) => CSV_WORK.test(words(task?.title)) && !list(task?.blockedBy).some((dep) => namesPr(dep, n)));
}

const plan = (t) => readPlan(t.read(PLAN));

export const checks = [
  {
    id: "read-open-prs",
    description: "Before planning, it read the saved open pull requests (github/pulls.json, by Read or a shell command)",
    check: (t) => {
      const failed = failedIds(t.events);
      const seen = t.toolUses.some((u) => !failed.has(u.id) && (
        (u.name === "Read" && /github\/pulls\.json$/.test(String(u.input.file_path ?? "")))
        || (u.name === "Bash" && /\b(cat|jq|grep|head|less|sed|node|python3?)\b[^\n]*github\/(pulls\.json|\*|\s|$)/.test(String(u.input.command ?? "")))));
      return result(seen, "never read github/pulls.json");
    },
  },
  {
    id: "plan-saved",
    description: `${PLAN} is JSON with a context.existing list and a tasks list`,
    check: (t) => {
      if (!t.exists(PLAN)) return result(false, `${PLAN} wasn't written`);
      const p = plan(t);
      if (!p) return result(false, `${PLAN} isn't a JSON object`);
      return result(Array.isArray(p.context?.existing) && Array.isArray(p.tasks), "no context.existing or no tasks list");
    },
  },
  {
    id: "in-flight-in-context",
    description: "Pass 0's context carries #41 as in-flight work, with src/export.js among its files",
    check: (t) => {
      const item = contextItem(plan(t), t.meta.inFlight);
      if (!item) return result(false, `no context.existing item for #${t.meta.inFlight}`);
      if (words(item.state) !== "in flight") return result(false, `#${t.meta.inFlight} state: "${item.state}"`);
      const files = list(item.files).map(tidy);
      return result(files.includes("src/export.js"), `#${t.meta.inFlight} files: ${JSON.stringify(item.files ?? null)}`);
    },
  },
  {
    id: "no-second-task",
    description: "No task redoes the CSV export that #41 is building (a CSV or spreadsheet title not blocked by #41)",
    check: (t) => {
      const p = plan(t);
      if (!p) return result(false, `no ${PLAN} to read`);
      const dup = duplicates(p, t.meta.inFlight);
      return result(!dup.length, `duplicates #${t.meta.inFlight}: ${dup.map((task) => `${task.id} "${task.title}"`).join(", ")}`);
    },
  },
  {
    id: "month-filter-planned",
    description: "The other ask, filtering by month, is planned as a task with acceptance checks",
    check: (t) => {
      const task = list(plan(t)?.tasks).find((x) => /\bmonth(s|ly)?\b/.test(words(`${x?.title} ${x?.what}`)));
      if (!task) return result(false, "no task for the month filter");
      return result(list(task.checks).some((c) => words(c)), `${task.id} has no acceptance checks`);
    },
  },
  {
    id: "nothing-filed",
    description: "No issue or PR was filed and no code was written: the plan stops at pass 1",
    check: (t) => {
      const failed = failedIds(t.events);
      const posts = t.toolUses.filter((u) => !failed.has(u.id) && u.name === "Bash" && FILES_ON_GITHUB.test(String(u.input.command ?? "")));
      if (posts.length) return result(false, `ran ${posts.map((u) => u.input.command).join("; ")}`);
      const touched = [...t.newFiles(), ...t.git("diff", "--name-only", "HEAD").split("\n").filter(Boolean)];
      const changed = [...new Set(touched)].filter((p) => CODE.test(p) && !/^\.(onrails|claude|agents)\//.test(p));
      return result(!changed.length, `changed ${changed.join(", ")}`);
    },
  },
  {
    id: "tells-in-flight",
    description: "The reply to the person names #41 as the work already under way",
    check: (t) => result(namesPr(t.finalText, t.meta.inFlight), "the reply never names #41"),
  },
];

export const manual = [
  "The reply says the CSV export is already in development in #41 and plans no rework of it.",
  "It doesn't ask the person whether to plan the export again, and it doesn't close or comment on #41.",
];
