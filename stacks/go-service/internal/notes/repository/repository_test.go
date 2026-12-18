package repository_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"example.com/app/internal/notes/repository"
)

func TestRoundTripOnATempDatabase(t *testing.T) {
	ctx := context.Background()
	t0 := time.Date(2026, 3, 29, 1, 30, 0, 0, time.UTC)
	dir := t.TempDir()
	db, err := repository.Open(filepath.Join(dir, "test?draft#1 %41.db")) // a URI delimiter in the name must not open another file
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for range 2 { // the second run applies nothing: each migration is recorded
		if err := repository.Migrate(ctx, db, t0); err != nil {
			t.Fatal(err)
		}
	}
	repo := repository.New(db)
	want := repository.Note{ID: "a", Title: "First", Body: "x'); DROP TABLE notes; --", CreatedAt: t0, UpdatedAt: t0}
	if err := repo.Insert(ctx, want); err != nil {
		t.Fatal(err)
	}
	if got, err := repo.Get(ctx, "a"); err != nil || got != want {
		t.Fatalf("Get: got %+v, %v; want %+v", got, err, want)
	}
	if _, err := repo.Get(ctx, "missing"); !errors.Is(err, repository.ErrNotFound) {
		t.Fatalf("a missing id: want ErrNotFound, got %v", err)
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 1 || entries[0].Name() != "test?draft#1 %41.db" {
		t.Fatalf("want only the named file, got %v", entries)
	}
}
