// Default path rules shared with the suspicious-code scanner.
const ANYWHERE = new Set([
  '.git',
  'node_modules',
  '.wrangler',
  '.vite',
  '.tanstack',
  '.output',
  '.astro',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.cache',
  '.lighthouseci',
  'playwright-report',
  'test-results',
  'blob-report',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.venv',
  'venv',
])
const OUTPUT = new Set(['dist', 'build', 'out', 'coverage', 'target', 'vendor'])

/** Manifests that make a neighboring output folder build output. */
export const MANIFESTS = ['package.json', 'pyproject.toml', 'composer.json', 'Cargo.toml', 'go.mod']

const GENERATED = new Set([
  'routeTree.gen.ts',
  'worker-configuration.d.ts',
  'pnpm-lock.yaml',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'deno.lock',
  'Cargo.lock',
  'poetry.lock',
  'uv.lock',
  'Pipfile.lock',
  'composer.lock',
  'Gemfile.lock',
  'go.sum',
  // The kit's install record: file names and their hashes, long hex that nothing runs.
  '.onrails.json',
])
const SKIPPED =
  /\.(?:md|mdx|txt|rst|map|snap|png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff?|pdf|woff2?|ttf|otf|eot|zip|gz|tgz|bz2|xz|zst|7z|tar|jar|wasm|exe|dll|so|dylib|node|pyc|mp[34]|m4a|mov|webm|ogg|wav|flac|sqlite3?|db|pem|crt|cer|der|p12)$/i

/** Generated files and extensions the scanner skips. */
export const skipsFile = (name) => GENERATED.has(name) || SKIPPED.test(name)

/** Build output is skipped at the root and in packages. An unreadable manifest can leave the role unknown. */
export function skipsDirectory(name, atRoot, hasManifest) {
  if (ANYWHERE.has(name)) return true
  if (OUTPUT.has(name)) return atRoot || hasManifest()
  return false
}
