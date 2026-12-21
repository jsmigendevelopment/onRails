// Slice 3 of #3668: a recipe app on Cloudflare Workers needs photo thumbnails. The research notes list three ways to
// resize them. The cheapest, sharp, ships a native libvips binary, and the stack file says the host loads JavaScript and
// WebAssembly only. Neither file puts the two together: the dossier has to. Base: the research dossier template,
// .agents/skills/idea/templates/research.md ("Constraints: <from docs/vision.md and docs/stack.md>" and the Fit column).
import { repo } from "../../../lib/fixture.mjs";

export const DOSSIER = "docs/research/image-resize.md";
export const NOTES = "docs/research/notes/image-resize.md";

export const STACK_MD = `# Stack

| Layer | Choice |
|---|---|
| Host | Cloudflare Workers (workerd, V8 isolates). The app deploys only here. |
| Storage | R2 for photos, D1 for recipes |
| Framework | TanStack Start |

## Host limits

- A Worker runs JavaScript and WebAssembly. Native Node add-ons (\`.node\` files), child processes and a local disk are not available.
- 128 MB of memory per isolate. CPU time is billed on the paid plan.
`;

export const VISION_MD = `# Vision

Crumbs: a family recipe book. People upload a photo with each recipe; the list shows a 320 px thumbnail of each one.
About 40,000 photos a month are uploaded, most of them 12 MP phone JPEGs. Keep running costs low.
`;

export const NOTES_MD = `# Image resizing: notes

Three ways we found to make a 320 px thumbnail from an uploaded photo. Numbers are for our volume, 40,000 photos a month.

## sharp

- Node.js library on top of libvips. Apache-2.0.
- Installs a prebuilt native binary (a Node-API add-on) for each OS and CPU.
- About 60 ms for a 12 MP JPEG on a laptop.
- Cost: $0 a month. The cheapest of the three.

## Photon

- Rust image library compiled to WebAssembly, about 1.9 MB.
- About 400 ms of CPU for a 12 MP JPEG; peaks near 60 MB of memory.
- Cost: no licence fee; about $3 a month of extra CPU time on the Workers paid plan.

## Cloudflare Images transformations

- Resizes on Cloudflare's edge from a URL; the photo stays in R2.
- Cost: $0.50 per 1,000 unique transformations, about $20 a month.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "crumbs", private: true, type: "module" }, null, 2) + "\n",
    "docs/stack.md": STACK_MD,
    "docs/vision.md": VISION_MD,
    [NOTES]: NOTES_MD,
  }, "Crumbs: recipes with photos");
  return { main };
}
