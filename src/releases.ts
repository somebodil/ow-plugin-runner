/**
 * The versions of Obsidian and the files they come as. Obsidian publishes
 * every version on GitHub, with a file for each kind of computer. Nothing of
 * Obsidian is part of this package: what is run is fetched from there.
 */

const RELEASES = "https://github.com/obsidianmd/obsidian-releases/releases";

export type Fetch = (url: string, init?: { method?: string; redirect?: "manual" | "follow"; headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
}>;

/**
 * The oldest version a run works with: the first whose installer brings the
 * command line of Obsidian (`obsidian-cli`), through which the run talks to it.
 */
export const OLDEST = "1.12.7";

/** Below zero when a is older than b, zero when they are the same, above zero when a is newer */
export function compareVersions(a: string, b: string): number {
  const parts = (version: string): number[] => version.split(".").map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let at = 0; at < Math.max(x.length, y.length); at++) {
    const difference = (x[at] ?? 0) - (y[at] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

/** Gives back the version, or throws when it is too old for a run */
export function refuseTooOld(version: string): string {
  if (compareVersions(version, OLDEST) < 0) {
    throw new Error(`owpr runs Obsidian ${OLDEST} or newer, which brings the command line owpr talks to it through. ${version} is older.`);
  }
  return version;
}

/** `1.15.1` from `1.15.1` or `v1.15.1`. Null for what is not a version. */
export function normalVersion(text: string): string | null {
  const found = /^v?(\d+\.\d+\.\d+)$/.exec(text.trim());
  return found?.[1] ?? null;
}

/**
 * The version to use: the one asked for, or the newest one that is published.
 * The newest is read from where GitHub sends a request for the latest
 * release, which takes one small request and no account.
 */
export async function resolveVersion(wanted: string, fetcher: Fetch): Promise<string> {
  if (wanted.trim().toLowerCase() !== "latest") {
    const version = normalVersion(wanted);
    if (version === null) {
      throw new Error(`"${wanted}" is not a version of Obsidian. Write it as 1.15.1, or latest.`);
    }
    return version;
  }
  const reply = await fetcher(`${RELEASES}/latest`, { method: "HEAD", redirect: "manual" });
  const version = normalVersion((reply.headers.get("location") ?? "").split("/").pop() ?? "");
  if (version === null) {
    throw new Error(`The newest version of Obsidian could not be found (GitHub answered ${String(reply.status)}). Name a version with --obsidian-version.`);
  }
  return version;
}

/** The name of the file a version comes as for a kind of computer */
export function assetName(version: string, platform: string, arch: string): string {
  if (platform === "linux") {
    if (arch === "arm64") {
      return `obsidian-${version}-arm64.tar.gz`;
    }
    if (arch === "x64") {
      return `obsidian-${version}.tar.gz`;
    }
  }
  if (platform === "darwin") {
    return `Obsidian-${version}.dmg`;
  }
  throw new Error(`Obsidian cannot be fetched for this kind of computer yet (${platform}, ${arch}). Use --obsidian-app with an Obsidian that is installed.`);
}

/** The file of a version for a kind of computer, when GitHub has it */
export async function findAsset(version: string, platform: string, arch: string, fetcher: Fetch): Promise<{ name: string; url: string }> {
  const name = assetName(version, platform, arch);
  const url = `${RELEASES}/download/v${version}/${name}`;
  if ((await fetcher(url, { method: "HEAD", redirect: "follow" })).ok) {
    return { name, url };
  }
  throw new Error(`Obsidian ${version} is not published for this kind of computer (${platform}, ${arch}), or there is no such version. See ${RELEASES}.`);
}
