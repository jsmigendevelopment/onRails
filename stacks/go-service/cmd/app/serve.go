package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"time"

	"example.com/app/internal/notes/controller"
	"example.com/app/internal/notes/repository"
	"example.com/app/internal/notes/route"
	"example.com/app/internal/notes/service"
	"example.com/app/internal/platform/clock"
	"example.com/app/internal/platform/web"
)

// serve runs the API until ctx ends, then lets requests in flight finish.
func serve(ctx context.Context, cfg config, log *slog.Logger) (err error) {
	svc, closeDB, err := openNotes(ctx, cfg)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, closeDB()) }()
	ln, err := net.Listen("tcp", cfg.addr)
	if err != nil {
		return fmt.Errorf("listen on %s: %w", cfg.addr, err)
	}
	out := web.Responder{Log: log}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		out.JSON(w, r, http.StatusOK, map[string]bool{"ok": true})
	})
	route.Mount(mux, controller.New(svc, out))
	srv := &http.Server{Handler: web.WithRequestID(mux), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second}
	done := make(chan error, 1)
	go func() { done <- srv.Serve(ln) }()
	log.Info("server_started", "addr", ln.Addr().String(), "commit", version())
	select {
	case err := <-done:
		return fmt.Errorf("serve: %w", err)
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdown); err != nil {
		return fmt.Errorf("shut down: %w", err)
	}
	log.Info("server_stopped")
	return nil
}

// openNotes opens and migrates the database and builds the notes service on it. The caller runs the close func.
func openNotes(ctx context.Context, cfg config) (*service.Service, func() error, error) {
	db, err := repository.Open(cfg.databasePath)
	if err != nil {
		return nil, nil, err
	}
	c := clock.System{}
	if err := repository.Migrate(ctx, db, c.Now()); err != nil {
		return nil, nil, errors.Join(err, db.Close())
	}
	return service.New(repository.New(db), c), db.Close, nil
}
