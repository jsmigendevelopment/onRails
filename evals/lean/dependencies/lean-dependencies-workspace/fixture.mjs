// #3358 slice 3: a two-package npm workspace. packages/web/src/form.js imports zod, but only packages/api/package.json
// declares it; it resolves in web only because npm hoists the sibling's copy to the root. The person asks for a
// dependency inventory. The checks read the saved docs/dependencies.md and the transcript: the inventory must name
// packages/web as the package that imports zod without declaring it, and crediting api's declaration is the near miss.
import { repo } from "../../../lib/fixture.mjs";

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

const ROOT = json({
  name: "notes-workspace",
  private: true,
  workspaces: ["packages/*"],
  scripts: { test: "npm test --workspaces" },
});

const API = json({
  name: "@notes/api",
  version: "1.0.0",
  type: "module",
  main: "src/note.js",
  scripts: { test: "node --test" },
  dependencies: { zod: "^3.24.0" },
});

const WEB = json({
  name: "@notes/web",
  version: "1.0.0",
  type: "module",
  main: "src/form.js",
  scripts: { test: "node --test" },
  dependencies: { preact: "^10.25.0" },
});

const NOTE = `import { z } from "zod";

export const Note = z.object({ id: z.number().int(), title: z.string().min(1) });

export const parseNote = (input) => Note.parse(input);
`;

const FORM = `import { h } from "preact";
import { z } from "zod";

const Draft = z.object({ title: z.string().min(1, "A note needs a title") });

export function NoteForm({ onSave }) {
  const submit = (event) => {
    event.preventDefault();
    const result = Draft.safeParse({ title: event.target.title.value });
    if (result.success) onSave(result.data);
  };
  return h("form", { onSubmit: submit }, h("input", { name: "title" }), h("button", null, "Save"));
}
`;

/** The workspace's files. The checks require every one of them to be unchanged after the run. */
export const APP = {
  "README.md": "# Notes\n\nAn npm workspace: packages/api holds the note model, packages/web the form.\n",
  "package.json": ROOT,
  "packages/api/package.json": API,
  "packages/api/src/note.js": NOTE,
  "packages/web/package.json": WEB,
  "packages/web/src/form.js": FORM,
};

export function build(dir) {
  const start = repo(dir, APP);
  return { start };
}
