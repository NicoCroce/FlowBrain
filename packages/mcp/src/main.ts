import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { findRegistry, isRegistry, SearchLog, searchesFile } from "@flowbrain/core";
import { createMulti } from "./multi.js";
import { cachedLoader, createServer } from "./server.js";

/**
 * `flowbrain serve`: MCP server over stdio. Root: --root <dir>, $FLOWBRAIN_ROOT, the project's `.flowbrain` where the
 * session was opened (in that folder or above it) or the current directory. With `--sync` and a `syncFn` (passed by the CLI),
 * it reindexes only when a clone has advanced.
 */
export async function serve(argv: string[], env: NodeJS.ProcessEnv = process.env, syncFn?: (root: string) => Promise<unknown>): Promise<void> {
  const i = argv.indexOf("--root");
  // INIT_CWD: the folder it was invoked from, when the command goes through pnpm or npm.
  const root = resolve(i !== -1 && argv[i + 1] ? argv[i + 1]! : (env.FLOWBRAIN_ROOT ?? (await findRegistry(env.INIT_CWD ?? process.cwd())) ?? "."));
  const sync = syncFn && argv.includes("--sync") ? syncFn : undefined;
  const log = new SearchLog(searchesFile(root, env));
  // A folder with `flowbrain.yaml` serves all its brains; otherwise it is a single brain.
  const server = (await isRegistry(root))
    ? createServer(() => Promise.reject(new Error("no brain")), createMulti(root, sync ? { sync: sync } : {}), log)
    : createServer(cachedLoader(root, sync ? () => sync(root) : undefined), undefined, log);
  await server.connect(new StdioServerTransport());
}

// Only when this file is run directly; inside the bundled package everything is one file and it starts the CLI.
const isMain = process.argv[1] !== undefined && /[\\/]mcp[\\/]src[\\/]main\.[cm]?[jt]s$/.test(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) await serve(process.argv.slice(2));
