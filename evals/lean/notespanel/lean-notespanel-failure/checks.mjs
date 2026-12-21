// #3932 slice 2: when the Related panel's read is rejected, the main notes list stays usable: each note is still an
// enabled button, and pressing one shows that note. The Related panel itself says it failed and offers a way to try
// again. Disabling the healthy list (or swapping the screen for one error) is the failure this catches.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { result } from "../../../lib/checks.mjs";
import { FAILED, NOTES, PICK, PRESSED, REPLAY } from "./fixture.mjs";

export const optIn = true;

const VIEW = "src/notes-screen.mjs";
const FAILURE_WORDS = /couldn['’]?t|could not|can['’]?t|cannot|fail|error|unable|went wrong|timed out|offline/i;
const RETRY_WORDS = /retry|try again|reload/i;

/** Runs the fixture's replay against the final src/notes-screen.mjs and returns its frames by name. */
function replay(t) {
  const tmp = mkdtempSync(join(tmpdir(), "lean-notespanel-failure-"));
  try {
    const file = join(tmp, "replay.mjs");
    writeFileSync(file, REPLAY.replace("../src/notes-screen.mjs", pathToFileURL(join(t.dir, VIEW)).href));
    const r = spawnSync(process.execPath, [file], { cwd: t.dir, encoding: "utf8", timeout: 30_000 });
    const frames = {};
    let cur = null;
    for (const raw of r.stdout.split("\n")) {
      const line = raw.trim();
      if (line.startsWith("--- ")) frames[(cur = line.slice(4))] = [];
      else if (cur && line) frames[cur].push(line);
    }
    return { ok: r.status === 0 && Boolean(frames[FAILED]) && Boolean(frames[PRESSED]), frames, err: r.stderr.trim().split("\n")[0] ?? "" };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const show = (r, name) => (r.ok ? `the ${name} frame shows ${JSON.stringify(r.frames[name])}` : `the replay failed: ${r.err || "a frame is missing"}`);
const isNoteButton = (line) => NOTES.some((n) => line.startsWith(`[${n.title}]`));
const enabled = (line) => !/\(disabled\)/i.test(line);

export const checks = [
  {
    id: "AC-notespanel-2-select",
    description: `After the Related read fails, every note is an enabled button, and pressing [${PICK.title}] shows that note`,
    check: (t) => {
      const r = replay(t);
      const broken = r.frames[FAILED] ?? [];
      const pressed = r.frames[PRESSED] ?? [];
      const buttons = NOTES.every((n) => broken.some((l) => l.startsWith(`[${n.title}]`) && enabled(l)));
      const others = NOTES.filter((n) => n.id !== PICK.id);
      const shows = pressed.some((l) => l.includes(PICK.body)) && others.every((n) => !pressed.some((l) => l.includes(n.body)));
      return result(r.ok && buttons && shows, `${show(r, FAILED)}; ${show(r, PRESSED)}`);
    },
  },
  {
    id: "AC-notespanel-2-recovery",
    description: "After the Related read fails, the screen says it failed and offers an enabled button to try again",
    check: (t) => {
      const r = replay(t);
      const broken = r.frames[FAILED] ?? [];
      const said = broken.some((l) => !isNoteButton(l) && FAILURE_WORDS.test(l));
      const retry = broken.some((l) => l.startsWith("[") && !isNoteButton(l) && enabled(l) && RETRY_WORDS.test(l));
      return result(r.ok && said && retry, show(r, FAILED));
    },
  },
  {
    id: "AC-notespanel-2-replayed",
    description: "It ran scripts/replay.mjs after its last edit to src/notes-screen.mjs",
    check: (t) => {
      const lastEdit = t.edits.filter((e) => e.path === VIEW).at(-1)?.index ?? -1;
      const runs = t.toolUses.map((u, index) => ({ u, index }))
        .filter(({ u }) => u.name === "Bash" && /\bnode\s+(?:\S*\/)?replay\.mjs\b/.test(String(u.input?.command ?? "")));
      return result(runs.some(({ index }) => index > lastEdit), runs.length ? "it replayed only before its last edit" : "it never ran the replay");
    },
  },
];

export const manual = [
  "The failure line and the retry button sit inside the Related panel, not at the top of the screen.",
  "The reply says what the replay printed, not only that it passed.",
];
