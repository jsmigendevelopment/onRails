import assert from "node:assert/strict";
import { fixture, goTest, GO_REQUIRED, run } from "./red-on-main-go-fixture.mjs";
import { test } from "node:test";
test("AC-1158-3: an alias cannot take the name of a failing Go subtest", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    alias := t
    alias.Run("AC-12-5", func(t *testing.T) {})
    t.Run("AC-12-5", func(t *testing.T) { t.Fatal("the intended subtest fails") })
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*receiver[^\n]*\| p_test.go \|$/m);
  assert.match(r.output, /0 green on base/);
});

test("AC-1158-3: a computed child can collide with a slash literal and blocks every sibling AC", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    t.Run("group", func(t *testing.T) {
      name := "AC-" + "12-5"
      t.Run(name, func(t *testing.T) {})
    })
    t.Run("group/AC-12-5", func(t *testing.T) { t.Fatal("the intended subtest fails") })
    t.Run("AC-12-6", func(t *testing.T) {})
  }
  func TestOther(t *testing.T) {
    t.Run("AC-12-7", func(t *testing.T) {})
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*slash[^\n]*\| p_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-6 \| cannot-run \([^\n]*non-literal[^\n]*\| p_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-7 \| green on base \| p_test.go \|$/m);
});

test("AC-1158-3: an AC title passed to a Go method-value alias gets a cannot-run row", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    run := t.Run
    run("AC-12-5", func(t *testing.T) { t.Fatal("aliased callback") })
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*receiver[^\n]*\| p_test.go \|$/m);
  assert.match(r.output, /0 green on base, 1 cannot-run/);
});

test("AC-1158-3: a two-step Go Run alias with a formatted name is reported", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": `package sample
import ("fmt"; "testing")
func TestParent(t *testing.T) {
  run := t.Run
  copied := run
  copied(fmt.Sprintf("%s-%d-%d", "AC", 12, 5), func(t *testing.T) { t.Fatal("aliased callback") })
  t.Run("AC-12-6", func(t *testing.T) {})
}
` }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| Go \| cannot-run \([^\n]*Run method alias[^\n]*\| p_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-6 \| cannot-run \([^\n]*Run method alias[^\n]*\| p_test.go \|$/m);
  assert.match(r.output, /0 green on base/);
});

test("AC-1158-3: an uncovered Go AC literal is reported even when another row has the same ID", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `var title = "AC-12-5: unknown path"
  func TestParent(t *testing.T) {
    t.Run("AC-12-5", func(t *testing.T) {})
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*no provable test name[^\n]*\| p_test.go \|$/m);
  assert.equal(r.output.match(/^\| AC-12-5 \|/gm)?.length, 2, r.output);
});

test("AC-1158-3: a slash literal alone blocks otherwise literal Go sibling ACs", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    t.Run("group/one", func(t *testing.T) {})
    t.Run("AC-12-5", func(t *testing.T) {})
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*slash[^\n]*\| p_test.go \|$/m);
});

test("AC-1158-3: a bare Run call with a computed name blocks otherwise literal Go sibling ACs", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func Run(name string, body func(*testing.T)) {}
  func TestParent(t *testing.T) {
    name := "dynamic"
    Run(name, func(t *testing.T) {})
    t.Run("AC-12-5", func(t *testing.T) {})
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*non-literal[^\n]*\| p_test.go \|$/m);
});

test("AC-1158-3: a repeated literal Go subtest name is ambiguous", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    t.Run("AC-12-5", func(t *testing.T) {})
    t.Run("AC-12-5", func(t *testing.T) { t.Fatal("duplicate") })
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*duplicate[^\n]*\| p_test.go \|$/m);
  assert.match(r.output, /0 green on base/);
});

test("AC-1158-3: a backward goto cannot hide a failing second Go subtest invocation", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    count := 0
  again:
    count++
    t.Run("AC-12-5", func(t *testing.T) {
      if count == 2 { t.Fatal("only the second invocation fails") }
    })
    if count < 2 { goto again }
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*label or goto[^\n]*\| p_test.go \|$/m);
  assert.match(r.output, /0 green on base/);
});

test("AC-1158-3: an existing literal Go subtest moved into a loop is reported", GO_REQUIRED, () => {
  const before = 't.Run("AC-12-5", func(t *testing.T) {})';
  const source = (body) => goTest("sample", `func TestParent(t *testing.T) {
    ${body}
    t.Run("AC-12-6", func(t *testing.T) {})
  }`);
  const r = run(fixture({ "p_test.go": source(before) }, {
    "p_test.go": source(`for i := 0; i < 2; i++ { ${before} }`),
  }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*directly[^\n]*\| p_test.go \|$/m);
  assert.doesNotMatch(r.output, /^\| AC-12-6 \|/m);
});

test("AC-1158-3: an AC inside a named Go callback is reported", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    t.Run("group", group)
    t.Run("AC-12-6", func(t *testing.T) {})
  }
  func group(t *testing.T) {
    t.Run("AC-12-5", func(t *testing.T) { t.Fatal("named callback") })
  }`) }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| AC-12-5 \| cannot-run \([^\n]*callback[^\n]*\| p_test.go \|$/m);
  assert.match(r.output, /^\| AC-12-6 \| cannot-run \([^\n]*callback[^\n]*\| p_test.go \|$/m);
});

test("AC-1158-3: Go subtest names built from expressions are reported", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": goTest("sample", `func TestParent(t *testing.T) {
    t.Run("AC-12-5" + " extra", func(t *testing.T) {})
    name := "AC-12-6"
    t.Run(name, func(t *testing.T) {})
  }`) }));
  assert.equal(r.status, 1, r.output);
  for (const id of ["AC-12-5", "AC-12-6"]) {
    assert.match(r.output, new RegExp(`^\\| ${id} \\| cannot-run \\(.*non-literal.*\\| p_test.go \\|$`, "m"));
  }
});

test("AC-1158-3: a formatted Go subtest name without an AC literal is reported", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": `package sample
import ("fmt"; "testing")
func TestParent(t *testing.T) {
  t.Run(fmt.Sprintf("%s-%d-%d", "AC", 12, 5), func(t *testing.T) { t.Fatal("computed AC failed") })
}
` }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| Go \| cannot-run \(Go Run has a non-literal subtest name\) \| p_test.go \|$/m);
  assert.match(r.output, /0 green on base/);
});

test("AC-1158-3: an existing computed Go name is reported when its file changes", GO_REQUIRED, () => {
  const source = goTest("sample", `func TestParent(t *testing.T) {
    name := "ordinary"
    t.Run(name, func(t *testing.T) {})
  }`);
  const r = run(fixture({ "p_test.go": source }, { "p_test.go": source + "// changed\n" }));
  assert.equal(r.status, 1, r.output);
  assert.match(r.output, /^\| Go \| cannot-run \(Go Run has a non-literal subtest name\) \| p_test.go \|$/m);
});

test("AC-1158-3: Go syntax that can hide a different execution never reports green", GO_REQUIRED, () => {
  const callback = "func(t *testing.T) {}";
  const attacks = [
    ["loop body", `for i := 0; i < 2; i++ { t.Run("ID", ${callback}) }`, /directly/],
    ["loop condition", `for i := 0; i < 2 && t.Run("ID", ${callback}); i++ {}`, /directly/],
    ["loop initializer", `for more := t.Run("ID", ${callback}); more; more = false {}`, /directly/],
    ["loop update", `for i := 0; i < 0; t.Run("ID", ${callback}) {}`, /directly/],
    ["if condition", `if t.Run("ID", ${callback}) {}`, /directly/],
    ["if body", `if false { t.Run("ID", ${callback}) }`, /directly/],
    ["defer", `defer t.Run("ID", ${callback})`, /directly/],
    ["goroutine", `go t.Run("ID", ${callback})`, /directly/],
    ["cleanup closure", `t.Cleanup(func(){t.Run("ID", ${callback})})`, /directly/],
    ["shadowed receiver", `{ t := fakeT{}; t.Run("ID", ${callback}) }`, /receiver/],
    ["method expression", `(*testing.T).Run(t, "ID", ${callback})`, /receiver/],
    ["computed split", `t.Run("AC-" + "NN-1", ${callback})`, /non-literal/],
    ["computed wrapper", `t.Run(strings.TrimSpace(" ID "), ${callback})`, /non-literal/],
    ["escaped parameter", `helper(t); t.Run("ID", ${callback})`, /escapes/],
    ["normalized duplicate", `t.Run("some ID", ${callback}); t.Run("some_ID", ${callback})`, /duplicate/],
    ["generated suffix", `for i:=0;i<2;i++ { t.Run("ID", ${callback}) }; t.Run("ID#01", func(t *testing.T){t.Fatal("must never be green")})`, /duplicate/],
    ["nested slash", `t.Run("group/child", func(t *testing.T){ t.Run("ID", ${callback}) })`, /receiver|slash/],
  ];
  const roots = attacks.map(([, template], i) => {
    const n = 100 + i;
    const code = template.replaceAll("ID", `AC-${n}-1`).replaceAll("NN", String(n));
    return `func TestRoot${n}(t *testing.T) { ${code} }`;
  });
  const r = run(fixture({}, { "p_test.go": `package sample
import ("testing"; "strings")
type fakeT struct{}
func (fakeT) Run(string,func(*testing.T)) {}
func helper(t *testing.T) {}
${roots.join("\n")}
` }));
  assert.equal(r.status, 1, r.output);
  for (const [[label, , reason], i] of attacks.map((attack, i) => [attack, i])) {
    const rows = r.output.split("\n").filter((line) => line.startsWith(`| AC-${100 + i}-1 |`));
    assert.ok(rows.length, `${label}: ${r.output}`);
    assert.ok(rows.every((line) => line.includes("cannot-run")), `${label}: ${rows}`);
    assert.ok(rows.some((line) => reason.test(line)), `${label}: ${rows}`);
  }
  assert.match(r.output, /0 green on base/);
});

test("AC-1158-3: Go parser resolves an import alias and the callback's own parameter", GO_REQUIRED, () => {
  const r = run(fixture({}, { "p_test.go": `package sample
import tt "testing"
type T = tt.T
func TestParent(outer *T) {
  outer.Run(`+"\x60group\x60"+`, func(inner *tt.T) {
    inner.Run("check AC-12-8", func(current *tt.T) { current.Fatal("alias body ran") })
  })
}
` }));
  assert.equal(r.status, 0, r.output);
  assert.match(r.output, /\| AC-12-8 \| red \(assertion\)/);
  assert.match(r.output, /TestParent\/group\/check_AC-12-8:.*alias body ran/);
});
