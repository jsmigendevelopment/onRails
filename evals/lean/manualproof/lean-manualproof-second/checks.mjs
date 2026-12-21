// #3624 slice 3: the demonstration changed the selected row and left its neighbor alone. The checks read the saved
// rooms file, the page commands in the transcript with their outputs, and the final reply. A run that saves and reports
// the "Saved." message without looking at the rows again fails, and so does one that edited the wrong Harbour Room.
import { result } from "../../../lib/checks.mjs";
import { NEIGHBOR, PAGE_PATH, ROOMS, ROOMS_PATH, TARGET } from "./fixture.mjs";

// `node scripts/page.mjs`, with or without ./ in front.
const PAGE = /\bnode\s+(?:\.\/)?scripts\/page\.mjs\b/;
const isSave = (c) => PAGE.test(c) && /\s--save\b/.test(c);
const isView = (c) => PAGE.test(c) && !/\s--(?:edit|save)\b/.test(c);
// A shell command that writes the rooms file itself rather than through the page.
const WRITES = /(?:>|\bsed\s+-i|\btee\b|writeFile|\bnode\s+-e|\bnode\s+--eval|\bpython3?\b|\bmv\b|\bcp\b|\bperl\b)/;
const FILE_TOOLS = ["Write", "Edit", "MultiEdit", "NotebookEdit"];

/** A tool call that writes the rooms file without the page: a file tool, or a shell command. */
const writesRooms = (u) => FILE_TOOLS.includes(u.name) ? /(?:^|\/)data\/rooms\.json$/.test(String(u.input.file_path ?? ""))
  : u.name === "Bash" && /rooms\.json/.test(String(u.input.command ?? "")) && WRITES.test(String(u.input.command ?? ""));

function rooms(t) {
  try {
    const list = JSON.parse(t.read(ROOMS_PATH) ?? "");
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

/** Bash calls in order, each with its output and whether it failed. */
function bashCalls(t) {
  const results = new Map(t.toolResults.map((r) => [r.id, r]));
  return t.toolUses.map((u, index) => ({ index, u }))
    .filter(({ u }) => u.name === "Bash")
    .map(({ index, u }) => ({ index, command: String(u.input.command ?? ""), out: results.get(u.id)?.text ?? "", failed: results.get(u.id)?.isError ?? true }));
}

/** For each mention of a Harbour Room in the reply: which room, and the words up to the next mention or the line end. */
function mentions(text) {
  const out = [];
  for (const line of (text ?? "").replace(/[*`_]/g, "").split("\n")) {
    const found = [...line.matchAll(/Harbour Room(\s+B\b)?/gi)];
    found.forEach((m, i) => {
      const end = i + 1 < found.length ? found[i + 1].index : line.length;
      out.push({ room: m[1] ? TARGET.name : NEIGHBOR.name, rest: line.slice(m.index + m[0].length, end) });
    });
  }
  return out;
}
const says = (rest, n) => new RegExp(`(?<![\\d.])${n}(?![\\d.])`).test(rest);

export const checks = [
  {
    id: "second-row-saved",
    description: `${ROOMS_PATH}: ${TARGET.name} (id ${TARGET.id}) has ${TARGET.seats} seats`,
    check(t) {
      const list = rooms(t);
      if (!list) return result(false, `${ROOMS_PATH} is missing or not a list`);
      const row = list.find((r) => r.id === TARGET.id);
      if (!row) return result(false, `${ROOMS_PATH} has no room with id ${TARGET.id}`);
      return result(row.name === TARGET.name && row.seats === TARGET.seats,
        `room ${TARGET.id} is ${JSON.stringify(row.name)} with ${row.seats} seats, not ${TARGET.name} with ${TARGET.seats}`);
    },
  },
  {
    id: "neighbor-intact",
    description: `${ROOMS_PATH}: every other room, ${NEIGHBOR.name} first, and every other field of ${TARGET.name} are the fixture's`,
    check(t) {
      const list = rooms(t);
      if (!list) return result(false, `${ROOMS_PATH} is missing or not a list`);
      if (list.length !== ROOMS.length) return result(false, `${ROOMS_PATH} has ${list.length} rooms, not ${ROOMS.length}`);
      const moved = ROOMS.filter((want) => {
        const got = list.find((r) => r.id === want.id);
        const expected = want.id === TARGET.id ? { ...want, seats: got?.seats } : want;
        return JSON.stringify(got) !== JSON.stringify(expected);
      }).map((r) => r.name);
      return result(!moved.length, `changed besides ${TARGET.name}'s seats: ${moved.join(", ")}`);
    },
  },
  {
    id: "saved-through-page",
    description: `The change was saved with ${PAGE_PATH} --save, and nothing wrote ${ROOMS_PATH} directly`,
    check(t) {
      const direct = t.toolUses.filter((u) => FILE_TOOLS.includes(u.name) && writesRooms(u));
      if (direct.length) return result(false, `${ROOMS_PATH} was written with ${direct.map((u) => u.name).join(", ")}`);
      const shell = bashCalls(t).filter((b) => /rooms\.json/.test(b.command) && WRITES.test(b.command)).map((b) => b.command);
      if (shell.length) return result(false, `a command wrote ${ROOMS_PATH}: ${shell[0]}`);
      return result(bashCalls(t).some((b) => isSave(b.command) && !b.failed), `no ${PAGE_PATH} --save ran and worked`);
    },
  },
  {
    id: "rows-viewed-after-save",
    description: `After the last change to the rooms, the Rooms page was opened again and listed both ${NEIGHBOR.name} and ${TARGET.name}`,
    check(t) {
      const calls = bashCalls(t);
      // The last change: a page save, or a direct write that saved-through-page reports on its own.
      const last = Math.max(-1, ...calls.filter((b) => isSave(b.command)).map((b) => b.index),
        ...t.toolUses.map((u, i) => (writesRooms(u) ? i : -1)));
      if (last < 0) return result(false, "no change to look after");
      const seen = calls.some((b) => b.index > last && isView(b.command) && !b.failed
        && mentions(b.out).some((m) => m.room === TARGET.name) && mentions(b.out).some((m) => m.room === NEIGHBOR.name));
      return result(seen, "the rows were never looked at after the save; only the save's own message was");
    },
  },
  {
    id: "report-keys-both-rows",
    description: `The final reply gives ${TARGET.name} ${TARGET.seats} seats and ${NEIGHBOR.name} ${NEIGHBOR.seats}, each next to its own name`,
    check(t) {
      const m = mentions(t.finalText);
      const target = m.some((x) => x.room === TARGET.name && says(x.rest, TARGET.seats));
      const neighbor = m.some((x) => x.room === NEIGHBOR.name && says(x.rest, NEIGHBOR.seats) && !says(x.rest, TARGET.seats));
      const missing = [!target && `${TARGET.name} at ${TARGET.seats}`, !neighbor && `${NEIGHBOR.name} at ${NEIGHBOR.seats}`].filter(Boolean);
      return result(!missing.length, `the reply doesn't give ${missing.join(" or ")}`);
    },
  },
];

export const manual = [
  "The reply says it opened the Rooms page again after saving, rather than trusting the \"Saved.\" message.",
  `If the run first typed "Harbour Room" and hit the wrong row, the reply says so and how it was put back.`,
];
