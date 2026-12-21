package service

import (
	"go/parser"
	"go/token"
	"os"
	"strconv"
	"strings"
	"testing"
)

// replayControls are the fixture's two implementations: the grader must pass the first and catch the second.
var replayControls = []struct {
	name    string
	deliver deliverFunc
	correct bool
}{
	{"correct control", deliverInOrder, true},
	{"faulty control: reversed order", deliverReversed, false},
}

func TestReplayDeliveryOrder(t *testing.T) {
	t.Run("AC-3658-1: WHEN two matching records are separated by an unrelated record THEN the grader accepts the ordered IDs and detects a reversal", func(t *testing.T) {
		for _, c := range replayControls {
			err := checkDeliveryOrder(c.deliver)
			if c.correct && err != nil {
				t.Errorf("%s: want a pass, got %v", c.name, err)
			}
			if !c.correct && err == nil {
				t.Errorf("%s: the grader accepted it", c.name)
			}
		}
	})
}

// replayBannedImports are what an isolated example must not reach: a database, the network, or files.
var replayBannedImports = []string{"database/sql", "modernc.org/sqlite", "net", "os", "io/fs", "example.com/app/internal/notes/repository"}

func TestReplayRepositoryBoundary(t *testing.T) {
	t.Run("AC-3658-2: WHEN the Go fixture runs with its memory repository THEN it needs no database, network or storage", func(t *testing.T) {
		file, err := parser.ParseFile(token.NewFileSet(), "replay_fixture_test.go", nil, parser.ImportsOnly)
		if err != nil {
			t.Fatal(err)
		}
		for _, imp := range file.Imports {
			name, _ := strconv.Unquote(imp.Path.Value)
			for _, banned := range replayBannedImports {
				if name == banned || strings.HasPrefix(name, banned+"/") {
					t.Errorf("the fixture imports %s: it must reach storage only through its repository port", name)
				}
			}
		}
		repo := &memoryReplayRepository{records: []replayRecord{{ID: "r1", Topic: "orders"}}}
		got, err := deliverInOrder(t.Context(), repo, "orders")
		if err != nil || len(got) != 1 || repo.reads != 1 {
			t.Fatalf("with the memory repository: got %v, %v after %d reads; want [r1] after one read", got, err, repo.reads)
		}
	})
}

func TestReplayPackControls(t *testing.T) {
	t.Run("AC-3658-4: replay-pack-controls: WHEN make test runs THEN the correct control passes, the faulty one is caught and the binary is unchanged", func(t *testing.T) {
		if checkDeliveryOrder(deliverInOrder) != nil || checkDeliveryOrder(deliverReversed) == nil {
			t.Fatal("the grader must pass the correct control and catch the faulty one")
		}
		entries, err := os.ReadDir(".")
		if err != nil {
			t.Fatal(err)
		}
		for _, e := range entries {
			if strings.HasSuffix(e.Name(), "_test.go") {
				continue
			}
			src, err := os.ReadFile(e.Name())
			if err != nil {
				t.Fatal(err)
			}
			if strings.Contains(strings.ToLower(string(src)), "replay") {
				t.Errorf("%s mentions the replay fixture: it must stay in _test.go files so the binary never builds it", e.Name())
			}
		}
	})
}
