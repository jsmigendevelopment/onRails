// Command app is the service and its CLI in one binary. Rename the folder to your app's name.
package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"example.com/app/internal/notes/repository"
	"example.com/app/internal/platform/apperror"
	"example.com/app/internal/platform/logger"
)

// commit is set at build time: go build -ldflags "-X main.commit=<sha>" (make build does it).
var commit string

const usage = `usage:
  app serve                       run the HTTP API on $ADDR (default :8080), data in $DATABASE_PATH (default app.db)
  app notes add <title> [body]    save a note through the same service, print its id
  app version                     print the commit this binary was built from`

// config is every setting the app reads from its environment; .env.example lists the same names.
type config struct{ addr, databasePath string }

func or(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	code := run(ctx, os.Args[1:], os.Getenv, os.Stdout, os.Stderr)
	stop()
	os.Exit(code)
}

// run is the composition root: only it reads the environment. It returns the exit code.
func run(ctx context.Context, args []string, getenv func(string) string, stdout, stderr io.Writer) int {
	cfg := config{addr: or(getenv("ADDR"), ":8080"), databasePath: or(getenv("DATABASE_PATH"), "app.db")}
	switch {
	case len(args) == 1 && args[0] == "version":
		fmt.Fprintln(stdout, version())
		return 0
	case len(args) == 1 && args[0] == "serve":
		log := logger.New(stdout, slog.LevelInfo)
		if err := serve(ctx, cfg, log); err != nil {
			log.Error("server_failed", "error", err.Error())
			return 1
		}
		return 0
	case len(args) == 3 && args[0] == "notes" && args[1] == "add":
		return addNote(ctx, cfg, args[2], "", stdout, stderr)
	case len(args) == 4 && args[0] == "notes" && args[1] == "add":
		return addNote(ctx, cfg, args[2], args[3], stdout, stderr)
	}
	fmt.Fprintln(stderr, usage)
	return 2
}

// version is the commit set at build time, or "unknown" for a plain go build.
func version() string {
	if commit == "" {
		return "unknown"
	}
	return commit
}

// addNote is the CLI door to the same service the HTTP route calls: `app notes add <title> [body]`.
func addNote(ctx context.Context, cfg config, title, body string, stdout, stderr io.Writer) int {
	svc, closeDB, err := openNotes(ctx, cfg)
	if err == nil {
		var n repository.Note
		n, err = svc.Create(ctx, title, body)
		if err = errors.Join(err, closeDB()); err == nil {
			fmt.Fprintln(stdout, n.ID)
			return 0
		}
	}
	if e := apperror.From(err); e != nil {
		fmt.Fprintln(stderr, e.Message, e.Fields) // the message, then a message per field: map[title:Give the note a title.]
	} else {
		fmt.Fprintln(stderr, "Something broke:", err)
	}
	return 1
}
