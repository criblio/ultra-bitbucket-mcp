// MCP SDK v2's McpServer validates tool arguments against the listed
// inputSchema before the handler runs (v1 never did). These checks run
// every tool's real schema through the SDK's own validator.

import { fromJsonSchema, type JsonSchemaType } from "@modelcontextprotocol/server";
import { buildInputSchema, type ConsolidatedToolDef } from "ultra-mcp-toolkit/tool";
import { describe, expect, it } from "vitest";

import type { BitbucketConfig } from "../config.js";
import { branchingTool } from "./branching.js";
import { commitTool } from "./commit.js";
import { createDiffTool } from "./diff.js";
import { pipelineTool } from "./pipeline.js";
import { pullRequestTool } from "./pullrequest.js";
import { repositoryTool } from "./repository.js";
import { userTool } from "./user.js";
import { workspaceTool } from "./workspace.js";

const consolidated: ConsolidatedToolDef[] = [
  pullRequestTool,
  repositoryTool,
  commitTool,
  userTool,
  workspaceTool,
  pipelineTool,
  branchingTool,
];
const diffTool = createDiffTool({
  config: {} as BitbucketConfig,
  client: { get: async () => ({}) } as never,
});

async function issues(schema: object, args: Record<string, unknown>): Promise<string[]> {
  const r = await fromJsonSchema(schema as JsonSchemaType)["~standard"].validate(args);
  return "issues" in r && r.issues ? r.issues.map((i) => i.message) : [];
}

describe("tool schemas under SDK v2 argument validation", () => {
  it("accept every action of every consolidated tool", async () => {
    const failures: string[] = [];
    for (const tool of consolidated) {
      const schema = buildInputSchema(tool);
      for (const action of Object.keys(tool.actions)) {
        const found = await issues(schema, { action });
        if (found.length) failures.push(`${tool.name}.${action}: ${found.join("; ")}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("accept every bitbucket_diff action", async () => {
    for (const action of ["get", "get_file", "get_files", "grep"]) {
      expect(await issues(diffTool.inputSchema, { action })).toEqual([]);
    }
  });

  it("still reject unknown actions", async () => {
    expect(await issues(buildInputSchema(pullRequestTool), { action: "nope" })).not.toEqual([]);
  });
});
