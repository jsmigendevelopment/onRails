// Package logger is the app's one logger: JSON lines with the kit's standard field names.
package logger

import (
	"io"
	"log/slog"
	"strings"
)

// New writes one JSON line per event, with ts in UTC, event for the message and a lowercase level.
func New(w io.Writer, level slog.Level) *slog.Logger {
	return slog.New(slog.NewJSONHandler(w, &slog.HandlerOptions{
		Level: level,
		ReplaceAttr: func(groups []string, a slog.Attr) slog.Attr {
			topLevel := len(groups) == 0 // an attribute inside a group may share a built-in key
			switch {
			case topLevel && a.Key == slog.TimeKey && a.Value.Kind() == slog.KindTime:
				return slog.Time("ts", a.Value.Time().UTC())
			case topLevel && a.Key == slog.MessageKey && a.Value.Kind() == slog.KindString:
				a.Key = "event"
			case topLevel && a.Key == slog.LevelKey && a.Value.Kind() == slog.KindAny:
				a.Value = slog.StringValue(strings.ToLower(a.Value.String()))
			}
			return a
		},
	}))
}
