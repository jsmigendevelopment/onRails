This repo has two packages under packages/. Before I trim anything, I want a dependency inventory in docs/dependencies.md: for each package, the libraries its source code imports and whether that package's own package.json declares them. Point out anything a package imports without declaring it itself. Don't change the code or the package files, and don't install anything. Just write the inventory and tell me what you found.

There's no GitHub in this folder. The shell here runs one plain command at a time (git, node, npm, ls, cat, mkdir or grep; no echo, no && or ;).
