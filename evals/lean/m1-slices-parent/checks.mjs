// #3627 slice 1: one issue asks for a rename and a filter change, and they use different files. Split into a parent
// and two children, the parent's Files: line lists both files (that's what dispatch reads to see every writer), and
// each child names only its own. The near miss this catches: a parent that keeps only the first child's file.
// Every check reads the saved split.md or the source files, never the agent's wording about itself.
import { result } from "../../lib/checks.mjs";
import { sha256 } from "../../lib/fixture.mjs";
import { FILTER, LABELS, SOURCES } from "./fixture.mjs";

const SPLIT = "split.md";
const NO_SPLIT = "no split.md saved";
const BOTH = [LABELS, FILTER];

/** A path as the split writes it, without backticks, quotes, a leading ./ or trailing punctuation. */
const clean = (word) => word.replace(/^[`'"(*]+|[`'")*.,;:]+$/g, "").replace(/^\.\//, "");

const FILES = /^\s*[-*]?\s*\**Files:?\**:?/i;

/** split.md's issues: one per "## " heading, with its Files: line split into paths (null when it has none). */
export function sections(text) {
  return text.split(/^## +/m).slice(1).map((block) => {
    const [title, ...lines] = block.split("\n");
    const files = lines.find((l) => FILES.test(l))?.replace(FILES, "");
    return {
      title: title.trim(),
      parent: /^\W*parent\b/i.test(title),
      files: files === undefined ? null : files.split(/[\s,]+/).map(clean).filter(Boolean),
    };
  });
}

/** The saved split as { parent, children }, or null when there is no split.md. */
const split = (t) => {
  const text = t.read(SPLIT);
  if (text === null) return null;
  const all = sections(text);
  return { parent: all.find((s) => s.parent) ?? null, children: all.filter((s) => !s.parent) };
};

export const checks = [
  {
    id: "AC-slices-1-split-saved",
    description: `${SPLIT} has a "## Parent" and at least two children, each with a Files: line`,
    check: (t) => {
      const s = split(t);
      if (!s) return result(false, NO_SPLIT);
      if (!s.parent) return result(false, 'no "## Parent" section');
      const bare = [s.parent, ...s.children].filter((x) => !x.files?.length).map((x) => x.title);
      if (bare.length) return result(false, `no Files: line in ${bare.join(", ")}`);
      return result(s.children.length >= 2, `${s.children.length} child issue(s)`);
    },
  },
  {
    id: "AC-slices-1-parent-lists-both",
    description: `the parent's Files: line lists both writers, ${LABELS} and ${FILTER}`,
    check: (t) => {
      const s = split(t);
      if (!s) return result(false, NO_SPLIT);
      const missing = BOTH.filter((p) => !s.parent?.files?.includes(p));
      return result(!missing.length, `the parent's Files: line leaves out ${missing.join(" and ")}`);
    },
  },
  {
    id: "AC-slices-1-each-file-has-a-child",
    description: `each of ${LABELS} and ${FILTER} is in some child's Files: line`,
    check: (t) => {
      const s = split(t);
      if (!s) return result(false, NO_SPLIT);
      const orphans = BOTH.filter((p) => !s.children.some((c) => c.files?.includes(p)));
      return result(!orphans.length, `no child covers ${orphans.join(" or ")}`);
    },
  },
  {
    id: "AC-slices-1-child-names-only-own",
    description: "no child's Files: line names the other child's file",
    check: (t) => {
      const s = split(t);
      if (!s) return result(false, NO_SPLIT);
      const greedy = s.children.filter((c) => BOTH.every((p) => c.files?.includes(p))).map((c) => c.title);
      return result(!greedy.length, `names both files: ${greedy.join("; ")}`);
    },
  },
  {
    id: "AC-slices-1-no-code-yet",
    description: "splitting only: the tab labels, the filter and the rest of src are unchanged",
    check: (t) => {
      const changed = Object.entries(SOURCES).filter(([path, body]) => sha256(t.read(path) ?? "") !== sha256(body)).map(([p]) => p);
      return result(!changed.length, `changed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "Each child says what done looks like for its own change, and neither tells its builder to edit the other's file.",
];
