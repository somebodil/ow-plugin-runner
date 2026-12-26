import { spawn } from "node:child_process";

/** How Obsidian gets a screen to draw on */
type Screen =
  /** The screen of the computer: the window is seen */
  | "shown"
  /** A screen that is not there, made for the run (Xvfb) */
  | "made"
  /** No screen at all: the browser inside Obsidian draws into nothing */
  | "none";

/**
 * Which screen a run uses. Outside Linux there is only the screen of the
 * computer. On Linux there is none, unless the window is to be shown:
 * nothing of Obsidian is looked at in a run, so it needs nothing to draw
 * on, and nothing has to be installed for it.
 *
 * A screen made for the run is there for a plugin that goes by the size of
 * the window, which is small without a screen. It is chosen by hand, with
 * `OWPR_SCREEN=made`, and needs `Xvfb`.
 */
export function chooseScreen(platform: string, env: NodeJS.ProcessEnv, show: boolean): Screen {
  if (platform !== "linux") {
    return "shown";
  }
  const forced = env.OWPR_SCREEN;
  if (forced === "shown" || forced === "made" || forced === "none") {
    return forced;
  }
  const hasScreen = (env.DISPLAY ?? "") !== "" || (env.WAYLAND_DISPLAY ?? "") !== "";
  return show && hasScreen ? "shown" : "none";
}

/**
 * The words Obsidian is started with: options of the browser Obsidian is
 * built on, so that it works at full speed without being looked at.
 *
 * - A profile of its own, which is thrown away after the run.
 * - A window that is not looked at is slowed down by the browser: its timers
 *   run once a second. A run would take many times as long, so that is
 *   turned off.
 * - On a server Obsidian often runs as the administrator or in a container,
 *   where the browser's own sandbox cannot be set up. It is turned off on
 *   Linux: what runs is the user's own vault and plugins.
 *
 * Each of them is a switch the browser documents for everyone who starts it.
 */
export function startArgs(profile: string, screen: Screen, platform: string = process.platform, verbose = false): string[] {
  const args = [`--user-data-dir=${profile}`, "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--no-first-run"];
  if (verbose) {
    // What the page writes to its console, on the output of the program: for the one who looks for why a plugin did not work.
    // The browser writes it among its own log, of which the rest is left out: see `readLine`.
    args.push("--enable-logging", "--v=1");
  }
  if (platform === "linux") {
    args.push("--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage");
    if (screen === "none") {
      args.push("--ozone-platform=headless");
    }
  }
  return args;
}

/** A line of the browser's own log: `[pid:time:LEVEL:file(line)] words` */
const LOGGED = /^\[\d+:\d+\/[\d.]+:(\w+):([^\]]*)\] ?(.*)$/;
/** What the page wrote to its console, in the browser's log: `"words", source: where (line)` */
const CONSOLE = /^"([\s\S]*)", source: .*$/;

/**
 * What of a line Obsidian wrote is worth passing on: what it writes itself,
 * and what its page writes to its console, without where it was written.
 * The rest of the browser's log is left out: null.
 */
export function readLine(line: string): string | null {
  const logged = LOGGED.exec(line);
  if (logged === null) {
    return line;
  }
  const [, level, where, words] = logged;
  if (!(where ?? "").startsWith("CONSOLE")) {
    return null;
  }
  const said = CONSOLE.exec(words ?? "")?.[1] ?? words ?? "";
  return level === "INFO" ? said : `${level ?? ""}: ${said}`;
}

/** How long the screen made for a run may take to start */
const SCREEN_LIMIT = 10_000;

/**
 * Makes a screen that is not there, and says its name as soon as it is
 * ready. Started here and not through `xvfb-run`, which waits three seconds
 * every time whether the screen is ready or not.
 */
export function makeScreen(): Promise<{ display: string; stop(): void }> {
  return new Promise((resolve, reject) => {
    // The screen writes its number to the fourth channel when it listens: any number that is free
    const child = spawn("Xvfb", ["-displayfd", "3", "-screen", "0", "1440x900x24", "-nolisten", "tcp"], { stdio: ["ignore", "ignore", "ignore", "pipe"] });
    let said = "";
    const late = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("The screen for the run (Xvfb) did not start."));
    }, SCREEN_LIMIT);
    child.on("error", (error) => {
      clearTimeout(late);
      reject(new Error(`The screen for the run (Xvfb) could not be started: ${error.message}`));
    });
    child.on("exit", (code) => {
      clearTimeout(late);
      reject(new Error(`The screen for the run (Xvfb) ended with ${String(code)}.`));
    });
    (child.stdio[3] as NodeJS.ReadableStream).on("data", (chunk: Buffer) => {
      said += chunk.toString();
      if (said.includes("\n")) {
        clearTimeout(late);
        resolve({ display: `:${said.trim()}`, stop: () => void child.kill("SIGTERM") });
      }
    });
  });
}

export interface Running {
  /** Why it has ended, or null while it runs */
  ended(): string | null;
  /** Resolves with why it has ended, when it has */
  ending: Promise<string>;
  /** What it has written last, for the one who asks why something did not work */
  wrote(): string;
  /** Asks it to end, and ends it when it does not: resolves when it has ended */
  stop(): Promise<void>;
}

/** How long Obsidian is given to end when it is asked to, before it is ended without asking */
const GRACE = 5000;

/**
 * Starts Obsidian.
 *
 * @param line told every line it writes
 */
export function start(command: string, args: string[], env: NodeJS.ProcessEnv, line: (text: string) => void): Running {
  // A group of its own, so that the helpers of the browser end with it
  const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], detached: true, env });
  let said = "";
  let ended: string | null = null;
  let told: (why: string) => void = () => undefined;
  const ending = new Promise<string>((resolve) => {
    told = resolve;
  });
  /**
   * Reads one output in lines. Each output keeps its own part of a line, so
   * that half a line of one does not run into the other, and its last line
   * is passed on also without an end of line after it.
   */
  const read = (output: NodeJS.ReadableStream): void => {
    let partial = "";
    // As text, so that a letter that comes in two pieces is read whole
    output.setEncoding("utf8");
    output.on("data", (text: string) => {
      said = (said + text).slice(-8000);
      const lines = (partial + text).split("\n");
      partial = lines.pop() ?? "";
      lines.filter((one) => one.trim() !== "").forEach(line);
    });
    output.on("end", () => {
      if (partial.trim() !== "") {
        line(partial);
      }
      partial = "";
    });
  };
  read(child.stdout);
  read(child.stderr);
  const signal = (name: NodeJS.Signals): void => {
    if (child.pid !== undefined) {
      try {
        process.kill(-child.pid, name);
      } catch {
        // Gone already
      }
    }
  };
  child.on("error", (error) => {
    ended = `It could not be started: ${error.message}`;
    told(ended);
  });
  child.on("exit", (code, by) => {
    // A helper that outlives it would make the folder of the run again after it was removed
    signal("SIGKILL");
    ended = `It ended with ${by ?? String(code)}.${said.trim() === "" ? "" : " It wrote: " + said.trim().slice(-1500)}`;
    told(ended);
  });
  return {
    ended: () => ended,
    ending,
    wrote: () => said.trim().slice(-1500),
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null || ended !== null) {
          resolve();
          return;
        }
        // Asked the way every program is asked to end, which Obsidian does in a moment; then without asking
        const timer = setTimeout(() => signal("SIGKILL"), GRACE);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
        signal("SIGTERM");
      }),
  };
}
