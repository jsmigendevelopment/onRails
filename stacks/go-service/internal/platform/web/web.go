// Package web holds what every HTTP route shares: the request ID, JSON answers and the one error envelope.
package web

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"log/slog"
	"net/http"
	"regexp"

	"example.com/app/internal/platform/apperror"
)

type ctxKey struct{}

// A caller's request ID is kept only when it is short and plain, so it can't break a log line or a header.
var callerID = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)

// WithRequestID takes X-Request-Id from the caller or makes one, and puts it in the context and the response.
func WithRequestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rid := r.Header.Get("X-Request-Id")
		if !callerID.MatchString(rid) {
			rid = rand.Text()[:12]
		}
		w.Header().Set("X-Request-Id", rid)
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, rid)))
	})
}

// Responder writes JSON answers and the error envelope, and logs what goes wrong.
type Responder struct{ Log *slog.Logger }

// JSON writes v as the response body with the given status.
func (re Responder) JSON(w http.ResponseWriter, r *http.Request, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		re.Log.WarnContext(r.Context(), "response_write_failed", "request_id", r.Context().Value(ctxKey{}), "error", err.Error())
	}
}

type errorBody struct {
	Code      apperror.Code     `json:"code"`
	Message   string            `json:"message"`
	RequestID string            `json:"requestId"`
	Fields    map[string]string `json:"fields,omitempty"`
}

// Error writes err in the kit's envelope, {"ok": false, "error": {...}}. An unexpected error is logged here, once.
func (re Responder) Error(w http.ResponseWriter, r *http.Request, err error) {
	rid, _ := r.Context().Value(ctxKey{}).(string)
	e := apperror.From(err)
	if e == nil {
		re.Log.ErrorContext(r.Context(), "request_failed", "request_id", rid, "route", r.Pattern, "error_code", apperror.Internal, "error", err.Error())
		e = apperror.New(apperror.Internal, "Something broke on our side. Reference: "+rid)
	}
	status := apperror.Statuses[e.Code]
	if status == 0 {
		status = http.StatusInternalServerError
	}
	re.JSON(w, r, status, map[string]any{"ok": false,
		"error": errorBody{Code: e.Code, Message: e.Message, RequestID: rid, Fields: e.Fields}})
}
