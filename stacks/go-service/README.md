# Go service and CLI

One Go binary that is an HTTP API and a CLI, with one example module (`notes`) through every layer, SQLite storage and the kit's check contract. `npx onrails add go-service my-app`, then `make check` in `my-app`. It needs Go 1.26 or newer (an older `go` downloads the toolchain `go.mod` names), `make`, and a C compiler for `go test -race`.

- `cmd/app/`: the binary and its composition root (`main.go`, `serve.go`): `app serve`, `app notes add <title> [body]`, `app version`.
- `internal/notes/`: `route` (paths under `/api/v1`) → `controller` (HTTP in, JSON out) → `service` (rules, no HTTP or SQL) → `repository` (the only SQL, with its embedded migrations, forward only). `internal/platform/` holds `apperror`, `web` (request ID, error envelope), `logger`, `clock` and `id`.
- **Storage:** SQLite through `modernc.org/sqlite`, pure Go (BSD-3-Clause), so it builds with `CGO_ENABLED=0`. **Errors:** `{"ok": false, "error": {"code", "message", "requestId", "fields"?}}`; invalid input is a 400 with `code: "validation"`. **Settings:** `ADDR` (default `:8080`) and `DATABASE_PATH` (default `app.db`), in `.env.example`.
- **Commands:** `make check` runs `lint` (`gofmt`, `go mod tidy -diff`, and `tools/archlint`: only `internal/*/repository` may import `database/sql` or the driver), `typecheck` (`go vet`), `test` (`go test -race`) and `build` (`bin/app` with the git commit stamped in), in order; exit 0 passes. `make test:e2e` drives the built binary over HTTP, across a restart.
- **Replay fixture:** `internal/notes/service/replay_fixture_test.go` is a self-testing example for evaluations: a delivery service reads records through a repository port backed by an in-memory fake, with a correct control and a faulty one that reverses the order. `replay_test.go` must pass the first and catch the second; `make test` runs it. It lives only in `_test.go` files, so the binary never builds it.
- **Deploy check:** `app version` on the deployed binary prints the commit it was built from. Compare it with the one you meant to ship.

Agents: the `stack-go-service` skill covers renaming the app or the example module, and adding a module.
