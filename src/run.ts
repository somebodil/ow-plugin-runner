import { randomBytes } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { readFile, realpath, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { wordsOf, type Options } from "./args.ts";
import { cliOf, defaultCacheDir, installObsidian, programOfApp, resolveVersionKept, workDir } from "./install.ts";
import { chooseScreen, makeScreen, readLine, start, startArgs, type Running } from "./launch.ts";
import { ask, callCode, errorIn, hasCode, identityOf, newSocket, readReply, sameIdentity, socketPlaces, versionIn, type Answer, type Identity } from "./obsidian-cli.ts";
import { parsePlugin, placePlugin, removePlaced, type Placed, type PluginSource } from "./plugins.ts";
import { OLDEST, refuseTooOld } from "./releases.ts";
import { contentOf, keepSettings, prepareProfile, putBack, restoreSettings, SETTINGS_FOLDER, type Kept } from "./vault.ts";

/** How a run can end. The number is what the program ends with. */
export const EXIT = { ok: 0, failed: 1, usage: 2, obsidian: 3, timeout: 124, stopped: 130 } as const;

export class RunError extends Error {
  readonly exit: number;
  constructor(message: string, exit: number) {
    super(message);
    this.exit = exit;
  }
}

export interface CallResult {
  /** The id of the plugin */
  plugin: string;
  /** The name of the function on the window */
  fn: string;
  ok: boolean;
  /** What the function gave back, as JSON gives it; null for nothing */
  result: unknown;
  error: string | null;
  millis: number;
}

export interface RunResult {
  ok: boolean;
  /** The version of Obsidian that ran */
  obsidian: string;
  /** The name of the vault: its folder */
  vault: string;
  /** The plugins that were turned on for the run */
  plugins: string[];
  calls: CallResult[];
  /** How long each part took, in milliseconds */
  timings: Record<string, number>;
}

export interface Io {
  /** A line for the one who watches */
  say(text: string): void;
  /** A line Obsidian wrote */
  obsidian(text: string): void;
  fetch: typeof fetch;
  env: NodeJS.ProcessEnv;
}

/** Ends the run with `exit`, and with the words of what was thrown */
const endWith =
  (exit: number) =>
  (error: unknown): never => {
    throw new RunError(wordsOf(error), exit);
  };

const isFolder = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();

const sleep = (millis: number): Promise<void> => new Promise((done) => setTimeout(done, millis));

const seconds = (millis: number): string => String(Math.round(millis / 1000));

/**
 * Tries until something comes of it, or the time is over.
 *
 * @param attempt gives null when it is to be tried again
 * @param late the words the run ends with when the time is over
 */
async function until<T>(limit: number, every: number, attempt: () => Promise<T | null>, late: () => RunError): Promise<T> {
  const end = Date.now() + limit;
  for (;;) {
    const got = await attempt();
    if (got !== null) {
      return got;
    }
    if (Date.now() >= end) {
      throw late();
    }
    await sleep(every);
  }
}

/** The file in which a vault keeps the plugins it has turned on */
const ENABLED_PLUGINS = "community-plugins.json";

/** How long Obsidian may take to start and open the vault */
const START_LIMIT = 120_000;
/** How long a plugin may take to put up its function once it is turned on */
const FUNCTION_LIMIT = 60_000;
/** How long one short question to the command line may take: it is asked again after that */
const SHORT = 10_000;

/**
 * Calls functions of plugins in a vault, in an Obsidian that is started for
 * it and ended after it. The vault is left as it was found, apart from what
 * the functions themselves do to it.
 *
 * Obsidian is asked everything through its own command line, and nothing
 * else of it is used: whether it is ready (`version`), which vault it has
 * open (`vault`), that the vault is trusted (`plugins:restrict off`), that a
 * plugin is turned on (`plugin:enable`), and the call itself (`eval`).
 *
 * @param stop resolves when the run is to be given up, as on Ctrl+C: what was put into the vault is still taken away
 */
export async function run(options: Options, io: Io, stop: Promise<void> = new Promise(() => undefined)): Promise<RunResult> {
  const timings: Record<string, number> = {};
  const clock = (): number => Number(process.hrtime.bigint() / 1_000_000n);
  const lap = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
    const from = clock();
    try {
      return await work();
    } finally {
      timings[name] = (timings[name] ?? 0) + clock() - from;
    }
  };

  if (process.platform === "win32") {
    throw new RunError("owpr runs on macOS and Linux.", EXIT.usage);
  }
  // Told nothing, nothing is run
  if (options.runs.length === 0) {
    throw new RunError("Nothing to run: name a plugin and its function with --run <plugin> <function>. See --help.", EXIT.usage);
  }
  if (!options.trust) {
    throw new RunError(
      [
        "Obsidian runs no plugin in a vault until it is told that the vault is trusted (restricted mode). A run tells it so, as",
        '"Trust author and enable plugins" does in Obsidian: the plugins of the run and those the vault has turned on run with',
        "everything Obsidian can do. Say that you trust them with --trust.",
      ].join(" "),
      EXIT.usage,
    );
  }
  const vault = resolve(options.vault);
  if (!isFolder(vault)) {
    throw new RunError(`"${options.vault}" is not a folder: --vault names the folder of a vault.`, EXIT.usage);
  }
  const realVault = await realpath(vault);

  const args = Object.keys(options.args).length === 0 ? null : options.args;
  const pluginsDir = join(vault, SETTINGS_FOLDER, "plugins");
  const sourceOf = (spec: string): PluginSource => {
    try {
      return parsePlugin(spec, isFolder);
    } catch (error) {
      return endWith(EXIT.usage)(error);
    }
  };
  // A plugin that is named for more than one function is put in once
  const specs = [...new Set(options.runs.map((one) => one.plugin))];
  const sources = new Map(specs.map((spec) => [spec, sourceOf(spec)]));

  let kept: Kept | null = null;
  const placed: Placed[] = [];
  /** The id of the plugin each spec named */
  const ids = new Map<string, string>();
  /** The settings files of plugins that were written over for the run, with what they held, or null for none */
  const own: { file: string; before: Buffer | null }[] = [];
  let profile: string | null = null;
  let running: Running | null = null;
  let made: { display: string; stop(): void } | null = null;
  // A run that is given up: what is being fetched or asked is let go, and Obsidian is ended when it runs. All that
  // follows is inside `try`, so that the run ends as a stopped one whatever it was doing.
  let stopped = false;
  const givenUp = (): RunError => new RunError("The run was stopped.", EXIT.stopped);
  const fetching = new AbortController();
  /** Ends a question to the command line that is under way: when the run is given up, or Obsidian has ended */
  const asking = new AbortController();
  void stop.then(() => {
    stopped = true;
    fetching.abort();
    asking.abort();
    void running?.stop();
  });
  const fetcher: typeof fetch = (from, init) => io.fetch(from, { ...init, signal: fetching.signal });

  try {
    // The program of Obsidian, and its command line next to it
    let program: string;
    if (options.obsidianApp !== null) {
      program = programOfApp(resolve(options.obsidianApp));
      if (!existsSync(program)) {
        throw new RunError(`There is no Obsidian at "${options.obsidianApp}".`, EXIT.usage);
      }
    } else {
      const cache = options.cacheDir ?? defaultCacheDir(io.env);
      const version = await lap("resolve", async () => refuseTooOld(await resolveVersionKept(options.obsidianVersion, cache, fetcher))).catch(endWith(EXIT.usage));
      const installed = await lap("fetch", () => installObsidian(version, cache, fetcher, io.say)).catch(endWith(EXIT.obsidian));
      program = installed.program;
      io.say(`Obsidian ${version}${installed.fromCache ? " (kept from before)" : ""}`);
    }
    const cli = cliOf(program);
    if (!existsSync(cli)) {
      throw new RunError(
        `This Obsidian has no command line next to its program (${cli}). owpr talks to Obsidian through it, which its installer brings from version ${OLDEST} on: install a newer Obsidian.`,
        EXIT.usage,
      );
    }

    kept = await keepSettings(vault);
    if (!options.vaultPlugins && kept.files.has(ENABLED_PLUGINS)) {
      // Obsidian turns on what this list names. Emptied for the run, and put back after it.
      await writeFile(join(kept.folder, ENABLED_PLUGINS), "[]");
    }
    const token = options.githubToken ?? io.env.GITHUB_TOKEN ?? io.env.GH_TOKEN ?? null;
    await lap("plugins", async () => {
      for (const [spec, source] of sources) {
        const one = await placePlugin(source, pluginsDir, process.cwd(), fetcher, token === "" ? null : token).catch(endWith(EXIT.usage));
        placed.push(one);
        ids.set(spec, one.id);
        if (!one.placed) {
          io.say(`The vault has the plugin ${one.id} already: that one is used.`);
        }
      }
      // The settings a plugin is given for the run: its own, when it has some, are put back after it
      for (const [id, from] of Object.entries(options.settings)) {
        const folder = join(pluginsDir, id);
        if (!isFolder(folder)) {
          throw new RunError(`--settings names the plugin "${id}", which is not in the vault and was not named with --run.`, EXIT.usage);
        }
        const given = await readFile(resolve(from), "utf8").catch(() => "");
        try {
          JSON.parse(given);
        } catch {
          throw new RunError(`"${from}" could not be read as JSON: it was to be the settings of the plugin "${id}".`, EXIT.usage);
        }
        const file = join(folder, "data.json");
        own.push({ file, before: await contentOf(file) });
        await writeFile(file, given);
      }
    });
    const calls = options.runs.map((one) => ({ plugin: ids.get(one.plugin) ?? one.plugin, fn: one.fn }));

    profile = await workDir();
    await prepareProfile(profile, realVault, Date.now());
    const screen = chooseScreen(process.platform, io.env, options.show);
    if (screen === "made") {
      made = await lap("start", () => makeScreen()).catch(endWith(EXIT.obsidian));
    }
    const env = made === null ? io.env : { ...io.env, DISPLAY: made.display };
    // What lies where Obsidian listens for its command line before it starts: what is there after it, and was not, is the run's
    const places = socketPlaces(env);
    const before: Identity[] = await Promise.all(places.map(identityOf));
    // Given up before this point, there is no Obsidian to end: it is not started
    if (stopped) {
      throw givenUp();
    }
    running = start(program, startArgs(profile, screen, process.platform, options.verbose), env, (line) => {
      const worth = readLine(line);
      if (worth !== null) {
        io.obsidian(worth);
      }
    });
    const live = running;
    void live.ending.then(() => asking.abort());

    const socket = await lap("start", () =>
      until(
        START_LIMIT,
        100,
        async () => {
          const ended = live.ended();
          if (ended !== null) {
            throw new RunError(`Obsidian did not start. ${ended}`, EXIT.obsidian);
          }
          return newSocket(places, before);
        },
        () =>
          new RunError(
            `Obsidian did not open its command line within ${seconds(START_LIMIT)} seconds: it was looked for at ${places.join(" and ")}.${live.wrote() === "" ? "" : " Obsidian wrote: " + live.wrote()}`,
            EXIT.obsidian,
          ),
      ),
    );
    if (socket.tookOver) {
      io.say(`An Obsidian listened for its command line at ${socket.place} before this run, which took that over. An Obsidian that is open answers obsidian-cli again when it is started anew.`);
    }

    /**
     * Asks the Obsidian of the run, once it is sure that it still runs and is
     * still the one that answers: another Obsidian that starts takes the place
     * where the command line is heard over.
     */
    const talk = async (words: string[], within: number): Promise<Answer> => {
      const check = async (): Promise<void> => {
        if (stopped) {
          throw givenUp();
        }
        const ended = live.ended();
        if (ended !== null) {
          throw new RunError(`Obsidian ended before the run was over. ${ended}`, EXIT.obsidian);
        }
        if (!sameIdentity(await identityOf(socket.place), socket.identity)) {
          throw new RunError(
            `Another Obsidian took the command line (${socket.place}) over while the run went on: another run, or an Obsidian that was started. Runs on one computer go one after the other.`,
            EXIT.obsidian,
          );
        }
      };
      await check();
      const answer = await ask(cli, words, env, within, asking.signal);
      await check();
      if (options.verbose) {
        io.say(`obsidian ${words[0] ?? ""}${words[0] === "eval" ? "" : " " + words.slice(1).join(" ")}: ${answer.late ? "(no answer in time)" : answer.out.trim().slice(0, 300)}`);
      }
      return answer;
    };

    /** What the command line writes for a short question. One that gets no answer is asked again: an answer is lost now and then. */
    const told = (words: string[]): Promise<string> =>
      until(
        SHORT * 3,
        250,
        async () => {
          const answer = await talk(words, SHORT);
          return answer.late ? null : answer.out;
        },
        () => new RunError(`Obsidian did not answer "${words[0] ?? ""}" within ${seconds(SHORT * 3)} seconds.`, EXIT.obsidian),
      );

    // Obsidian answers once it has opened the vault and is ready
    const obsidian = await lap("open", () =>
      until(
        START_LIMIT,
        250,
        async () => {
          const answer = await talk(["version"], SHORT);
          return errorIn(answer.out) === null ? versionIn(answer.out) : null;
        },
        () => new RunError(`Obsidian started, but did not answer within ${seconds(START_LIMIT)} seconds.`, EXIT.obsidian),
      ),
    );
    const opened = (await told(["vault", "info=path"])).trim();
    if (opened !== realVault && opened !== vault) {
      throw new RunError(`The Obsidian that answered has another vault open ("${opened}"), not the vault of the run.`, EXIT.obsidian);
    }

    // Trusted, as by the button in Obsidian. Obsidian loads its page anew then: a mark put on the window is gone when it has.
    await lap("trust", async () => {
      if ((await told(["plugins:restrict"])).trim() === "off") {
        return;
      }
      const mark = randomBytes(8).toString("hex");
      await told(["eval", `code=window.owprTrustMark=${JSON.stringify(mark)}`]);
      const said = (await talk(["plugins:restrict", "off"], SHORT)).out;
      const refused = errorIn(said);
      if (refused !== null) {
        throw new RunError(`The vault could not be trusted: ${refused}`, EXIT.obsidian);
      }
      await until(
        START_LIMIT,
        100,
        async () => {
          const out = (await talk(["eval", "code=String(window.owprTrustMark)"], SHORT)).out;
          return out.includes("=>") && !out.includes(mark) ? true : null;
        },
        () => new RunError(`Obsidian did not load the vault anew within ${seconds(START_LIMIT)} seconds after it was trusted.`, EXIT.obsidian),
      );
    });

    // Turned on as in its settings: also kept on in the list of the vault, which is put back after the run
    const plugins = [...new Set(calls.map((one) => one.plugin))];
    await lap("plugins", async () => {
      for (const id of plugins) {
        let why = "";
        const on = await until(
          SHORT * 3,
          250,
          async () => {
            const answer = await talk(["plugin:enable", `id=${id}`], SHORT);
            if (answer.late) {
              return null;
            }
            const error = errorIn(answer.out);
            if (error === null || /already enabled/i.test(error)) {
              return true;
            }
            why = error;
            // While its page is loaded anew, Obsidian knows none of its commands
            return /^Command .* not found/i.test(error) ? null : false;
          },
          () => new RunError(`The plugin ${id} could not be turned on. ${why}`.trim(), EXIT.obsidian),
        );
        if (!on) {
          throw new RunError(`The plugin ${id} could not be turned on: ${why}`, EXIT.failed);
        }
      }
      for (const { plugin, fn } of calls) {
        await until(
          FUNCTION_LIMIT,
          250,
          async () => {
            const reply = readReply((await talk(["eval", `code=${hasCode(fn)}`], SHORT)).out);
            return reply?.ok === true && reply.result === true ? true : null;
          },
          () =>
            new RunError(
              `The plugin ${plugin} is on, but there is no function window.${fn} after ${seconds(FUNCTION_LIMIT)} seconds. Is the name right? A plugin puts its function on the window when it is loaded.`,
              EXIT.failed,
            ),
        );
      }
    });

    const results: CallResult[] = [];
    const limit = options.timeout * 1000;
    for (const { plugin, fn } of calls) {
      const from = clock();
      const answer = await lap("calls", () => talk(["eval", `code=${callCode(fn, args)}`], limit));
      if (answer.late) {
        throw new RunError(`window.${fn} took longer than ${String(options.timeout)} seconds.`, EXIT.timeout);
      }
      const reply = readReply(answer.out) ?? { ok: false, error: errorIn(answer.out) ?? `Obsidian gave nothing back that was understood: ${answer.out.trim().slice(-500) || "nothing"}` };
      results.push({ plugin, fn, ok: reply.ok, result: reply.ok ? reply.result : null, error: reply.ok ? null : reply.error, millis: clock() - from });
      if (!reply.ok) {
        break;
      }
    }
    return { ok: results.every((one) => one.ok), obsidian, vault: basename(vault), plugins, calls: results, timings };
  } catch (error) {
    if (stopped) {
      throw givenUp();
    }
    throw error;
  } finally {
    const from = clock();
    asking.abort();
    await running?.stop();
    made?.stop();
    // One thing that cannot be put back does not keep the rest from it, and is not passed over in silence
    const notPutBack = (error: unknown): void => io.say(`The vault could not be put back as it was: ${wordsOf(error)}`);
    // The settings of a plugin of the vault are its owner's: put back also when the rest is left
    for (const { file, before } of own) {
      await putBack(file, before).catch(notPutBack);
    }
    if (!options.keep) {
      await removePlaced(placed, notPutBack);
      if (kept !== null) {
        await restoreSettings(kept, notPutBack).catch(notPutBack);
      }
    } else if (kept !== null && !options.vaultPlugins) {
      // Also when the rest is left: the list of the vault's own plugins was emptied only for the run
      const list = kept.files.get(ENABLED_PLUGINS);
      if (list !== undefined) {
        await writeFile(join(kept.folder, ENABLED_PLUGINS), list).catch(notPutBack);
      }
    }
    if (profile !== null) {
      await rm(profile, { recursive: true, force: true }).catch(() => undefined);
    }
    timings.end = clock() - from;
  }
}
