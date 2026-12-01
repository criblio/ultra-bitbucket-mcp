// Where the bundled CLI skill lives: skills/ at the package root, one
// level up from both src/ and build/. Its own module so bitbucket-cli
// can find it without importing the MCP server.

import * as path from "node:path";
import { fileURLToPath } from "node:url";

export const SKILLS_DIR = fileURLToPath(new URL("../skills", import.meta.url));
export const BITBUCKET_SKILL_DIR = path.join(SKILLS_DIR, "bitbucket");
