// Package service holds the notes rules. It knows no HTTP and no SQL: the controller and the CLI both call it.
package service

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"

	"example.com/app/internal/notes/repository"
	"example.com/app/internal/platform/apperror"
	"example.com/app/internal/platform/clock"
	"example.com/app/internal/platform/id"
)

// MaxTitle and MaxBody are the longest title and body a note may have, in characters.
const (
	MaxTitle = 200
	MaxBody  = 10_000
)

// Service creates and reads notes.
type Service struct {
	store *repository.Repository
	clock clock.Clock
}

// New makes a Service from its store and clock.
func New(store *repository.Repository, c clock.Clock) *Service {
	return &Service{store: store, clock: c}
}

// Create checks the title and body, then stores a new note.
func (s *Service) Create(ctx context.Context, title, body string) (repository.Note, error) {
	title = strings.TrimSpace(title)
	fields := map[string]string{}
	if title == "" {
		fields["title"] = "Give the note a title."
	} else if utf8.RuneCountInString(title) > MaxTitle {
		fields["title"] = fmt.Sprintf("Keep the title to %d characters.", MaxTitle)
	}
	if utf8.RuneCountInString(body) > MaxBody {
		fields["body"] = fmt.Sprintf("Keep the body to %d characters.", MaxBody)
	}
	if len(fields) > 0 {
		return repository.Note{}, &apperror.Error{Code: apperror.Validation, Message: "The note can't be saved yet. Fix the fields marked.", Fields: fields}
	}
	now := s.clock.Now()
	n := repository.Note{ID: id.New(now), Title: title, Body: body, CreatedAt: now, UpdatedAt: now}
	if err := s.store.Insert(ctx, n); err != nil {
		return repository.Note{}, fmt.Errorf("create note: %w", err)
	}
	return n, nil
}

// Get reads one note.
func (s *Service) Get(ctx context.Context, noteID string) (repository.Note, error) {
	return s.store.Get(ctx, noteID)
}
