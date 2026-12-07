/**
 * owpr as a package: the same run the command line does, to
 * be called from code.
 *
 * ```ts
 * import { run, DEFAULTS } from "ow-plugin-runner";
 *
 * const result = await run(
 *   { ...DEFAULTS, vault: "notes", trust: true, runs: [{ plugin: "./my-plugin", fn: "myPlugin.export" }] },
 *   { say: console.error, obsidian: () => {}, fetch, env: process.env },
 * );
 * ```
 */
export { DEFAULTS, parseArgs, type Call, type Options } from "./args.ts";
export { main } from "./cli.ts";
export { defaultCacheDir, installObsidian, type Installed } from "./install.ts";
export { resolveVersion } from "./releases.ts";
export { EXIT, run, RunError, type CallResult, type Io, type RunResult } from "./run.ts";
