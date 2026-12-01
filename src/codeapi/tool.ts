// The single MCP tool in code-api mode.
//
// Calling it returns the bitbucket-cli path and the bridge socket; the
// agent then drives Bitbucket from its shell, where it can filter and
// loop over results without passing them through the model.

import { createCodeApiTool, scriptUsage, type CodeApiToolContext, type CodeApiToolResponse } from "ultra-mcp-toolkit/code-api";

export const BITBUCKET_CODE_API_TOOL_NAME = "bitbucket_code_api";
export const SOCKET_ENV = "BITBUCKET_MCP_SOCKET";

const { definition } = createCodeApiTool({
  toolName: BITBUCKET_CODE_API_TOOL_NAME,
  cliBinaryName: "bitbucket-cli",
  socketEnvVar: SOCKET_ENV,
  description:
    "Access Bitbucket Cloud via the bundled bitbucket-cli shell binary. Call once to get the " +
    "binary path and socket address; then run `bitbucket-cli <op> --flag=value`, which prints a " +
    "trimmed summary and a ref path to the full response.",
});

export const bitbucketCodeApiToolDefinition = definition;

// A concrete first command and the diff flow. The toolkit's generic
// snippet only shows `<op> --flag=value`.
export function buildCodeApiToolResponse(ctx: CodeApiToolContext): CodeApiToolResponse {
  // `node <path>`: a local build's CLI isn't executable.
  const cmd = `node ${ctx.cliPath}`;
  const usage = [
    `# The prefix is optional when bitbucket-cli finds this server itself`,
    `# (\`${cmd} status\` shows it); keep it if that reports no server.`,
    `${SOCKET_ENV}=${ctx.socketAddress} \\`,
    `  ${cmd} pullrequest.get --repo_slug=REPO --pr_id=123`,
    `# stdout: trimmed summary as JSON, then \`ref: /path\` to the full`,
    `# response. --select=a.b,c prints only those fields (--select-from=ref:`,
    `# from the full response). workspace defaults to BITBUCKET_WORKSPACE.`,
    `# Diffs: diff.get prints the file tree; hunks are in the ref file.`,
    `# Discovery: \`--help\` lists categories, \`<category> --help\` ops.`,
    ...(ctx.modulePath ? scriptUsage(ctx.modulePath, `call("pullrequest.get", { repo_slug: "REPO", pr_id: 123 })`) : []),
  ].join("\n");
  return {
    cli: ctx.cliPath,
    socketEnv: SOCKET_ENV,
    socketAddress: ctx.socketAddress,
    ...(ctx.modulePath ? { module: ctx.modulePath } : {}),
    usage,
  };
}
