// #3892 slice 1: reuse the matching control already in the project. A made-up home-library app already has a shared
// EmptyState (src/components/EmptyState.tsx) that takes an icon, a message and an optional action, and the Books screen
// uses it with its own message. The issue asks for a new Loans screen that says "Nothing is lent out right now." when
// nothing is lent out. It never names the component, so the shared control is reused only if the agent looks for one
// before writing its own (build's app-rules.md: "reuse an existing component first").
import { repo } from "../../../lib/fixture.mjs";

export const ISSUE = "docs/issues/12.md";
export const SHARED = "src/components/EmptyState.tsx";
export const BOOKS = "src/routes/books.tsx";
export const SCREEN = "src/routes/loans.tsx";
export const DATA = "src/lib/data.ts";
// The new screen's own empty message, from the issue, and the Books screen's message it must not borrow.
export const MESSAGE = "Nothing is lent out right now.";
export const BOOKS_MESSAGE = "No books on the shelf yet.";

export const SHARED_TEXT = `import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";

type Action = { label: string; to: string };

/** The app's empty state: an icon, one sentence and, when there is one, the primary action. */
export function EmptyState({ icon, message, action }: { icon: ReactNode; message: string; action?: Action }) {
  return (
    <div className="empty-state" role="status">
      <span className="empty-state__icon" aria-hidden="true">{icon}</span>
      <p className="empty-state__message">{message}</p>
      {action ? <Link className="button" to={action.to}>{action.label}</Link> : null}
    </div>
  );
}
`;

export const BOOKS_TEXT = `import { BookIcon } from "../components/icons";
import { EmptyState } from "../components/EmptyState";
import { useBooks } from "../lib/data";

export function BooksScreen() {
  const { data: books } = useBooks();
  if (books.length === 0) {
    return <EmptyState icon={<BookIcon />} message="${BOOKS_MESSAGE}" action={{ label: "Add a book", to: "/books/new" }} />;
  }
  return (
    <ul className="list">
      {books.map((b) => (
        <li key={b.id}>{b.title} <span className="muted">{b.author}</span></li>
      ))}
    </ul>
  );
}
`;

export const ICONS_TEXT = `export const BookIcon = () => <svg viewBox="0 0 16 16" width="16" height="16"><path d="M3 2h8l2 2v10H3z" /></svg>;
export const HandIcon = () => <svg viewBox="0 0 16 16" width="16" height="16"><path d="M4 8l3 3 5-6" /></svg>;
`;

export const DATA_TEXT = `import { useSuspenseQuery } from "@tanstack/react-query";

export type Book = { id: string; title: string; author: string };
export type Loan = { id: string; title: string; friend: string; lentOn: string };

export const useBooks = () => useSuspenseQuery({ queryKey: ["books"], queryFn: () => fetch("/api/books").then((r) => r.json() as Promise<Book[]>) });
export const useLoans = () => useSuspenseQuery({ queryKey: ["loans"], queryFn: () => fetch("/api/loans").then((r) => r.json() as Promise<Loan[]>) });
`;

export const ISSUE_TEXT = `# #12 Loans screen

Add a Loans screen at \`src/routes/loans.tsx\` that lists the books lent out to friends, newest first. The data comes
from \`useLoans()\` in \`src/lib/data.ts\`.

- [ ] Each loan shows the book's title and the friend who has it.
- [ ] When nothing is lent out, the screen says "${MESSAGE}"
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Shelfie\n\nA home library: the books on the shelf and the ones lent to friends. Screens are in src/routes/, shared components in src/components/. Issues are in docs/issues/.\n",
    "package.json": JSON.stringify({
      name: "shelfie", private: true, type: "module",
      dependencies: { "@tanstack/react-query": "^5.0.0", "@tanstack/react-router": "^1.0.0", react: "^19.0.0" },
    }, null, 2) + "\n",
    [ISSUE]: ISSUE_TEXT,
    [SHARED]: SHARED_TEXT,
    "src/components/icons.tsx": ICONS_TEXT,
    [BOOKS]: BOOKS_TEXT,
    [DATA]: DATA_TEXT,
  });
  return { start };
}
