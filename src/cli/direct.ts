// Direct mode: bitbucket-cli without an MCP server.
//
// When no server's bridge is found, the CLI builds a Bitbucket client
// from its own environment and dispatches through the same
// invokeAndSandbox the bridge uses, so the summary and ref look the
// same either way. The agent still never sees the credentials: the CLI
// process reads them, not the model.

import { invokeAndSandbox } from "ultra-mcp-toolkit/bridge";
import { createSandbox } from "ultra-mcp-toolkit/sandbox";
import type { CallDirectFn } from "ultra-mcp-toolkit/cli";

import { createBitbucketClient } from "../auth/bitbucket-client.js";
import { BITBUCKET_CODE_API_TOOL_NAME, SOCKET_ENV } from "../codeapi/tool.js";
import { getConfig } from "../config.js";
import { createExecute } from "../core/execute.js";
import { operations } from "../core/operations.js";
import { trimRegistry } from "../core/trim-registry.js";
import { defaultWorkspace } from "../core/workspace.js";

export class NotConnectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotConnected";
  }
}

export const callDirect: CallDirectFn = async (operation, args) => {
  let config;
  try {
    config = getConfig({ write: () => {} });
  } catch (err) {
    // Reaching direct mode means no server was found either, and that
    // is usually the real fix. A bare "missing credentials" made agents
    // conclude they had no Bitbucket access.
    throw new NotConnectedError(notConnectedMessage((err as Error).message));
  }
  const client = createBitbucketClient({ auth: config.auth, apiBase: config.apiBase });
  const sandbox = createSandbox({
    rootName: "ultra-bitbucket-mcp",
    staleMs: config.cacheTtlHours * 60 * 60 * 1000,
  });
  return invokeAndSandbox(
    {
      manifest: operations,
      client,
      sandbox,
      trimRegistry,
      disabledActions: config.toolFilter.disabledActions,
      execute: createExecute({ diffIncludeGenerated: config.diffIncludeGenerated }),
      preprocess: defaultWorkspace(operations, config.workspace),
    },
    operation,
    args,
  );
};

function notConnectedMessage(configError: string): string {
  return [
    `No running bitbucket MCP server was found for this session (${SOCKET_ENV} is unset),`,
    "and direct mode isn't configured:",
    `  ${configError.split("\n")[0]}`,
    "",
    `If the bitbucket MCP server is connected in code-api mode, it has a ${BITBUCKET_CODE_API_TOOL_NAME} tool:`,
    `call it and rerun this command prefixed with the ${SOCKET_ENV}=<socketAddress> it returns.`,
    "Use that rather than switching to a different Bitbucket client.",
    "",
    "For standalone use, set BITBUCKET_WORKSPACE and BITBUCKET_API_TOKEN (or BITBUCKET_USERNAME +",
    "BITBUCKET_APP_PASSWORD) in the environment or a .env.local file in the working directory.",
  ].join("\n");
}
