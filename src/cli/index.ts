#!/usr/bin/env node
// bitbucket-cli: shell client for Bitbucket Cloud.
//
// Argv parsing, help, the bridge round trip, --select, and
// install-skill come from ultra-mcp-toolkit/cli. This file supplies the
// manifest, direct mode, and the skill directory.

import { createCli } from "ultra-mcp-toolkit/cli";

import { BITBUCKET_CODE_API_TOOL_NAME, SOCKET_ENV } from "../codeapi/tool.js";
import { operations } from "../core/operations.js";
import { withOptionalWorkspace } from "../core/workspace.js";
import { BITBUCKET_SKILL_DIR } from "../skill-dir.js";
import { callDirect } from "./direct.js";

const cli = createCli({
  cliName: "bitbucket-cli",
  socketEnvVar: SOCKET_ENV,
  codeApiToolName: BITBUCKET_CODE_API_TOOL_NAME,
  // Help shows `workspace` as optional: the server or direct mode fills
  // in BITBUCKET_WORKSPACE.
  manifest: withOptionalWorkspace(operations),
  callDirect,
  skillDir: BITBUCKET_SKILL_DIR,
  directModeEnvVars: ["BITBUCKET_WORKSPACE", "BITBUCKET_API_TOKEN"],
});

void cli.run(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    process.stderr.write(`bitbucket-cli: unexpected error: ${(err as Error).stack ?? err}\n`);
    process.exit(1);
  },
);
