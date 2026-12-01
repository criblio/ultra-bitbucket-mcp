// Code-api mode end to end, with a stub Bitbucket client: the custom
// operations in core/execute.ts, the workspace default, body coercion,
// the bridge → bitbucket-cli round trip, and the CLI skill's examples.

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { startBridge, type BridgeServer } from "ultra-mcp-toolkit/bridge";
import { createCli } from "ultra-mcp-toolkit/cli";
import { createSandbox } from "ultra-mcp-toolkit/sandbox";
import { checkSkillAgainstManifest, readSkillDir } from "ultra-mcp-toolkit/skills";

import { BitbucketApiError } from "../src/auth/bitbucket-client.js";
import { bitbucketCodeApiToolDefinition, buildCodeApiToolResponse } from "../src/codeapi/tool.js";
import { coerceBody, createExecute } from "../src/core/execute.js";
import { operations } from "../src/core/operations.js";
import { trimRegistry } from "../src/core/trim-registry.js";
import { defaultWorkspace, withOptionalWorkspace } from "../src/core/workspace.js";
import { BITBUCKET_SKILL_DIR } from "../src/skill-dir.js";

const DIFF = `diff --git a/src/app.ts b/src/app.ts
index abc..def 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,3 +1,4 @@
 const a = 1;
-const b = 2;
+const b = 3;
+// TODO: retry
 export { a, b };
diff --git a/package-lock.json b/package-lock.json
index 111..222 100644
--- a/package-lock.json
+++ b/package-lock.json
@@ -1 +1 @@
-{"v": 1}
+{"v": 2}
`;

const LOG = ["+ npm ci", "added 10 packages", "Error: test failed", "exit 1"].join("\n");

interface Call {
  verb: string;
  path: string;
  query?: Record<string, unknown>;
  body?: unknown;
  accept?: string;
}

function stubClient() {
  const calls: Call[] = [];
  return {
    calls,
    async get(p: string, query?: Record<string, unknown>) {
      calls.push({ verb: "GET", path: p, query });
      if (p === "/user") return { uuid: "{me}", display_name: "Me" };
      if (p.endsWith("/pullrequests/7")) {
        return { id: 7, source: { commit: { hash: "head1" } }, destination: { commit: { hash: "base1" } } };
      }
      if (p.endsWith("/pullrequests")) {
        return { size: 1, page: 1, pagelen: 10, values: [{ id: 7, title: "Fix", state: "OPEN" }] };
      }
      return { ok: true };
    },
    async getText(p: string, _q?: unknown, opts?: { accept?: string }) {
      calls.push({ verb: "GET_TEXT", path: p, accept: opts?.accept });
      if (p.includes("/steps/%7Bnolog%7D/")) throw new BitbucketApiError("HTTP 404 Not Found", 404);
      return p.endsWith("/diff") ? DIFF : LOG;
    },
    async post(p: string, body?: unknown) {
      calls.push({ verb: "POST", path: p, body });
      return { id: 99 };
    },
    async put(p: string, body?: unknown) {
      calls.push({ verb: "PUT", path: p, body });
      return { id: 99 };
    },
    async delete(p: string) {
      calls.push({ verb: "DELETE", path: p });
      return {};
    },
  };
}

let tmp: string;
let bridge: BridgeServer | undefined;
let client: ReturnType<typeof stubClient>;

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "bb-code-api-"));
  client = stubClient();
  bridge = await startBridge({
    manifest: operations,
    client,
    sandbox: createSandbox({ rootName: "bb-test", sessionId: "s1", tmpDir: tmp }),
    trimRegistry,
    execute: createExecute({ diffIncludeGenerated: false }),
    preprocess: defaultWorkspace(operations, "acme"),
  });
});

afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
  delete process.env.BB_TEST_SOCKET;
  await fs.rm(tmp, { recursive: true, force: true });
});

async function cli(argv: string[]) {
  let out = "";
  let err = "";
  process.env.BB_TEST_SOCKET = bridge!.address;
  const code = await createCli({
    cliName: "bitbucket-cli",
    socketEnvVar: "BB_TEST_SOCKET",
    manifest: withOptionalWorkspace(operations),
    discovery: false,
    stdout: { write: (s) => void (out += s) },
    stderr: { write: (s) => void (err += s) },
  }).run(argv);
  const lines = out.trimEnd().split("\n");
  const ref = lines[lines.length - 1]?.replace(/^ref: /, "");
  const summary = code === 0 ? JSON.parse(lines.slice(0, -1).join("\n")) : undefined;
  return { code, err, summary, ref };
}

describe("bitbucket-cli over the bridge", () => {
  it("fills the default workspace and keeps an explicit one", async () => {
    const a = await cli(["pullrequest.get", "--repo_slug=web", "--pr_id=7"]);
    expect(a.code).toBe(0);
    const b = await cli(["pullrequest.get", "--workspace=other", "--repo_slug=web", "--pr_id=7"]);
    expect(b.code).toBe(0);
    expect(client.calls.map((c) => c.path)).toEqual([
      "/repositories/acme/web/pullrequests/7",
      "/repositories/other/web/pullrequests/7",
    ]);
  });

  it("diff.get: file tree in the summary, hunks in the ref, generated files excluded", async () => {
    const r = await cli(["diff.get", "--repo_slug=web", "--pr_id=7"]);
    expect(r.code).toBe(0);
    expect(r.summary).toMatchObject({
      pr_id: "7",
      head_sha: "head1",
      base_sha: "base1",
      total_files: 1,
      total_additions: 2,
      total_deletions: 1,
      file_tree: [{ path: "src/app.ts", status: "modified", additions: 2, deletions: 1 }],
      excluded_files: [{ path: "package-lock.json" }],
    });
    expect(JSON.stringify(r.summary)).not.toContain("TODO");
    const full = JSON.parse(await fs.readFile(r.ref!, "utf8"));
    expect(full.files[0].hunks[0].lines).toContain("+// TODO: retry");
    // One request for metadata, one for the diff text; nothing else.
    expect(client.calls.map((c) => `${c.verb} ${c.path}`)).toEqual([
      "GET /repositories/acme/web/pullrequests/7",
      "GET_TEXT /repositories/acme/web/pullrequests/7/diff",
    ]);
  });

  it("diff.get honors include_generated and includes", async () => {
    const all = await cli(["diff.get", "--repo_slug=web", "--pr_id=7", "--include_generated=true"]);
    expect(all.summary.total_files).toBe(2);
    const some = await cli(["diff.get", "--repo_slug=web", "--pr_id=7", "--include_generated=true", "--includes=*.json"]);
    expect(some.summary.file_tree.map((f: { path: string }) => f.path)).toEqual(["package-lock.json"]);
  });

  it("pipeline.step_logs filters the summary and keeps the whole log in the ref", async () => {
    const r = await cli([
      "pipeline.step_logs",
      "--repo_slug=web",
      "--pipeline_uuid={p}",
      "--step_uuid={s}",
      "--errors_only=true",
    ]);
    expect(r.code).toBe(0);
    expect(r.summary.total_lines).toBe(4);
    expect(r.summary.lines.join("\n")).toContain("Error: test failed");
    expect(r.summary.lines.join("\n")).not.toContain("added 10 packages");
    expect(r.summary.log).toBeUndefined();
    const full = JSON.parse(await fs.readFile(r.ref!, "utf8"));
    expect(full.log).toEqual(LOG.split("\n"));
    // The endpoint answers 406 to text/plain (criblio/ultra-bitbucket-mcp#9).
    expect(client.calls.find((c) => c.path.endsWith("/log"))?.accept).toBe("application/octet-stream");
  });

  it("pipeline.step_logs explains a step without a log", async () => {
    const r = await cli(["pipeline.step_logs", "--repo_slug=web", "--pipeline_uuid={p}", "--step_uuid={nolog}"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("This step has no log");
    expect(r.err).toContain("pipeline.step_get");
  });

  it("pullrequest.list_pending_review filters on the caller's uuid", async () => {
    const r = await cli(["pullrequest.list_pending_review", "--repo_slug=web", "--select=values.id"]);
    expect(r.code).toBe(0);
    expect(r.summary).toEqual({ values: [{ id: 7 }] });
    const list = client.calls.find((c) => c.path.endsWith("/pullrequests"));
    expect(list?.query).toMatchObject({ state: "OPEN", q: 'reviewers.uuid="{me}"' });
  });

  it("write flags arrive as Bitbucket objects", async () => {
    const r = await cli([
      "pullrequest.comment_add",
      "--repo_slug=web",
      "--pr_id=7",
      "--content=Looks good",
      '--parent={"id": 5}',
    ]);
    expect(r.code).toBe(0);
    expect(client.calls[0]).toMatchObject({
      verb: "POST",
      path: "/repositories/acme/web/pullrequests/7/comments",
      body: { content: { raw: "Looks good" }, parent: { id: 5 } },
    });
  });

  it("help shows workspace as optional", async () => {
    let out = "";
    await createCli({
      cliName: "bitbucket-cli",
      socketEnvVar: "BB_TEST_SOCKET",
      manifest: withOptionalWorkspace(operations),
      discovery: false,
      stdout: { write: (s) => void (out += s) },
    }).run(["pullrequest.get", "--help"]);
    expect(out).toMatch(/--workspace +path +optional — Workspace slug \(default: BITBUCKET_WORKSPACE\)/);
    expect(out).toMatch(/--repo_slug +path +required/);
  });
});

describe("coerceBody", () => {
  it("parses JSON, wraps rendered text, and reads booleans", () => {
    expect(
      coerceBody({
        content: "plain",
        summary: '{"raw": "already"}',
        reviewers: '[{"uuid": "{a}"}]',
        draft: "true",
        close_source_branch: "FALSE",
        message: "{not json",
        title: "true",
      }),
    ).toEqual({
      content: { raw: "plain" },
      summary: { raw: "already" },
      reviewers: [{ uuid: "{a}" }],
      draft: true,
      close_source_branch: false,
      message: "{not json",
      title: "true",
    });
  });

  it("leaves objects from classic tools alone", () => {
    const body = { content: { raw: "x" }, draft: false };
    expect(coerceBody(body)).toEqual(body);
    expect(coerceBody(undefined)).toBeUndefined();
  });
});

describe("defaultWorkspace", () => {
  it("only fills operations that take a workspace", () => {
    const pre = defaultWorkspace(operations, "acme");
    expect(pre("repository.get", { repo_slug: "web" })).toEqual({ repo_slug: "web", workspace: "acme" });
    expect(pre("repository.get", { workspace: "", repo_slug: "web" })).toEqual({ workspace: "acme", repo_slug: "web" });
    expect(pre("user.me", {})).toEqual({});
  });
});

describe("bitbucket_code_api tool", () => {
  it("is small, takes no input, and points at the CLI", () => {
    expect(bitbucketCodeApiToolDefinition.name).toBe("bitbucket_code_api");
    expect(bitbucketCodeApiToolDefinition.description.length).toBeLessThan(400);
    expect(bitbucketCodeApiToolDefinition.inputSchema.properties).toEqual({});
    const res = buildCodeApiToolResponse({ cliPath: "/x/build/cli/index.js", socketAddress: "/tmp/s.sock" });
    expect(res.usage).toContain("BITBUCKET_MCP_SOCKET=/tmp/s.sock \\\n  node /x/build/cli/index.js pullrequest.get");
    expect(JSON.stringify(res).length).toBeLessThan(1024);
  });

  it("hands out the script module, which exports the API", async () => {
    const res = buildCodeApiToolResponse({ cliPath: "/x/build/cli/index.js", socketAddress: "/tmp/s.sock", modulePath: "/x/build/script.js" });
    expect(res.module).toBe("/x/build/script.js");
    expect(res.usage).toContain('import { call } from "/x/build/script.js"');
    const mod = await import("../src/script.js");
    expect(typeof mod.call).toBe("function");
    expect(typeof mod.readRef).toBe("function");
  });
});

describe("skills/bitbucket", () => {
  it("every bitbucket-cli example names a real operation and real flags", async () => {
    const skill = await readSkillDir(BITBUCKET_SKILL_DIR);
    expect(skill.name).toBe("bitbucket");
    expect(
      checkSkillAgainstManifest(skill, operations, {
        cliName: "bitbucket-cli",
        metaCommands: ["status", "install-skill"],
      }),
    ).toEqual([]);
  });
});
