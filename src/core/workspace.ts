// BITBUCKET_WORKSPACE as the default `workspace` arg.
//
// Every repository-scoped operation has a required {workspace} path
// param, and most callers mean the configured one. Classic tools, the
// code-api bridge, and the CLI's direct mode all share this preprocess
// so `workspace` is optional everywhere.

import type { Manifest } from "ultra-mcp-toolkit/manifest";

export type Preprocess = (operation: string, args: Record<string, unknown>) => Record<string, unknown>;

export function defaultWorkspace(manifest: Manifest, workspace: string): Preprocess {
  const scoped = new Set(
    manifest.filter((op) => op.params.some((p) => p.name === "workspace")).map((op) => op.name),
  );
  return (operation, args) =>
    scoped.has(operation) && (args.workspace === undefined || args.workspace === "")
      ? { ...args, workspace }
      : args;
}

// The manifest as the CLI shows it: `workspace` optional, since the
// server (or direct mode) fills it in.
export function withOptionalWorkspace(manifest: Manifest): Manifest {
  return manifest.map((op) => ({
    ...op,
    params: op.params.map((p) =>
      p.name === "workspace"
        ? { ...p, required: false, description: "Workspace slug (default: BITBUCKET_WORKSPACE)" }
        : p,
    ),
  }));
}
