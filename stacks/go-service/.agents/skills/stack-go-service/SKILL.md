---
name: stack-go-service
description: Use when slice 0 sets up a Go service and CLI from the go-service pack, or when building in one - renaming the example module, adding a module, the make check contract.
---

# Go service stack pack

Apply it with `npx onrails add go-service <dir>` and run `make check` before any edit: it passes as copied. The pack's `README.md` has the layout and commands.

**Rename the app:** set the module path in `go.mod` and replace `example.com/app/` in every `.go` file. Rename `cmd/app`, then fix `./cmd/app` and `bin/app` in the `Makefile` and `example.com/app/cmd/app` in `e2e/app_test.go`. Run `make check` and `make test:e2e`.

**Rename the example module** (`internal/notes` to, say, `internal/tasks`): rename the folder and fix the import paths, then change the `"notes/"` key in `repository/migrate.go`. A database that ran the old key runs the migration again, so do that before the first real deploy. Once anything real has run a migration, rename the table in a new file: migrations go forward only.

**Add a second module:**
1. Copy the shape: `internal/<module>/{route,controller,service,repository}`. Only `repository` imports `database/sql` or the driver; `make lint` fails otherwise. Modules never import each other; shared code goes in `internal/platform/<name>/`.
2. Give its repository its own `migrations/`, a `Migrate` with its own key (`"<module>/"`) and `New(db)`. Keep one `Open`: `cmd/app/serve.go` opens the database once and passes it to each module's `Migrate` and `New`.
3. Wire it in `cmd/app`: repository → service → controller, then `route.Mount`. A CLI subcommand calls the same service.
4. Tests first: the repository on a temp database, the route's error answers through `httptest`, and an e2e test for what must survive a restart.

Errors go through `apperror` into the kit's envelope, logs through `logger`, time through `clock`, and SQL takes `?` parameters, never strings built from input. The rest is `guide/app-conventions-go.md` and `guide/code-style-go.md` in the kit.
