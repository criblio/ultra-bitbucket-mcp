// Fetch a pipeline step's log.
//
// The endpoint serves application/octet-stream (after a 302 to a signed
// CDN URL) and answers 406 to the client's default Accept: text/plain.
// A step with no stored log (skipped, not started, or expired) is a
// 404, which gets a message the agent can act on instead of a bare
// HTTP error.

import { BitbucketApiError, type HttpClient } from "../../auth/bitbucket-client.js";

export const STEP_LOG_ACCEPT = "application/octet-stream";

export async function fetchStepLog(client: HttpClient, path: string): Promise<string> {
  try {
    return await client.getText(path, undefined, { accept: STEP_LOG_ACCEPT });
  } catch (err) {
    if (err instanceof BitbucketApiError && err.statusCode === 404) {
      throw new Error(
        "This step has no log (Bitbucket returns 404 when a step was skipped, never started, " +
          "or its log has expired). Check the step's state with pipeline.step_get.",
      );
    }
    throw err;
  }
}
