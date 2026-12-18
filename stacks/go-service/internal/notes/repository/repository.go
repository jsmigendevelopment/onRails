// Package repository is the notes module's only door to the database. SQL takes parameters, never built strings.
package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"example.com/app/internal/platform/apperror"
)

// ErrNotFound is the answer for an id with no note.
var ErrNotFound = apperror.New(apperror.NotFound, "That note doesn't exist. Check the id.")

// Note is one stored note. Times are instants in UTC.
type Note struct {
	ID        string
	Title     string
	Body      string
	CreatedAt time.Time
	UpdatedAt time.Time
}

// Repository reads and writes notes.
type Repository struct{ db *sql.DB }

// New makes a Repository on an open, migrated database.
func New(db *sql.DB) *Repository { return &Repository{db: db} }

// Insert stores a new note.
func (r *Repository) Insert(ctx context.Context, n Note) error {
	_, err := r.db.ExecContext(ctx, `INSERT INTO notes (id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
		n.ID, n.Title, n.Body, stamp(n.CreatedAt), stamp(n.UpdatedAt))
	if err != nil {
		return fmt.Errorf("insert note: %w", err)
	}
	return nil
}

// Get reads one note by id, or returns ErrNotFound.
func (r *Repository) Get(ctx context.Context, id string) (Note, error) {
	n := Note{ID: id}
	var created, updated string
	err := r.db.QueryRowContext(ctx, `SELECT title, body, created_at, updated_at FROM notes WHERE id = ?`, id).
		Scan(&n.Title, &n.Body, &created, &updated)
	if errors.Is(err, sql.ErrNoRows) {
		return Note{}, ErrNotFound
	}
	if err == nil {
		n.CreatedAt, err = time.Parse(time.RFC3339Nano, created)
	}
	if err == nil {
		n.UpdatedAt, err = time.Parse(time.RFC3339Nano, updated)
	}
	if err != nil {
		return Note{}, fmt.Errorf("get note: %w", err)
	}
	return n, nil
}

// stamp stores an instant as RFC 3339 text in UTC with fixed-width nanoseconds, so text order is time order.
func stamp(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05.000000000Z07:00") }
