// Classic bitbucket_pipeline step_logs: the request Bitbucket accepts.
// Live, raw braces in the uuids got 404 and Accept: text/plain got 406
// (criblio/ultra-bitbucket-mcp#9).

import { describe, expect, it } from "vitest";

import { dispatch, type DispatcherContext } from "ultra-mcp-toolkit/tool";

import { operations } from "../src/core/operations.js";
import { trimRegistry } from "../src/core/trim-registry.js";
import { defaultWorkspace } from "../src/core/workspace.js";
import { pipelineTool } from "../src/tools/pipeline.js";

describe("classic step_logs", () => {
  it("encodes the uuids and asks for application/octet-stream", async () => {
    const seen: Array<{ path: string; accept?: string }> = [];
    const client = {
      async getText(path: string, _q?: unknown, opts?: { accept?: string }) {
        seen.push({ path, accept: opts?.accept });
        return "ok\nError: boom\n";
      },
      get: async () => ({}),
      post: async () => ({}),
      put: async () => ({}),
      delete: async () => ({}),
    };
    // No `workspace` in the call: the default must reach the handler.
    const ctx: DispatcherContext = { manifest: operations, client, trimRegistry, preprocess: defaultWorkspace(operations, "acme") };
    const out = await dispatch(
      pipelineTool,
      { action: "step_logs", repo_slug: "web", pipeline_uuid: "{p-1}", step_uuid: "{s-1}", errors_only: true },
      ctx,
    );
    expect(seen).toEqual([
      { path: "/repositories/acme/web/pipelines/%7Bp-1%7D/steps/%7Bs-1%7D/log", accept: "application/octet-stream" },
    ]);
    expect(JSON.stringify(out.result)).toContain("Error: boom");
  });
});
