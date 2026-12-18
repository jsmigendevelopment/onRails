// Command archlint is the boundary part of `make lint`: only internal/<module>/repository may import database/sql or
// the SQLite driver, so no other layer touches the database.
package main

import (
	"fmt"
	"go/parser"
	"go/token"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

const rule = "only internal/<module>/repository may touch the database"

var (
	repositoryDir = regexp.MustCompile(`^internal/[^/]+/repository(/|$)`)
	databasePkg   = regexp.MustCompile(`^(database/sql|modernc\.org/sqlite)(/|$)`)
)

func main() { os.Exit(run(".", os.Stderr)) }

// run checks every .go file under root, skipping hidden folders, and returns 0 when clean, 1 on a broken rule, 2 on a read error.
func run(root string, out io.Writer) int {
	code := 0
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		switch {
		case err != nil:
			return err
		case d.IsDir() && path != root && strings.HasPrefix(d.Name(), "."):
			return filepath.SkipDir
		case d.IsDir() || !strings.HasSuffix(path, ".go"):
			return nil
		}
		file, err := parser.ParseFile(token.NewFileSet(), path, nil, parser.ImportsOnly)
		if err != nil {
			return err
		}
		rel := strings.TrimPrefix(filepath.ToSlash(path), filepath.ToSlash(root)+"/")
		for _, imp := range file.Imports {
			name, _ := strconv.Unquote(imp.Path.Value) // decode escapes as the compiler does; the parser already refused a bad literal
			if databasePkg.MatchString(name) && !repositoryDir.MatchString(rel) {
				fmt.Fprintf(out, "%s: imports %s: %s\n", rel, name, rule)
				code = 1
			}
		}
		return nil
	})
	if err != nil {
		fmt.Fprintln(out, "archlint:", err)
		return 2
	}
	return code
}
