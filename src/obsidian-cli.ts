/**
 * The command line of Obsidian (`obsidian-cli`, from Obsidian 1.12.7 on): the
 * one way in which the runner asks anything of a running Obsidian. Obsidian
 * made it for scripts and automation, and says what each of its commands does
 * in its help. Nothing else of Obsidian is used: nothing inside its page,
 * nothing of its developer tools.
 */
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** The name of the file a running Obsidian listens on for its command line */
const SOCKET = ".obsidian-cli.sock";

/**
 * Where a running Obsidian may listen for its command line, most likely
 * first. On macOS that is the home folder. On Linux it is the folder the
 * system keeps for the files of a user while they are logged in
 * (`XDG_RUNTIME_DIR`), and the home folder where there is none: both were
 * seen, and neither is promised.
 */
export function socketPlaces(env: NodeJS.ProcessEnv, platform: string = process.platform): string[] {
  const home = env.HOME !== undefined && env.HOME !== "" ? env.HOME : homedir();
  const places = [];
  if (platform === "linux" && env.XDG_RUNTIME_DIR !== undefined && env.XDG_RUNTIME_DIR !== "") {
    places.push(join(env.XDG_RUNTIME_DIR, SOCKET));
  }
  places.push(join(home, SOCKET));
  return [...new Set(places)];
}

/** Which file is at a place: its number on the disk and when it was made. Null when there is none. */
export type Identity = { ino: number; ctime: number } | null;

export const identityOf = (path: string): Promise<Identity> =>
  stat(path).then(
    (found) => (found.isSocket() ? { ino: found.ino, ctime: found.ctimeMs } : null),
    () => null,
  );

export const sameIdentity = (a: Identity, b: Identity): boolean => a === b || (a !== null && b !== null && a.ino === b.ino && a.ctime === b.ctime);

/**
 * The place where the Obsidian of this run listens: the first place where a
 * socket is that was not there before it started. An Obsidian that starts
 * takes the place over from one that listened there before, so what is there
 * then is new as well.
 *
 * @param before what was at each place before Obsidian was started
 * @returns null as long as there is none; `tookOver` is true when an Obsidian listened there before
 */
export async function newSocket(places: readonly string[], before: readonly Identity[]): Promise<{ place: string; identity: Identity; tookOver: boolean } | null> {
  for (const [at, place] of places.entries()) {
    const was = before[at] ?? null;
    const now = await identityOf(place);
    if (now !== null && !sameIdentity(now, was)) {
      return { place, identity: now, tookOver: was !== null };
    }
  }
  return null;
}

export interface Answer {
  /** What it wrote, both kinds of output together */
  out: string;
  /** True when it took longer than it was given, and was ended */
  late: boolean;
}

/**
 * Runs the command line of Obsidian once. It ends with 0 also when the
 * command did not work, and writes why: what it wrote is what tells.
 *
 * @param within milliseconds it is given, after which it is ended
 * @param signal ends it before then, as when the run is given up
 */
export function ask(program: string, args: readonly string[], env: NodeJS.ProcessEnv, within: number, signal?: AbortSignal): Promise<Answer> {
  return new Promise((resolve) => {
    const child = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"], env });
    let out = "";
    let late = false;
    // Read as text by each output, so that a letter that comes in two pieces is read whole
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    const take = (chunk: string): void => {
      out += chunk;
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    let ended = false;
    const end = (): void => {
      ended = true;
      child.kill("SIGKILL");
    };
    const timer = setTimeout(() => {
      late = true;
      end();
    }, within);
    signal?.addEventListener("abort", end, { once: true });
    if (signal?.aborted === true) {
      end();
    }
    const done = (answer: Answer): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", end);
      resolve(answer);
    };
    child.on("error", (error) => done({ out: `${out}${error.message}`, late }));
    // What it wrote is whole when its output is closed. Ended here, it is not waited for: a program it started may hold its output open.
    child.on("exit", () => {
      if (ended) {
        done({ out, late });
      }
    });
    child.on("close", () => done({ out, late }));
  });
}

/** Why a command of the command line did not work, as it writes it (`Error: ...`), or null when it says nothing of the kind */
export function errorIn(out: string): string | null {
  const line = out.split("\n").find((one) => one.trim().startsWith("Error:"));
  return line === undefined ? null : line.trim().slice("Error:".length).trim();
}

/** Before the one line of JSON that a call into Obsidian gives back, so that it is found in whatever the command line writes around it */
export const MARK = "OWPR_RESULT ";

/** A function by its name on the window of Obsidian, as `vaultToSite.buildSaved`: the name with `?.` between its parts, so that a missing part gives nothing */
const reach = (name: string): string => `window.${name.split(".").join("?.")}`;

/**
 * The code that asks whether a plugin has put up its function yet. Given to
 * `obsidian eval`, it gives back a marked line that says `true` or `false`.
 */
export function hasCode(name: string): string {
  return `${JSON.stringify(MARK)}+JSON.stringify({ok:true,result:typeof ${reach(name)}==="function"})`;
}

/**
 * The code that calls the function of a plugin and waits for what it gives
 * back. Given to `obsidian eval`, it always gives back one marked line of
 * JSON: `{"ok":true,"result":...}` when the promise is kept, and
 * `{"ok":false,"error":"..."}` when the function throws or its promise is
 * broken. A result that cannot be written as JSON is given as text.
 *
 * @param args given to the function as its one argument, or nothing when null
 */
export function callCode(name: string, args: Record<string, unknown> | null): string {
  const mark = JSON.stringify(MARK);
  return [
    `Promise.resolve().then(()=>window.${name}(${args === null ? "" : JSON.stringify(args)}))`,
    `.then(r=>{try{return ${mark}+JSON.stringify({ok:true,result:r===undefined?null:r})}catch(e){return ${mark}+JSON.stringify({ok:true,result:String(r)})}},`,
    `e=>${mark}+JSON.stringify({ok:false,error:String(e&&e.message||e)}))`,
  ].join("");
}

type Reply = { ok: true; result: unknown } | { ok: false; error: string };

/** What a marked line in the output of the command line says, or null when there is none */
export function readReply(out: string): Reply | null {
  // The first one: what a function gives back may hold the same words
  const at = out.indexOf(MARK);
  if (at === -1) {
    return null;
  }
  const line = out.slice(at + MARK.length).split("\n")[0] ?? "";
  try {
    const read = JSON.parse(line) as { ok?: unknown; result?: unknown; error?: unknown };
    if (read.ok === true) {
      return { ok: true, result: read.result ?? null };
    }
    if (read.ok === false) {
      return { ok: false, error: typeof read.error === "string" ? read.error : String(read.error) };
    }
  } catch {
    // Not a line this code wrote
  }
  return null;
}

/** A version of Obsidian in what `obsidian version` writes, as `1.15.1 (installer 1.15.1)` */
export function versionIn(out: string): string | null {
  return /\b(\d+\.\d+\.\d+)\b/.exec(out)?.[1] ?? null;
}
