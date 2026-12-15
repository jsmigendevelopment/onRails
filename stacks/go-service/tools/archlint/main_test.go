package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestSQLDriverOutsideRepository(t *testing.T) {
	t.Run("AC-2089-3: WHEN a file outside internal/*/repository imports the SQL driver THEN the pack's lint fails", func(t *testing.T) {
		for _, path := range []string{"internal/notes/service/x.go", "internal/notes/controller/x.go", "cmd/app/x.go", "internal/platform/db/x.go"} {
			root := t.TempDir()
			file := filepath.Join(root, path)
			if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(file, []byte("package x\n\nimport _ \"modernc.org/sqlite\"\n"), 0o644); err != nil {
				t.Fatal(err)
			}
			var out bytes.Buffer
			if code := run(root, &out); code != 1 || out.String() != path+": imports modernc.org/sqlite: "+rule+"\n" {
				t.Errorf("%s: want exit 1 naming the file, got %d: %q", path, code, out.String())
			}
		}
	})
}

// The pack's own repository imports the driver and database/sql, so this is also the case that must pass.
func TestThePackPasses(t *testing.T) {
	var out bytes.Buffer
	if code := run(filepath.Join("..", ".."), &out); code != 0 || out.Len() > 0 {
		t.Fatalf("the pack's own code breaks its layers: %d %s", code, out.String())
	}
}
