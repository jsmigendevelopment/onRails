# Add a shared contract

Load this from `stack-monorepo-expo`, Conventions, when you add a shared contract or a resource changes what mobile and web send each other. `<r>` is the resource. Contracts and the client stay platform-free, as Conventions says. Then go back to `stack-monorepo-expo`.

1. `packages/contracts/src/<r>.ts`: `z.strictObject` bodies, a DTO schema with explicit fields (no owner id), `page(dto)` for lists, and a plain `interface` for any query a client sends (`z.input` types a coerced number as `unknown`).
2. Paths and methods in `routes.ts` under `API_PREFIX`. Create answers 201, everything else 200; errors use `ERROR_STATUS`.
3. Export it from `index.ts`. Tests next to it: strictness, messages, limits.
4. A method group in `packages/api-client/src/client.ts` that calls `request(schema, { ...route, path, query, body })`, and tests with a fake `fetch` (URL, method, body, bearer header, each error path).
5. The web routes and the mobile hooks follow, each in its own issue if the issue says so.
