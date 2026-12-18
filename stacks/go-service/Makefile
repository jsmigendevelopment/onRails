# The kit's check contract (check, lint, typecheck, test, test:e2e or test-e2e, build). `check` runs lint, typecheck, test and build in order, stops at the first failure, and exits 0 on a pass.
COMMIT ?= $(shell git rev-parse HEAD 2>/dev/null)

.PHONY: check lint typecheck test test-e2e test\:e2e build

check: lint typecheck test build

lint: # format, module files, and the layer boundary (only internal/*/repository touches the database)
	@files="$$(gofmt -l .)"; if [ -n "$$files" ]; then echo "gofmt would change:"; echo "$$files"; exit 1; fi
	go mod tidy -diff
	go run ./tools/archlint

typecheck: # go vet type-checks every package and test file, the e2e ones included
	go vet ./...
	go vet -tags e2e ./e2e/...

test:
	go test -race ./...

test-e2e:
	go test -race -tags e2e -count=1 ./e2e/...

test\:e2e: test-e2e

build:
	go build -trimpath -ldflags "-X main.commit=$(COMMIT)" -o bin/app ./cmd/app
