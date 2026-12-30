/** What the command line asks for. Nothing here touches a file or the network, so it is tested with plain Node.js. */

/** One thing a run does: a plugin, and the function it puts on the window of Obsidian, which is called */
export interface Call {
  /** The plugin: `owner/repo`, the id of a community plugin, either with `@tag`, or a folder */
  plugin: string;
  /** The name of the function on the window, as `vaultToSite.buildSaved` */
  fn: string;
}

export interface Options {
  /** The folder of the vault */
  vault: string;
  /** A version of Obsidian as `1.15.1`, or `latest` */
  obsidianVersion: string;
  /** An Obsidian that is installed already: the app on macOS, the program elsewhere. Nothing is downloaded then. */
  obsidianApp: string | null;
  /** What is run, one after the other */
  runs: Call[];
  /**
   * True when the one who runs trusts the plugins of the run and of the
   * vault: Obsidian runs no plugin in a vault until it is told so, and a run
   * tells it
   */
  trust: boolean;
  /** Settings for plugins for the time of the run: the id of a plugin, and the file that is its `data.json` then */
  settings: Record<string, string>;
  /** What each function is given as its one argument. Nothing is given when it is empty. */
  args: Record<string, unknown>;
  /** Seconds a function may take */
  timeout: number;
  /** False to leave the plugins the vault has turned on off */
  vaultPlugins: boolean;
  /** True to leave in the vault what the run put there */
  keep: boolean;
  cacheDir: string | null;
  /** A token for GitHub, for a plugin in a repository that is not public */
  githubToken: string | null;
  json: boolean;
  verbose: boolean;
  /** True to let the window be seen where it can be hidden */
  show: boolean;
}

/** The words of what was thrown, with those of its cause: a fetch that fails says only there what went wrong */
export function wordsOf(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const cause = error.cause instanceof Error ? error.cause.message || ((error.cause as NodeJS.ErrnoException).code ?? "") : "";
  return cause === "" ? error.message : `${error.message}: ${cause}`;
}

type Parsed =
  | { kind: "run"; options: Options }
  | { kind: "resolve-version"; version: string }
  | { kind: "install"; options: Options }
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "error"; message: string };

export const DEFAULTS: Options = {
  vault: ".",
  obsidianVersion: "latest",
  obsidianApp: null,
  runs: [],
  trust: false,
  settings: {},
  args: {},
  timeout: 600,
  vaultPlugins: true,
  keep: false,
  cacheDir: null,
  githubToken: null,
  json: false,
  verbose: false,
  show: false,
};

export const HELP = `owpr: runs a function of an Obsidian plugin, from a script or on a server.
Not made by Obsidian, nor endorsed or supported by it.

Usage
  owpr --trust --run <plugin> <function> [options]
                                 put the plugin into the vault, turn it on,
                                 call its function and wait for its answer
  owpr install [options]         only fetch Obsidian
  owpr resolve-version [version] print the version that would be used

  owpr --vault notes --trust --run somebodil/vault-to-site vaultToSite.buildSaved

Obsidian talks to owpr only through its own command line (obsidian-cli),
which needs Obsidian 1.12.7 or newer.

A plugin is run by owpr when it puts a function on the window of Obsidian,
as window.vaultToSite.buildSaved, that does the work and resolves when it is
done. --run names the plugin and that function together.

Options
  --run <plugin> <function>    what to run; may be given again, and runs in that order
                               plugin: owner/repo, the id of a community plugin (either
                               with @tag for one release), or a folder with main.js and
                               manifest.json; a plugin the vault has already is used as it is
                               function: its name on the window, as vaultToSite.buildSaved
  --trust                      needed: Obsidian runs no plugin in a vault until it is told
                               that the vault is trusted, and owpr tells it so (as
                               "Trust author and enable plugins" does in Obsidian)
  --vault <folder>             the vault (default: the folder you are in)
  --obsidian-version <v>       a version as 1.15.1, or latest (default: latest)
  --obsidian-app <path>        use an Obsidian that is installed, and fetch nothing
  --settings <id=file.json>    the settings of a plugin for the run: its data.json; may be given again
  --arg <key=value>            what each function is given; may be given again
  --args-file <file.json>      the same, from a file
  --timeout <seconds>          how long a function may take (default: 600)
  --no-vault-plugins           leave the plugins the vault has turned on off
  --keep                       leave in the vault what the run put there
  --cache-dir <folder>         where Obsidian is kept between runs (default: .owpr in
                               your home folder, or what OWPR_CACHE names)
  --github-token <token>       for a plugin in a repository that is not public (or set GITHUB_TOKEN)
  --json                       print the result as JSON
  --verbose                    print what Obsidian writes, and each step
  --show                       on Linux, show the window where there is a screen
  --help, --version
`;

/** The most seconds a function may be given. A timer of Node.js that is set for longer goes off at once. */
const LONGEST_TIMEOUT = 2_147_483;

/** A name of a function on the window: names joined by dots, `window.` before them or not */
const FUNCTION = /^(?:window\.)?([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)$/;

/** The name of a function on the window without `window.` before it, or null when it is not such a name */
function functionName(text: string): string | null {
  return FUNCTION.exec(text.trim())?.[1] ?? null;
}

/** A value given as `key=value`: read as JSON when it is JSON, else kept as text */
function valueOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const RUN_FORM = "--run takes two values, the plugin and its function: --run somebodil/vault-to-site vaultToSite.buildSaved";

/**
 * Reads the command line.
 *
 * @param readJson reads a file of JSON for `--args-file`; an error it throws is reported with the name of the file
 */
export function parseArgs(argv: readonly string[], readJson: (path: string) => unknown = () => ({})): Parsed {
  const options: Options = { ...DEFAULTS, runs: [], args: {}, settings: {} };
  const rest = [...argv];
  let kind: "run" | "install" = "run";
  if (rest[0] === "resolve-version") {
    return { kind: "resolve-version", version: rest[1] ?? "latest" };
  }
  if (rest[0] === "install") {
    kind = rest[0];
    rest.shift();
  }
  while (rest.length > 0) {
    const flag = rest.shift() ?? "";
    // `--flag=value` and `--flag value` are the same
    const equals = flag.startsWith("--") ? flag.indexOf("=") : -1;
    const name = equals === -1 ? flag : flag.slice(0, equals);
    const value = (): string | null => (equals === -1 ? (rest.shift() ?? null) : flag.slice(equals + 1));
    const need = (): string => {
      const given = value();
      if (given === null) {
        throw new Error(`${name} needs a value.`);
      }
      return given;
    };
    /** A switch is on when it is given: a value after it would be read as off, as in --trust=false, and is not taken */
    const on = (): true => {
      if (equals !== -1) {
        throw new Error(`${name} takes no value: write ${name} to turn it on, or leave it out.`);
      }
      return true;
    };
    try {
      switch (name) {
        case "--help":
        case "-h":
          return { kind: "help" };
        case "--version":
        case "-v":
          return { kind: "version" };
        case "--vault":
          options.vault = need();
          break;
        case "--obsidian-version":
          options.obsidianVersion = need();
          break;
        case "--obsidian-app":
          options.obsidianApp = need();
          break;
        case "--run": {
          // Two values that belong together, so that no function is called on a plugin that was not meant
          if (equals !== -1) {
            throw new Error(RUN_FORM);
          }
          const plugin = rest.shift();
          const fn = rest.shift();
          if (plugin === undefined || fn === undefined || plugin.startsWith("--") || fn.startsWith("--")) {
            throw new Error(RUN_FORM);
          }
          const named = functionName(fn);
          if (named === null) {
            throw new Error(`"${fn}" is not the name of a function on the window of Obsidian, as vaultToSite.buildSaved. ${RUN_FORM}`);
          }
          options.runs.push({ plugin, fn: named });
          break;
        }
        case "--plugin":
        case "--command":
        case "--eval":
        case "--wait":
          throw new Error(`${name} was taken away in owpr 0.5.0: a plugin is run by a function it puts on the window, named with --run <plugin> <function>. See --help.`);
        case "--trust":
          options.trust = on();
          break;
        case "--settings": {
          const pair = need();
          const at = pair.indexOf("=");
          if (at < 1 || at === pair.length - 1) {
            throw new Error(`--settings is written as plugin-id=file.json, not "${pair}".`);
          }
          options.settings[pair.slice(0, at)] = pair.slice(at + 1);
          break;
        }
        case "--arg": {
          const pair = need();
          const at = pair.indexOf("=");
          if (at < 1) {
            throw new Error(`--arg is written as key=value, not "${pair}".`);
          }
          options.args[pair.slice(0, at)] = valueOf(pair.slice(at + 1));
          break;
        }
        case "--args-file": {
          const file = need();
          let read: unknown;
          try {
            read = readJson(file);
          } catch (error) {
            throw new Error(`"${file}" could not be read as JSON: ${wordsOf(error)}`);
          }
          if (typeof read !== "object" || read === null || Array.isArray(read)) {
            throw new Error(`"${file}" has to hold an object, as {"key": "value"}.`);
          }
          Object.assign(options.args, read);
          break;
        }
        case "--timeout": {
          const seconds = Number(need());
          if (!Number.isFinite(seconds) || seconds <= 0) {
            throw new Error("--timeout is a number of seconds above zero.");
          }
          if (seconds > LONGEST_TIMEOUT) {
            throw new Error(`--timeout can be ${String(LONGEST_TIMEOUT)} seconds (about 24 days) at most.`);
          }
          options.timeout = seconds;
          break;
        }
        case "--no-vault-plugins":
          options.vaultPlugins = !on();
          break;
        case "--keep":
          options.keep = on();
          break;
        case "--cache-dir":
          options.cacheDir = need();
          break;
        case "--github-token":
          options.githubToken = need();
          break;
        case "--json":
          options.json = on();
          break;
        case "--verbose":
          options.verbose = on();
          break;
        case "--show":
          options.show = on();
          break;
        default:
          throw new Error(`"${flag}" is not an option. See --help.`);
      }
    } catch (error) {
      return { kind: "error", message: wordsOf(error) };
    }
  }
  return { kind, options };
}
