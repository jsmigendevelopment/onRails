# Inert test fixture for issue 838: a reviewed use passes.
exec(compile(source, name, 'exec'))  # suspicious-code-allow dynamic-exec: the plugin loader, trusted folder https://github.com/example-org/example-app/pull/7
