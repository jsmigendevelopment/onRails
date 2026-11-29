// Inert test fixture for issue 838: a reviewed use passes.
eval(code) // suspicious-code-allow dynamic-exec: the REPL shell, input typed by the person https://github.com/example-org/example-app/pull/7
// suspicious-code-allow dynamic-exec: same, comment on the line above https://github.com/example-org/example-app/pull/7#issuecomment-1
new Function('a', 'return a')
