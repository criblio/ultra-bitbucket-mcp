---
name: bitbucket
description: >-
  Read and act on Bitbucket Cloud pull requests, diffs, commits, pipelines,
  and repositories via the bundled bitbucket-cli shell binary. Use when the
  user mentions Bitbucket, a PR id with a repo slug, a pipeline run, or asks
  to review, approve, merge, or comment on a Bitbucket PR.
---
# Bitbucket CLI

`bitbucket-cli` reaches Bitbucket one of two ways:

- **Through the bitbucket MCP server** in code-api mode (it exposes a
  `bitbucket_code_api` tool, which returns the CLI path). The CLI finds the
  running server by itself; `bitbucket-cli status` shows how it would
  connect. If it reports no server, prefix commands with the
  `BITBUCKET_MCP_SOCKET=<socketAddress>` that `bitbucket_code_api` returned.
- **Standalone**, with `BITBUCKET_WORKSPACE` and `BITBUCKET_API_TOKEN` (or
  `BITBUCKET_USERNAME` + `BITBUCKET_APP_PASSWORD`) in the environment or a
  `.env.local`. Never put credentials on the command line. `bitbucket-cli`
  is on the PATH after `npm install -g ultra-bitbucket-mcp`; without
  installing, run `npx -y -p ultra-bitbucket-mcp bitbucket-cli <op> [--flag=value ...]`.

When a call fails, read its error before reaching for another Bitbucket
client: it says whether the server or the credentials are missing.

`--workspace` defaults to `BITBUCKET_WORKSPACE`; pass it only for another
workspace. Run `bitbucket-cli --help` once for the categories,
`bitbucket-cli pullrequest --help` for one category's operations, and
`bitbucket-cli <op> --help` for an operation's flags.

## Output

Every call prints a trimmed summary as JSON, then `ref: /path/to/full.json`
with the complete response. Ask for just the fields you need:

```bash
bitbucket-cli pullrequest.list --repo_slug=REPO --state=OPEN --select=values.id,values.title,values.author
```

`--select-from=ref` selects from the full response instead.

## Review a pull request

```bash
bitbucket-cli pullrequest.get --repo_slug=REPO --pr_id=123
bitbucket-cli diff.get --repo_slug=REPO --pr_id=123
```

`diff.get` prints the file tree (paths, status, line counts) and leaves
every file's hunks in the ref file, so the diff never has to pass through
your context whole. Lock, build, and vendor files are excluded by default
(`--include_generated=true` keeps them); `--includes='src/**'` narrows to
matching paths. Then read only what you need from the ref:

```bash
# One file's hunks
jq -r '.files[] | select(.path == "src/app.ts") | .hunks[] | .header, .lines[]' /path/to/full.json
# Find added lines that mention TODO, with their file
jq -r '.files[] | .path as $p | .hunks[].lines[] | select(startswith("+") and test("TODO")) | "\($p): \(.)"' /path/to/full.json
```

Comments, tasks, and CI:

```bash
bitbucket-cli pullrequest.comments_list --repo_slug=REPO --pr_id=123
bitbucket-cli pullrequest.statuses --repo_slug=REPO --pr_id=123
bitbucket-cli pullrequest.list_pending_review --repo_slug=REPO
```

## Write

Write operations return a short acknowledgement, not the resource. Plain
text in `--content` or `--summary` is sent as Bitbucket's `{ "raw": ... }`;
other object flags take JSON.

```bash
bitbucket-cli pullrequest.comment_add --repo_slug=REPO --pr_id=123 --content='Looks good. One question on the retry loop.'
bitbucket-cli pullrequest.comment_add --repo_slug=REPO --pr_id=123 --content='Agreed.' --parent='{"id": 456}'
bitbucket-cli pullrequest.comment_add --repo_slug=REPO --pr_id=123 --content='Off by one?' --inline='{"path": "src/app.ts", "to": 42}'
bitbucket-cli pullrequest.approve --repo_slug=REPO --pr_id=123
bitbucket-cli pullrequest.create --repo_slug=REPO --title='Fix retry' --source='{"branch": {"name": "fix-retry"}}' --summary='Why and how.'
```

## Pipelines

```bash
bitbucket-cli pipeline.list_runs --repo_slug=REPO --sort=-created_on --pagelen=5
bitbucket-cli pipeline.steps_list --repo_slug=REPO --pipeline_uuid='{uuid}'
bitbucket-cli pipeline.step_logs --repo_slug=REPO --pipeline_uuid='{uuid}' --step_uuid='{uuid}' --errors_only=true
```

`step_logs` prints filtered, line-numbered lines (`--grep`, `--tail`,
`--max_lines`, default cap 500); the whole log is in the ref file.

## Several calls in one script

For loops or joins, import the script module instead of running
`bitbucket-cli` once per call. `bitbucket_code_api` returns its path as
`module`. `call(op, args)` takes the same operations and flags (as object
keys) and resolves to `{ summary, ref }`:

```bash
node --input-type=module -e '
import { call } from "<module>";
const ids = [101, 102, 103];
const prs = await Promise.all(ids.map((pr_id) => call("pullrequest.get", { repo_slug: "REPO", pr_id })));
for (const { summary } of prs) console.log(summary.id, summary.state, summary.title);
'
```

`readRef(ref)` parses a full response, such as `diff.get`'s hunks.

## Disabled actions

`BITBUCKET_DISABLED_ACTIONS` (e.g. `pullrequest.merge,pullrequest.decline`)
is honored end to end: a disabled operation errors before any request.
