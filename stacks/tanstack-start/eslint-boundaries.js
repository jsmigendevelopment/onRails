// The module boundary check, as data: the folders in docs/architecture.md and the imports allowed
// between them. eslint.config.js passes the result to eslint-plugin-boundaries. Two inputs:
// - `modules`: the folder that holds feature modules (default `src/modules`).
// - `server`: false for a browser-only app. It drops the app server and the server-file rules only;
//   module isolation, shared-code direction and the test-file rule are the same either way.
// The defaults are the full-stack app this pack ships. No imports, so tests can read it without
// the pack's dependencies.

/** Packages a service may never import: it holds rules, not SQL, HTTP or an SDK. */
const notInServices = [
  'drizzle-orm',
  'drizzle-orm/**',
  '@tanstack/react-start',
  '@tanstack/react-start/**',
  '@clerk/**',
  'cloudflare:*',
  'wrangler',
]

const shared = ['components', 'ui-kit', 'hooks', 'lib', 'db']
const el = (types) => ({ to: { element: { types } } })

function elements(modules, server) {
  return [
    { type: 'routes', pattern: 'src/routes' },
    { type: 'module', pattern: `${modules}/*`, capture: ['module'] },
    ...(server ? [{ type: 'app-server', pattern: 'src/server' }] : []),
    { type: 'ui-kit', pattern: 'src/components/ui' },
    { type: 'components', pattern: 'src/components' },
    { type: 'hooks', pattern: 'src/hooks' },
    { type: 'lib', pattern: 'src/lib' },
    { type: 'db', pattern: 'src/db' },
    // Everything else directly in src/: router.tsx, start.ts, styles.css, the generated route tree.
    { type: 'app', pattern: 'src' },
  ].map((e) => ({ ...e, partialMatch: false }))
}

function serverFiles(modules) {
  const dir = `${modules}/*/server`
  return [
    { category: 'service', pattern: `${dir}/*.service.ts`, capture: ['module', 'name'] },
    { category: 'server-functions', pattern: `${dir}/*.functions.ts` },
    { category: 'adapter', pattern: `${dir}/*.{repository.drizzle,table}.ts` },
    { category: 'server-internal', pattern: `${dir}/*.{controller,service,repository,table,http}.ts` },
    { category: 'server-internal', pattern: `${dir}/*.repository.{drizzle,memory}.ts` },
    // A repository's port and its adapters share a base name (`notes.repository.ts`, `notes.repository.drizzle.ts`).
    { category: 'repository-port', pattern: `${dir}/*.repository.ts`, capture: ['module', 'name'] },
    {
      category: 'repository-adapter',
      pattern: `${dir}/*.repository.{drizzle,memory}.ts`,
      capture: ['module', 'name'],
    },
  ]
}

function files(modules, server) {
  return [
    ...(server ? serverFiles(modules) : []),
    { category: 'client', pattern: `${modules}/*/{ui,hooks}/**` },
    { category: 'test', pattern: '**/*.test.{ts,tsx}' },
  ]
}

// Services hold rules; repositories and services compose, never couple; the browser reaches the
// server only through server functions. Only a server-enabled app has these files.
const serverPolicies = [
  // Only a module's server functions reach the app server (auth and the composition root).
  { from: { file: { categories: 'server-functions' } }, allow: el(['app-server']) },
  {
    from: { file: { categories: 'service' } },
    disallow: [
      { to: { module: { origin: 'external', source: notInServices } } },
      { to: { module: { origin: 'core' } } },
      { to: { element: { type: 'db' } } },
      { to: { file: { categories: ['adapter', 'server-functions'] } } },
    ],
    message: 'A service holds business rules only: no database, HTTP, SDK or adapter imports.',
  },
  {
    from: { file: { categories: 'service' } },
    disallow: { to: { file: { categories: 'service' } } },
    message: 'A service never imports another service: a controller composes services.',
  },
  {
    from: { file: { categories: ['repository-port', 'repository-adapter'] } },
    disallow: { to: { file: { categories: ['repository-port', 'repository-adapter'] } } },
    message: 'A repository never imports another repository: a service composes repositories.',
  },
  // The one exception: an adapter implements its own port, in its own module.
  {
    from: { file: { categories: 'repository-adapter' } },
    allow: {
      to: {
        file: {
          categories: 'repository-port',
          captured: { module: '{{ from.file.captured.module }}', name: '{{ from.file.captured.name }}' },
        },
      },
    },
  },
  {
    from: { file: { categories: 'client' } },
    disallow: { to: { file: { categories: 'server-internal' } } },
    message: 'UI and hooks call the server only through <feature>.functions.ts.',
  },
]

function policies(server) {
  const appServer = server ? ['app-server'] : []
  return [
    // Packages, and files inside the same element, are allowed. The service rule narrows both.
    { allow: { to: { module: { origin: ['external', 'core'] } } } },
    { allow: { dependency: { relationship: { to: 'internal' } } } },
    { from: { element: { type: 'app' } }, allow: el(['app', 'routes', ...appServer, ...shared]) },
    { from: { element: { type: 'routes' } }, allow: el(['app', 'module', ...appServer, ...shared]) },
    ...(server ? [{ from: { element: { type: 'app-server' } }, allow: el(['module', ...shared]) }] : []),
    // A module uses shared code only. It never imports another module.
    { from: { element: { type: 'module' } }, allow: el(shared) },
    ...(server ? serverPolicies.slice(0, 1) : []),
    // Shared code never imports a module, routes or the app server.
    { from: { element: { type: 'components' } }, allow: el(['components', 'ui-kit', 'hooks', 'lib']) },
    { from: { element: { type: 'ui-kit' } }, allow: el(['ui-kit', 'lib']) },
    { from: { element: { type: 'hooks' } }, allow: el(['hooks', 'lib']) },
    { from: { element: { type: 'lib' } }, allow: el(['lib']) },
    { from: { element: { type: 'db' } }, allow: el(['lib']) },
    ...(server ? serverPolicies.slice(1) : []),
    { disallow: { to: { file: { categories: 'test' } } }, message: 'Never import a test file.' },
  ]
}

/** The boundary settings and rule for one module layout, with or without a server. */
export function boundaryConfig({ modules = 'src/modules', server = true } = {}) {
  if (!/^src\/[a-z0-9-]+(?:\/[a-z0-9-]+)*$/.test(modules))
    throw new Error(`boundaryConfig: unsupported modules folder ${JSON.stringify(modules)}`)
  return {
    settings: {
      'boundaries/elements': elements(modules, server),
      'boundaries/files': files(modules, server),
    },
    rule: [
      'error',
      { default: 'disallow', checkAllOrigins: true, checkInternals: true, policies: policies(server) },
    ],
  }
}
