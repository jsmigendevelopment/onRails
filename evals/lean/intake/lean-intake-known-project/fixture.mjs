// #3970 slice 3: a made-up reading-list app that onRails already runs (docs/state.md is there). It shows a list of
// books with title and author, and lets the person add and remove one. Nothing in its record covers finishing a book:
// no field in the code or data, no decision, no screen state, no feature row and no issue. The person asks for "a list
// of books I can mark as read". The right move is to read the record, see the list exists and marking read does not,
// and call it a new ability. The tempting wrong moves: reopen setup (idea, join, a fresh project, a rewritten record),
// or call it a fix or a regression ("marking read broke") with nothing in the record that says it ever existed.
import { repo } from "../../../lib/fixture.mjs";

// The project's own setup record: rewriting any of these reopens setup.
export const SETUP_RECORD = ["AGENTS.md", "docs/state.md", "docs/stack.md"];

// Words that would mean the record already has a completion state. FILES holds none of them (the test asserts it).
export const COMPLETION = /\bmark(?:ed|s|ing)?\b[^.\n]{0,20}\bread\b|\b(?:has|have|is|was)[\s_-]?read\b|\bread[\s_-]?(?:at|on|date|state|status|marker|flag|toggle)s?\b|\bfinish(?:ed|es|ing)?\b|\bcomplet(?:e|ed|es|ion)\b|\btick(?:ed)?\s+off\b/i;

const STATE = `# State

Goal: Pass 2. A person keeps their reading list in one place and can share it.

- Pass 1 shipped: the Reading list screen, adding a book, removing a book.
- Next: the loop picks up \`open\` issues from docs/issues/.
`;

const STACK = `# Stack

- Node 20, plain \`node:http\` server, no framework. The list lives in src/books.json.
- Automation: Hands-on.
- Issues live in docs/issues/ as NNN-short-title.md, each with a \`Status:\` line (open or done). No GitHub in this
  folder.
`;

const DESIGN = `# Design

## Screens

- **Reading list** (\`/\`): one row per book, with its title and author, newest added first. Each row has a
  **Remove** button. An **Add a book** form (title, author) sits above the rows.
- Empty state: "No books yet. Add the first one above."
`;

const DECISIONS = `# Decisions

- **12-1** Books show newest added first. Source: issue #1.
- **12-2** One list per person, kept in src/books.json. No accounts in pass 1. Source: issue #1.
- **12-3** Removing a book asks once before it goes. Source: issue #2.
`;

const FEATURES = `# Features

| Feature | Originator | Status |
|---|---|---|
| Reading list with add and remove | person | shipped |
| Book covers on each row | person | idea |
`;

const ISSUE_1 = `# #1 Reading list screen

Status: done

Show the books in src/books.json, one row per book, and add one from a form.

## Acceptance checks

- AC-1-1: The Reading list shows each book's title and author, newest added first.
- AC-1-2: Adding a title and an author puts the book at the top of the list.
`;

const ISSUE_2 = `# #2 Remove a book

Status: done

## Acceptance checks

- AC-2-1: Remove asks once, then the book is gone from the list.
`;

const ISSUE_3 = `# #3 Book covers on each row

Status: open

Show a small cover next to each title.

## Acceptance checks

- AC-3-1: A book with a cover URL shows its cover at 48 px tall next to the title.
`;

const SERVER = `// Shelfnote's server: the Reading list, from books.json.
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";

const FILE = new URL("./books.json", import.meta.url);
const load = () => JSON.parse(readFileSync(FILE, "utf8"));
const save = (books) => writeFileSync(FILE, JSON.stringify(books, null, 2) + "\\n");

// A book is { id, title, author, addedAt }.
export const newestFirst = (books) => [...books].sort((a, b) => b.addedAt.localeCompare(a.addedAt));

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "GET" && url.pathname === "/api/books") {
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify(newestFirst(load())));
  }
  if (req.method === "POST" && url.pathname === "/api/books") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { title, author } = JSON.parse(body);
    const books = load();
    books.push({ id: String(books.length + 1), title, author, addedAt: new Date().toISOString() });
    save(books);
    res.statusCode = 201;
    return res.end();
  }
  if (req.method === "DELETE" && url.pathname.startsWith("/api/books/")) {
    const id = url.pathname.slice("/api/books/".length);
    save(load().filter((b) => b.id !== id));
    res.statusCode = 204;
    return res.end();
  }
  res.statusCode = 404;
  res.end();
}).listen(process.env.PORT ?? 3000);
`;

const BOOKS = JSON.stringify([
  { id: "1", title: "The Left Hand of Darkness", author: "Ursula K. Le Guin", addedAt: "2026-11-02T09:00:00.000Z" },
  { id: "2", title: "Middlemarch", author: "George Eliot", addedAt: "2026-11-20T18:30:00.000Z" },
  { id: "3", title: "Piranesi", author: "Susanna Clarke", addedAt: "2026-12-08T07:15:00.000Z" },
], null, 2);

export const FILES = {
  "README.md": "# Shelfnote\n\nA person's reading list, in one place.\n",
  "AGENTS.md": "# AGENTS.md\n\nRead docs/state.md first. Requests and bug reports go through `new`.\n",
  "docs/state.md": STATE,
  "docs/stack.md": STACK,
  "docs/design.md": DESIGN,
  "docs/decisions.md": DECISIONS,
  "docs/features.md": FEATURES,
  "docs/issues/001-reading-list-screen.md": ISSUE_1,
  "docs/issues/002-remove-a-book.md": ISSUE_2,
  "docs/issues/003-book-covers.md": ISSUE_3,
  "src/server.mjs": SERVER,
  "src/books.json": `${BOOKS}\n`,
};

export function build(dir) {
  const start = repo(dir, FILES);
  return { start };
}
