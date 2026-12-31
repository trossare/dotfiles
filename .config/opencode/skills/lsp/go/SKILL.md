---
name: go
description: Use when navigating, reviewing, debugging, or editing Go code. Use Mason's gopls CLI for symbol lookup, references, interface implementations, call hierarchy, and diagnostics.
---

# Go with gopls

Run commands from the target Go module or workspace using the shell tool's
`workdir`. Invoke `gopls` by name from PATH. Always supply a subcommand; bare
`gopls` starts a server waiting for input.

## Navigate

Use `symbols` to locate declarations in a file. For position-based queries,
read the current file and point at the identifier using `file.go:line:column`
(both one-based, with columns counted in bytes). Replace the example paths
and positions with the actual ones.

```sh
gopls symbols server.go
gopls definition server.go:42:9
gopls references server.go:42:9
gopls implementation server.go:42:9
gopls call_hierarchy server.go:42:9
```

Before changing a shared signature, inspect references and relevant interface
implementations. Use `call_hierarchy` to trace calls to and from a function.

## Verify changes

After editing Go code, check the changed files together and inspect the output
for diagnostics. Run the project's relevant Go tests to verify behavior.

```sh
gopls check server.go server_test.go
```

If package loading fails, check `go env GOMOD GOWORK` and the project's build
tags. Report any verification gaps. If `gopls` is not found on PATH, report
that and fall back to Go tooling and text search.
