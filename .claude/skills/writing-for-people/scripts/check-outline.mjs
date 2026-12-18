#!/usr/bin/env node
// Compatibility entry point for onRails 0.8.x.
import { forwardTool } from "../../../../.agents/tools/cli.mjs";

process.exitCode = forwardTool("writing", "check-outline", process.argv.slice(2));
