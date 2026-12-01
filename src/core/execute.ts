// Execute hook for manifest operations that aren't one JSON request.
//
// Operations with `meta.custom` (diff.get, pipeline.step_logs,
// pullrequest.list_pending_review) are composed here from the same
// helpers the classic tools use. Everything else is plain verb
// dispatch. Code-api mode needs these as manifest operations because
// the bridge and the CLI only know the manifest.
//
// Their extra params arrive as query params (strings from the CLI),
// which this hook consumes instead of sending to Bitbucket.
//
// Write bodies are coerced too (coerceBody): CLI flags are strings, but
// Bitbucket wants objects for `content`, `parent`, `reviewers`, ...

import { defaultExecute, type ExecuteContext, type ExecuteFn } from "ultra-mcp-toolkit/manifest";

import type { HttpClient } from "../auth/bitbucket-client.js";
import { applyExcludes } from "./diff/excludes.js";
import { parseUnifiedDiff } from "./diff/parser.js";
import type { ExcludedFile, ParsedFile } from "./diff/types.js";
import { fetchStepLog } from "./pipeline/fetch-log.js";
import { filterLog, type LogFilterResult } from "./pipeline/log-filter.js";

export interface ExecuteOpts {
  // BITBUCKET_DIFF_INCLUDE_GENERATED: the default for include_generated.
  diffIncludeGenerated: boolean;
}

// diff.get's raw response. The summary (diffTreeSummary) drops `files`.
export interface DiffGetResponse {
  pr_id: string;
  head_sha: string;
  base_sha: string;
  total_files: number;
  total_additions: number;
  total_deletions: number;
  excluded_files: ExcludedFile[];
  files: ParsedFile[];
}

// pipeline.step_logs' raw response: the filtered result plus the whole
// log, so the ref file can be searched for anything the filter missed.
export interface StepLogsResponse extends LogFilterResult {
  log: string[];
}

export function createExecute(opts: ExecuteOpts): ExecuteFn {
  return async (ctx) => {
    switch (ctx.op.meta?.custom) {
      case "diff":
        return getDiff(ctx, opts);
      case "stepLogs":
        return getStepLogs(ctx);
      case "pendingReview":
        return listPendingReview(ctx);
      default:
        return defaultExecute(ctx.op.verb === "GET" ? ctx : { ...ctx, body: coerceBody(ctx.body) });
    }
  };
}

// Bitbucket's rendered-text fields take `{ raw: <markdown> }`.
const RAW_TEXT_FIELDS = new Set(["content", "summary"]);
const BOOLEAN_FIELDS = new Set(["close_source_branch", "draft"]);

// From the CLI every body value is a string: `--parent='{"id": 5}'`,
// `--content='Looks good'`, `--draft=true`. JSON-looking strings are
// parsed, plain text in a rendered-text field becomes `{ raw }`, and
// "true"/"false" in a boolean field become booleans. Classic tools
// already send objects, which pass through.
export function coerceBody(body: unknown): unknown {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return body;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    let v = typeof value === "string" ? parseJsonish(value) : value;
    if (typeof v === "string" && RAW_TEXT_FIELDS.has(key)) v = { raw: v };
    if (typeof v === "string" && BOOLEAN_FIELDS.has(key) && /^(true|false)$/i.test(v)) {
      v = v.toLowerCase() === "true";
    }
    out[key] = v;
  }
  return out;
}

function parseJsonish(value: string): unknown {
  const t = value.trim();
  if (!t.startsWith("{") && !t.startsWith("[")) return value;
  try {
    return JSON.parse(t);
  } catch {
    return value;
  }
}

async function getDiff(ctx: ExecuteContext, opts: ExecuteOpts): Promise<DiffGetResponse> {
  const client = ctx.client as unknown as HttpClient;
  const q = ctx.queryParams;
  const prPath = ctx.path.replace(/\/diff$/, "");
  const [pr, raw] = await Promise.all([
    client.get(prPath) as Promise<{
      id?: number;
      source?: { commit?: { hash?: string } };
      destination?: { commit?: { hash?: string } };
    }>,
    client.getText(ctx.path),
  ]);
  const parsed = parseUnifiedDiff(raw);
  const { kept, excluded } = applyExcludes(parsed.files, {
    includeGenerated: bool(q.include_generated) ?? opts.diffIncludeGenerated,
    includes: list(q.includes),
    extraExcludes: list(q.excludes),
  });
  return {
    pr_id: String(pr.id ?? prPath.split("/").pop()),
    head_sha: pr.source?.commit?.hash ?? "",
    base_sha: pr.destination?.commit?.hash ?? "",
    total_files: kept.length,
    total_additions: kept.reduce((s, f) => s + f.additions, 0),
    total_deletions: kept.reduce((s, f) => s + f.deletions, 0),
    excluded_files: excluded,
    files: kept,
  };
}

async function getStepLogs(ctx: ExecuteContext): Promise<StepLogsResponse> {
  const client = ctx.client as unknown as HttpClient;
  const q = ctx.queryParams;
  const raw = await fetchStepLog(client, ctx.path);
  const filtered = filterLog(raw, {
    errors_only: bool(q.errors_only),
    grep: q.grep === undefined ? undefined : String(q.grep),
    context_lines: int(q.context_lines),
    tail: int(q.tail),
    max_lines: int(q.max_lines),
  });
  return { ...filtered, log: raw.split("\n") };
}

// No Bitbucket endpoint for "PRs waiting on my review": look up the
// caller, then filter the PR list on reviewers.uuid.
async function listPendingReview(ctx: ExecuteContext): Promise<unknown> {
  const me = (await ctx.client.get("/user")) as { uuid?: string };
  if (!me.uuid) throw new Error("pullrequest.list_pending_review: /user did not return a uuid");
  return ctx.client.get(ctx.path, {
    ...ctx.queryParams,
    state: "OPEN",
    q: `reviewers.uuid="${me.uuid}"`,
  });
}

type QueryValue = ExecuteContext["queryParams"][string] | undefined;

function bool(v: QueryValue): boolean | undefined {
  if (v === undefined || v === "") return undefined;
  if (typeof v === "boolean") return v;
  return ["true", "1", "yes"].includes(String(v).toLowerCase());
}

function int(v: QueryValue): number | undefined {
  if (v === undefined || v === "") return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`expected a non-negative integer, got "${v}"`);
  return n;
}

// Repeated CLI flags arrive as an array, which the toolkit's query
// normalization joins with commas; so do comma-separated values.
function list(v: QueryValue): string[] | undefined {
  if (v === undefined || v === "") return undefined;
  return String(v)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
