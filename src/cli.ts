import { readFileSync } from "node:fs";
import { HELP, parseArgs } from "./args.ts";
import { defaultCacheDir, installObsidian } from "./install.ts";
import { compareVersions, OLDEST, resolveVersion } from "./releases.ts";
import { EXIT, run, RunError, type Io } from "./run.ts";

/** The version of the package, read from its package.json: one folder up, from `src` as from `dist` */
const VERSION = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;

/** The program: reads the command line, does the run, and answers with the number to end with */
export async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseArgs(argv, (path) => JSON.parse(readFileSync(path, "utf8")) as unknown);
  const say = (text: string): void => {
    process.stderr.write(text + "\n");
  };
  switch (parsed.kind) {
    case "help":
      process.stdout.write(HELP);
      return EXIT.ok;
    case "version":
      process.stdout.write(VERSION + "\n");
      return EXIT.ok;
    case "error":
      say(parsed.message);
      return EXIT.usage;
    case "resolve-version":
      try {
        process.stdout.write((await resolveVersion(parsed.version, fetch)) + "\n");
        return EXIT.ok;
      } catch (error) {
        say(error instanceof Error ? error.message : String(error));
        return EXIT.usage;
      }
    case "install":
      return install(parsed.options.obsidianVersion, parsed.options.cacheDir ?? defaultCacheDir(), say);
    case "run":
      break;
  }

  const options = parsed.options;
  const io: Io = {
    say,
    fetch,
    env: process.env,
    obsidian: (text) => {
      if (options.verbose) {
        say(`[obsidian] ${text}`);
      }
    },
  };
  let giveUp: () => void = () => undefined;
  const stop = new Promise<void>((resolve) => {
    giveUp = resolve;
  });
  const onSignal = (): void => giveUp();
  // Heard until the run is over, and not once: a second Ctrl+C would otherwise end the program while the vault is being put back
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  try {
    const result = await run(options, io, stop);
    if (options.json) {
      process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    } else {
      for (const one of result.calls) {
        const name = `${one.plugin}: ${one.fn}`;
        say(one.ok ? `Done: ${name} (${(one.millis / 1000).toFixed(1)} s)` : `Failed: ${name}. ${one.error ?? ""}`);
        if (one.ok && one.result !== null) {
          process.stdout.write((typeof one.result === "string" ? one.result : JSON.stringify(one.result, null, 2)) + "\n");
        }
      }
    }
    if (options.verbose) {
      say("Milliseconds: " + Object.entries(result.timings).map(([name, millis]) => `${name} ${String(millis)}`).join(", "));
    }
    return result.ok ? EXIT.ok : EXIT.failed;
  } catch (error) {
    say(error instanceof Error ? error.message : String(error));
    return error instanceof RunError ? error.exit : EXIT.failed;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
}

/**
 * Fetches a version of Obsidian into the cache, as a run does, and ends with
 * the same numbers: 2 for a version there is none of, 3 when it cannot be
 * fetched. Ctrl+C lets go of what is being fetched, and what was fetched so
 * far is taken away.
 */
async function install(wanted: string, cacheDir: string, say: (text: string) => void): Promise<number> {
  const fetching = new AbortController();
  const onSignal = (): void => fetching.abort();
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  const fetcher: typeof fetch = (from, init) => fetch(from, { ...init, signal: fetching.signal });
  const tell = (error: unknown, exit: number): number => {
    if (fetching.signal.aborted) {
      say("The install was stopped.");
      return EXIT.stopped;
    }
    say(error instanceof Error ? error.message : String(error));
    return exit;
  };
  try {
    let version: string;
    try {
      version = await resolveVersion(wanted, fetcher);
    } catch (error) {
      return tell(error, EXIT.usage);
    }
    if (compareVersions(version, OLDEST) < 0) {
      say(`owpr runs Obsidian ${OLDEST} or newer, which brings the command line owpr talks to it through. ${version} is older.`);
      return EXIT.usage;
    }
    try {
      const installed = await installObsidian(version, cacheDir, fetcher, say);
      process.stdout.write(installed.program + "\n");
      return EXIT.ok;
    } catch (error) {
      return tell(error, EXIT.obsidian);
    }
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
}
