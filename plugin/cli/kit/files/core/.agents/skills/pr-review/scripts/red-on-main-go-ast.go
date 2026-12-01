// The runner compiles this helper by filename in a scratch directory. It never loads the PR's package.
package main

import (
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

var acName = regexp.MustCompile(`^TestAC_([0-9]+)_([0-9]+)(?:_|$)`)
var goSuffix = regexp.MustCompile(`#[0-9]{2,}$`)
var acTitle = regexp.MustCompile(`\bAC-[0-9]+-[0-9]+\b`)

type entry struct {
	Name     string   `json:"name"`
	Literal  string   `json:"literal"`
	IDs      []string `json:"ids"`
	Line     int      `json:"line"`
	Column   int      `json:"column"`
	Reason   string   `json:"reason,omitempty"`
	Computed bool     `json:"computed,omitempty"`
	owner    *scope
	part     string
}

type scope struct {
	name   string
	block  *ast.BlockStmt
	names  map[string]int
	parent *entry
	jumps  bool
}

type scan struct {
	testing map[string]bool
	loc     *token.FileSet
	rows    []*entry
	claimed map[*ast.BasicLit]bool
	owners  map[*ast.Object]*scope
	aliases map[*ast.SelectorExpr]*runAlias
	issues  []string
}

type result struct {
	Entries []*entry `json:"entries"`
	Error   string   `json:"error,omitempty"`
}

func main() {
	raw, err := os.ReadFile(os.Args[1])
	if err != nil {
		fail(err)
	}
	var paths []string
	if err = json.Unmarshal(raw, &paths); err != nil {
		fail(err)
	}
	results := make([]result, len(paths))
	for i, path := range paths {
		results[i] = read(path)
	}
	if err = json.NewEncoder(os.Stdout).Encode(results); err != nil {
		fail(err)
	}
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, err)
	os.Exit(1)
}

func read(path string) result {
	loc := token.NewFileSet()
	file, err := parser.ParseFile(loc, path, nil, parser.AllErrors)
	if err != nil {
		return result{Error: err.Error()}
	}
	s := scan{testing: make(map[string]bool), loc: loc, claimed: make(map[*ast.BasicLit]bool)}
	for _, imp := range file.Imports {
		if name, _ := strconv.Unquote(imp.Path.Value); name == "testing" {
			if imp.Name == nil {
				s.testing["testing"] = true
			} else {
				s.testing[imp.Name.Name] = true
			}
		}
	}
	for _, decl := range file.Decls {
		s.decl(decl)
	}
	ast.Inspect(file, func(node ast.Node) bool {
		if lit, ok := node.(*ast.BasicLit); ok && !s.claimed[lit] {
			s.unclaimed(lit)
		}
		return true
	})
	return result{Entries: s.rows}
}

func isTest(name string) bool {
	if !strings.HasPrefix(name, "Test") {
		return false
	}
	next, _ := utf8.DecodeRuneInString(name[len("Test"):])
	return !unicode.IsLower(next)
}

func (s *scan) at(pos token.Pos) *entry {
	at := s.loc.PositionFor(pos, false)
	row := &entry{Line: at.Line, Column: at.Column}
	s.rows = append(s.rows, row)
	return row
}

func (s *scan) decl(decl ast.Decl) {
	first := len(s.rows)
	s.owners = make(map[*ast.Object]*scope)
	s.aliases = make(map[*ast.SelectorExpr]*runAlias)
	s.issues = nil
	fn, ok := decl.(*ast.FuncDecl)
	if ok && fn.Recv == nil && isTest(fn.Name.Name) {
		row := s.at(fn.Pos())
		row.Name = fn.Name.Name
		if match := acName.FindStringSubmatch(row.Name); match != nil {
			row.IDs = []string{"AC-" + match[1] + "-" + match[2]}
		}
		body := s.function(row.Name, fn.Type, fn.Body)
		if body == nil {
			row.Reason = "Go test has no provable *testing.T signature"
		}
	}
	s.walk(decl)
	for _, alias := range s.aliases {
		if alias.reported && !alias.escaped {
			alias.fallback.IDs = nil // The direct alias call already gives its own cannot-run row.
		}
	}
	for _, row := range s.rows[first:] {
		if row.owner != nil && row.owner.jumps && row.Reason == "" {
			row.Reason = "Go Run may repeat because its function contains a label or goto"
		}
		if row.owner != nil && row.Reason == "" {
			base := goSuffix.ReplaceAllString(row.part, "")
			if row.owner.names[row.part] > 1 || base != row.part && row.owner.names[base] > 0 {
				row.Reason = "duplicate Go subtest name or generated suffix in its parent"
			}
		}
		if row.owner != nil && row.Reason == "" {
			if p := row.owner.parent; p != nil && p.Reason != "" {
				row.Reason = p.Reason
			} else if len(s.issues) > 0 {
				row.Reason = strings.Join(s.issues, ", ")
			}
		}
	}
}

func (s *scan) function(name string, kind *ast.FuncType, body *ast.BlockStmt) *scope {
	if body == nil || kind.TypeParams != nil || kind.Results != nil || len(kind.Params.List) != 1 {
		return nil
	}
	field := kind.Params.List[0]
	ptr, ok := field.Type.(*ast.StarExpr)
	if !ok || len(field.Names) > 1 || !s.isTestingT(ptr.X) {
		return nil
	}
	here := &scope{name: name, block: body, names: make(map[string]int), jumps: hasJumps(body)}
	if len(field.Names) > 0 && field.Names[0].Name != "_" {
		s.owners[field.Names[0].Obj] = here
	}
	return here
}

func (s *scan) isTestingT(expr ast.Expr) bool {
	for depth := 0; depth < 20; depth++ {
		switch value := unparen(expr).(type) {
		case *ast.SelectorExpr:
			pkg, ok := value.X.(*ast.Ident)
			return ok && pkg.Obj == nil && value.Sel.Name == "T" && s.testing[pkg.Name]
		case *ast.Ident:
			if value.Obj == nil {
				return value.Name == "T" && s.testing["."]
			}
			alias, ok := value.Obj.Decl.(*ast.TypeSpec)
			if !ok || !alias.Assign.IsValid() {
				return false
			}
			expr = alias.Type
		default:
			return false
		}
	}
	return false
}

func literal(expr ast.Expr) (string, bool) {
	lit, ok := unparen(expr).(*ast.BasicLit)
	if !ok || lit.Kind != token.STRING {
		return "", false
	}
	got, err := strconv.Unquote(lit.Value)
	return got, err == nil
}

// Match testing's rewrite before counting siblings or producing a -run pattern.
func normalized(name string) string {
	var out strings.Builder
	for _, r := range name {
		switch {
		case unicode.IsSpace(r):
			out.WriteByte('_')
		case !strconv.IsPrint(r):
			quoted := strconv.QuoteRune(r)
			out.WriteString(quoted[1 : len(quoted)-1])
		default:
			out.WriteRune(r)
		}
	}
	return out.String()
}

func unparen(expr ast.Expr) ast.Expr {
	for {
		p, ok := expr.(*ast.ParenExpr)
		if !ok {
			return expr
		}
		expr = p.X
	}
}

func (s *scan) noteIssue(reason string) {
	for _, issue := range s.issues {
		if issue == reason {
			return
		}
	}
	s.issues = append(s.issues, reason)
}
