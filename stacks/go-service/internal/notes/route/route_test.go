package route_test

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"example.com/app/internal/notes/controller"
	"example.com/app/internal/notes/repository"
	"example.com/app/internal/notes/route"
	"example.com/app/internal/notes/service"
	"example.com/app/internal/platform/clock"
	"example.com/app/internal/platform/web"
)

func TestInvalidInput(t *testing.T) {
	t.Run("AC-2089-4: WHEN invalid input is posted THEN the route returns 400 with the kit's error envelope", func(t *testing.T) {
		db, err := repository.Open(filepath.Join(t.TempDir(), "test.db"))
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		if err := repository.Migrate(context.Background(), db, time.Now()); err != nil {
			t.Fatal(err)
		}
		mux := http.NewServeMux()
		out := web.Responder{Log: slog.New(slog.NewJSONHandler(io.Discard, nil))}
		route.Mount(mux, controller.New(service.New(repository.New(db), clock.System{}), out))
		h := web.WithRequestID(mux)
		bodies := []string{`{"body": "no title"}`, `{"title": "   "}`, `{"title": "` + strings.Repeat("a", service.MaxTitle+1) + `"}`,
			`title=not-json`, `{"title": "ok", "admin": true}`, `{"title": 42}`, `{"title": "a"} {"title": "b"}`, `{"title": "", "body": "'); DROP TABLE notes; --"}`}
		for _, body := range bodies {
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPost, "/api/v1/notes", strings.NewReader(body))
			req.Header.Set("X-Request-Id", "req-123")
			h.ServeHTTP(rec, req)
			var env struct {
				OK    *bool
				Error struct{ Code, Message, RequestID string }
			}
			err := json.Unmarshal(rec.Body.Bytes(), &env)
			if rec.Code != 400 || err != nil || env.OK == nil || *env.OK || env.Error.Code != "validation" || env.Error.Message == "" || env.Error.RequestID != "req-123" {
				t.Errorf("%s: want 400 in the kit's envelope, got %d %s", body, rec.Code, rec.Body.String())
			}
		}
	})
}
