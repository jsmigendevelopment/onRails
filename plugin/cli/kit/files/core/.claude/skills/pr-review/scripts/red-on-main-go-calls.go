package main

import (
	"go/ast"
	"go/token"
	"strings"
)

const aliasReason = "a Go Run method alias can change a subtest name"

type runAlias struct {
	fallback *entry
	reported bool
	escaped  bool
}

func (s *scan) walk(decl ast.Decl) {
	var stack []ast.Node
	ast.Inspect(decl, func(node ast.Node) bool {
		if node == nil {
			stack = stack[:len(stack)-1]
			return true
		}
		switch current := node.(type) {
		case *ast.CallExpr:
			s.call(current, stack)
		case *ast.SelectorExpr:
			if current.Sel.Name == "Run" && !isCallName(current, stack) {
				s.noteIssue(aliasReason)
				fallback := s.at(current.Pos())
				fallback.IDs, fallback.Reason, fallback.Computed = []string{"Go"}, aliasReason, true
				s.aliases[current] = &runAlias{fallback: fallback}
			}
		case *ast.Ident:
			if s.owners[current.Obj] != nil && !safeBinding(current, stack) {
				s.noteIssue("a *testing.T parameter escapes its direct receiver")
			}
			if alias := s.aliases[methodAlias(current)]; alias != nil && current.Pos() != current.Obj.Pos() && !isCallName(current, stack) {
				alias.escaped = true
			}
		}
		stack = append(stack, node)
		return true
	})
}

func safeBinding(id *ast.Ident, stack []ast.Node) bool {
	switch parent := stack[len(stack)-1].(type) {
	case *ast.Field:
		return true
	case *ast.SelectorExpr:
		return parent.X == id
	}
	return false
}

func isCallName(expr ast.Expr, stack []ast.Node) bool {
	for i := len(stack) - 1; i >= 0; i-- {
		switch parent := stack[i].(type) {
		case *ast.ParenExpr:
			expr = parent
		case *ast.CallExpr:
			return parent.Fun == expr
		default:
			return false
		}
	}
	return false
}

func runParts(call *ast.CallExpr) (*ast.Ident, []ast.Expr, bool) {
	switch fun := unparen(call.Fun).(type) {
	case *ast.SelectorExpr:
		if fun.Sel.Name == "Run" {
			switch from := unparen(fun.X).(type) {
			case *ast.StarExpr:
				if len(call.Args) > 0 {
					return nil, call.Args[1:], true // method expression, with an explicit receiver
				}
			case *ast.Ident:
				return from, call.Args, true
			}
			return nil, call.Args, true
		}
	case *ast.Ident:
		if fun.Name == "Run" || methodAlias(fun) != nil {
			return nil, call.Args, true
		}
	}
	return nil, nil, false
}

func methodAlias(id *ast.Ident) *ast.SelectorExpr {
	if sel, ok := unparen(assignedExpr(id)).(*ast.SelectorExpr); ok && sel.Sel.Name == "Run" {
		return sel
	}
	return nil
}

func assignedExpr(id *ast.Ident) ast.Expr {
	if id.Obj == nil {
		return nil
	}
	switch from := id.Obj.Decl.(type) {
	case *ast.AssignStmt:
		for i, lhs := range from.Lhs {
			if variable, ok := lhs.(*ast.Ident); ok && variable.Name == id.Name && i < len(from.Rhs) {
				return from.Rhs[i]
			}
		}
	case *ast.ValueSpec:
		for i, name := range from.Names {
			if name.Name == id.Name && i < len(from.Values) {
				return from.Values[i]
			}
		}
	}
	return nil
}

func constantName(expr ast.Expr, budget *int) string {
	if *budget <= 0 {
		return ""
	}
	*budget--
	if name, ok := literal(expr); ok {
		if len(name) > 4096 {
			return ""
		}
		return name
	}
	switch part := unparen(expr).(type) {
	case *ast.BinaryExpr:
		if part.Op == token.ADD {
			return constantName(part.X, budget) + constantName(part.Y, budget)
		}
	case *ast.Ident:
		if expr := assignedExpr(part); expr != nil {
			return constantName(expr, budget)
		}
	}
	return ""
}

func (s *scan) claim(expr ast.Expr) []string {
	var hints []string
	ast.Inspect(expr, func(node ast.Node) bool {
		lit, ok := node.(*ast.BasicLit)
		if id, isID := node.(*ast.Ident); isID {
			lit, ok = assignedExpr(id).(*ast.BasicLit)
		}
		if ok {
			s.claimed[lit] = true
			if name, ok := literal(lit); ok {
				hints = append(hints, name)
			}
		}
		return true
	})
	return hints
}

func (s *scan) call(call *ast.CallExpr, stack []ast.Node) {
	receiver, args, run := runParts(call)
	if !run || len(args) == 0 {
		return
	}
	row := s.at(call.Pos())
	name, isLiteral := literal(args[0])
	row.Literal = name
	row.Computed = !isLiteral
	if !isLiteral {
		budget := 64
		name = constantName(args[0], &budget)
	}
	row.IDs = acTitle.FindAllString(name, -1)
	hints := s.claim(args[0])
	if len(row.IDs) == 0 {
		for _, hint := range hints {
			row.IDs = append(row.IDs, acTitle.FindAllString(hint, -1)...)
		}
	}
	if !isLiteral && len(row.IDs) == 0 {
		row.IDs = []string{"Go"}
	}
	if id, ok := unparen(call.Fun).(*ast.Ident); ok && len(row.IDs) > 0 {
		if alias := s.aliases[methodAlias(id)]; alias != nil {
			alias.reported = true
		}
	}
	if receiver != nil {
		row.owner = s.owners[receiver.Obj]
	}
	switch {
	case !isLiteral:
		row.Reason = "Go Run has a non-literal subtest name"
	case strings.Contains(name, "/") || name == "":
		row.Reason = "Go subtest name is empty or contains a slash"
	case row.owner == nil:
		row.Reason = "Go Run receiver is not bound directly to a provable test or callback"
	}
	if row.Reason != "" {
		s.noteIssue(row.Reason)
	}
	if row.owner != nil {
		row.part = normalized(name)
		row.owner.names[row.part]++
		row.Name = row.owner.name + "/" + row.part
	}
	if row.Reason != "" {
		return
	}
	if !isDirect(call, stack, row.owner) {
		row.Reason = "Go Run is not directly in its test or callback body"
		return
	}
	if len(args) != 2 {
		row.Reason = "Go Run has no provable inline callback"
		s.noteIssue(row.Reason)
		return
	}
	if fn, ok := unparen(args[1]).(*ast.FuncLit); ok {
		child := s.function(row.Name, fn.Type, fn.Body)
		if child != nil {
			child.parent = row
			return
		}
	}
	row.Reason = "Go Run has no provable inline callback"
	s.noteIssue(row.Reason)
}

func hasJumps(body *ast.BlockStmt) bool {
	found := false
	ast.Inspect(body, func(node ast.Node) bool {
		switch stmt := node.(type) {
		case *ast.FuncLit:
			return false // An inline callback has its own control flow and scope.
		case *ast.LabeledStmt:
			found = true
		case *ast.BranchStmt:
			found = stmt.Tok == token.GOTO || found
		}
		return !found
	})
	return found
}

func isDirect(call *ast.CallExpr, stack []ast.Node, owner *scope) bool {
	var expr ast.Expr = call
	for i := len(stack) - 1; i > 0; i-- {
		switch parent := stack[i].(type) {
		case *ast.ParenExpr:
			expr = parent
		case *ast.ExprStmt:
			return stack[i-1] == owner.block && parent.X == expr
		default:
			return false
		}
	}
	return false
}

func (s *scan) unclaimed(lit *ast.BasicLit) {
	name, ok := literal(lit)
	if !ok || !acTitle.MatchString(name) {
		return
	}
	row := s.at(lit.Pos())
	row.Literal = name
	row.IDs = acTitle.FindAllString(name, -1)
	row.Reason = "Go AC literal has no provable test name"
}
