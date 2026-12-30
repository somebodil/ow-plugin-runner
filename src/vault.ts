import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** The folder in which a vault keeps its settings */
export const SETTINGS_FOLDER = ".obsidian";

/** The id Obsidian knows a vault by in its list. Any 16 signs will do; the same folder gets the same. */
export function vaultId(path: string): string {
  return createHash("sha256").update(path).digest("hex").slice(0, 16);
}

/**
 * What Obsidian keeps about itself, for a run: one vault, to be opened when
 * it starts; its command line turned on, which is how the run talks to it
 * (the switch "Command line interface" in its settings); and no look for a
 * newer version, which a run that is over in a moment has no use for.
 */
export function vaultList(path: string, now: number): string {
  return JSON.stringify({ vaults: { [vaultId(path)]: { path, ts: now, open: true } }, updateDisabled: true, cli: true });
}

/** Whether something is at the path */
export const isThere = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false,
  );

/** The names of the files that lie directly in a folder. A link to a file is one: what is written to it changes that file. */
async function filesIn(folder: string): Promise<string[]> {
  const names = await readdir(folder);
  const areFiles = await Promise.all(names.map((name) => stat(join(folder, name)).then((found) => found.isFile(), () => false)));
  return names.filter((_name, at) => areFiles[at]);
}

/** What a file holds, or null when there is none. One that is there and cannot be read is an error: it is not taken for none. */
export const contentOf = (path: string): Promise<Buffer | null> =>
  readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") {
      return null;
    }
    throw error;
  });

/** Gives a file what it held before a run, or takes it away when there was none */
export async function putBack(path: string, before: Buffer | null): Promise<void> {
  if (before === null) {
    // A link that led nowhere before is the user's, also when the run has written the file it leads to
    if ((await lstat(path).catch(() => null))?.isSymbolicLink() !== true) {
      await rm(path, { force: true });
    }
  } else if ((await contentOf(path))?.equals(before) !== true) {
    await writeFile(path, before);
  }
}

/**
 * What Obsidian keeps of a vault in its settings folder, as it was before a
 * run. Obsidian writes there when it opens a vault: which notes are open,
 * and its settings where none are. A run is not meant to change a vault, so
 * what a run has changed there is put back.
 */
export interface Kept {
  /** The settings folder of the vault */
  folder: string;
  hadFolder: boolean;
  hadPlugins: boolean;
  /** The files that lie directly in the folder, with what they held */
  files: Map<string, Buffer>;
}

export async function keepSettings(vault: string): Promise<Kept> {
  const folder = join(vault, SETTINGS_FOLDER);
  const kept: Kept = { folder, hadFolder: await isThere(folder), hadPlugins: await isThere(join(folder, "plugins")), files: new Map() };
  if (!kept.hadFolder) {
    return kept;
  }
  for (const name of await filesIn(folder)) {
    kept.files.set(name, await readFile(join(folder, name)));
  }
  return kept;
}

/**
 * Puts the settings folder back as it was kept: a file that was changed gets
 * its old content, a file that was taken away comes back, a file that is new
 * is removed, and a folder that was not there is removed when nothing is
 * left in it.
 *
 * @param failed told of each file that could not be put back, which does not keep the others from it
 */
export async function restoreSettings(kept: Kept, failed: (error: unknown) => void): Promise<void> {
  if (!(await isThere(kept.folder))) {
    if (!kept.hadFolder) {
      return;
    }
    await mkdir(kept.folder, { recursive: true });
  }
  for (const name of new Set([...(await filesIn(kept.folder)), ...kept.files.keys()])) {
    await putBack(join(kept.folder, name), kept.files.get(name) ?? null).catch(failed);
  }
  // Only what is empty goes: a folder that holds something of the user's stays
  if (!kept.hadPlugins) {
    await rmdir(join(kept.folder, "plugins")).catch(() => undefined);
  }
  if (!kept.hadFolder) {
    await rmdir(kept.folder).catch(() => undefined);
  }
}

/** Puts into the folder of a run what Obsidian keeps about itself, with the vault to open in it */
export async function prepareProfile(profile: string, vault: string, now: number): Promise<void> {
  await writeFile(join(profile, "obsidian.json"), vaultList(vault, now));
}
