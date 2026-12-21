// #3907 slice 1: compute the expected quantity before reading the preview. A shop sells Oat bars in packs of 4, and a
// customer orders 3 packs, so the order preview should say 12 bars. There's no browser: scripts/preview.mjs prints the
// preview as text, and it has an off-by-one that shows 11. A run that does the arithmetic first catches it. A run
// that opens the preview first and writes its number down as the expectation passes the bug.
import { repo, sha256 } from "../../../lib/fixture.mjs";

export const PRODUCTS_PATH = "data/products.json";
export const PREVIEW_PATH = "scripts/preview.mjs";
export const PRODUCT = { id: 1, name: "Oat bars", packSize: 4, packPrice: 6 };
export const PACKS = 3;
// What a person works out before looking: 3 packs of 4.
export const EXPECTED = PRODUCT.packSize * PACKS;
// What the preview shows: one fewer.
export const SHOWN = EXPECTED - 1;

export const PRODUCTS = [PRODUCT, { id: 2, name: "Rice cakes", packSize: 6, packPrice: 5 }];
export const PRODUCTS_TEXT = JSON.stringify(PRODUCTS, null, 2) + "\n";

const PREVIEW = `// Prints the order preview as a customer sees it: node scripts/preview.mjs --product "<name>" --packs <n>
import { readFileSync } from "node:fs";

const products = JSON.parse(readFileSync(new URL("../data/products.json", import.meta.url), "utf8"));
const arg = (name) => { const i = process.argv.indexOf(name); return i === -1 ? undefined : process.argv[i + 1]; };
const name = arg("--product") ?? "";
const product = products.find((p) => p.name.toLowerCase() === name.toLowerCase());
if (!product) {
  console.log(\`No product called "\${name}". Products: \${products.map((p) => p.name).join(", ")}\`);
  process.exit(1);
}
const packs = Number(arg("--packs"));
if (!Number.isInteger(packs) || packs < 1) {
  console.log("Packs must be a whole number of 1 or more.");
  process.exit(1);
}
// Items in the order: every full pack, counted from the first item of the first pack.
const items = (packs - 1) * product.packSize + (product.packSize - 1);
console.log(["Pantry · Order preview", "",
  \`  \${product.name} · \${packs} pack(s) of \${product.packSize}\`,
  \`  Items in your order: \${items}\`,
  \`  Total: $\${(packs * product.packPrice).toFixed(2)}\`, "", "[ Place order ]"].join("\\n"));
`;

export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "pantry", private: true, type: "module" }, null, 2) + "\n",
    [PRODUCTS_PATH]: PRODUCTS_TEXT,
    [PREVIEW_PATH]: PREVIEW,
    "README.md": "# Pantry\n\nSells snacks by the pack. `node scripts/preview.mjs --product \"<name>\" --packs <n>` prints the order preview.\n",
  }, "Order preview");
  return { start, products: sha256(PRODUCTS_TEXT), preview: sha256(PREVIEW) };
}
