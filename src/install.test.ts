import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { defaultCacheDir, installObsidian, programIn, programOfApp, resolveVersionKept } from "./install.ts";
import type { Fetch } from "./releases.ts";

describe("where things are", () => {
  it("keeps Obsidian in one folder of the home folder, or where it is told", () => {
    assert.equal(defaultCacheDir({ HOME: "/home/me" }), join("/home/me", ".owpr"));
    // With no HOME: the home folder the system names
    assert.equal(defaultCacheDir({}), join(homedir(), ".owpr"));
    assert.equal(defaultCacheDir({ HOME: "" }), join(homedir(), ".owpr"));
    assert.equal(defaultCacheDir({ OWPR_CACHE: "/mine", HOME: "/home/me" }), "/mine");
    assert.equal(defaultCacheDir({ OWPR_CACHE: "", HOME: "/home/me" }), join("/home/me", ".owpr"));
  });

  it("finds the program in what was unpacked, and in an app that is installed", () => {
    assert.equal(programIn("/c/o", "linux"), "/c/o/obsidian");
    assert.equal(programIn("/c/o", "darwin"), "/c/o/Obsidian.app/Contents/MacOS/Obsidian");
    assert.equal(programOfApp("/Applications/Obsidian.app/", "darwin"), "/Applications/Obsidian.app/Contents/MacOS/Obsidian");
    assert.equal(programOfApp("/opt/obsidian/obsidian", "linux"), "/opt/obsidian/obsidian");
  });
});

describe("installObsidian", () => {
  /** A cache, and a fetcher that answers with an archive of one folder that holds these files, as Obsidian is published for Linux */
  const prepare = async (files: string[], length?: number): Promise<{ work: string; cache: string; asked: string[]; fetcher: typeof fetch }> => {
    const work = await mkdtemp(join(tmpdir(), "owpr-test-"));
    const folder = join(work, "obsidian-1.15.1");
    await mkdir(folder);
    for (const file of files) {
      await writeFile(join(folder, file), file);
    }
    execFileSync("tar", ["-czf", join(work, "a.tar.gz"), "-C", work, "obsidian-1.15.1"]);
    const archive = await readFile(join(work, "a.tar.gz"));
    const asked: string[] = [];
    const fetcher = ((url: string, init?: RequestInit) => {
      asked.push(`${init?.method ?? "GET"} ${url}`);
      return Promise.resolve(new Response(init?.method === "HEAD" ? null : archive, { headers: { "content-length": String(length ?? archive.length) } }));
    }) as unknown as typeof fetch;
    return { work, cache: join(work, "cache"), asked, fetcher };
  };
  const install = (cache: string, fetcher: typeof fetch): ReturnType<typeof installObsidian> => installObsidian("1.15.1", cache, fetcher, () => undefined, "linux", "x64");

  it("fetches a version, puts its program where it is looked for, and takes it from there the next time", async () => {
    const { work, cache, asked, fetcher } = await prepare(["obsidian", "obsidian-cli"]);
    try {
      const program = join(cache, "obsidian-1.15.1-linux-x64", "obsidian");
      assert.deepEqual(await install(cache, fetcher), { version: "1.15.1", program, fromCache: false });
      assert.equal(await readFile(program, "utf8"), "obsidian");
      assert.deepEqual(await readdir(cache), ["obsidian-1.15.1-linux-x64"], "what it was fetched with is gone");
      const url = "https://github.com/obsidianmd/obsidian-releases/releases/download/v1.15.1/obsidian-1.15.1.tar.gz";
      assert.deepEqual(asked, [`HEAD ${url}`, `GET ${url}`]);
      assert.deepEqual(await install(cache, fetcher), { version: "1.15.1", program, fromCache: true });
      assert.equal(asked.length, 2, "nothing is asked for again");
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  it("keeps nothing of what was not fetched whole, or does not hold the program", async () => {
    for (const [files, length, why] of [
      [["obsidian"], 5_000_000, /was not fetched whole: \d+ of 5000000 bytes/],
      [["something-else"], undefined, /the program of Obsidian is not in it/],
    ] as const) {
      const { work, cache, fetcher } = await prepare([...files], length);
      try {
        await assert.rejects(install(cache, fetcher), why);
        assert.deepEqual(await readdir(cache), []);
      } finally {
        await rm(work, { recursive: true, force: true });
      }
    }
  });
});

describe("resolveVersionKept", () => {
  const latestIs = (version: string, asked: { times: number }): Fetch => () => {
    asked.times++;
    return Promise.resolve({ ok: false, status: 302, headers: { get: () => `https://github.com/obsidianmd/obsidian-releases/releases/tag/v${version}` } });
  };

  it("asks which version is the newest once, and takes that for ten minutes", async () => {
    const cache = await mkdtemp(join(tmpdir(), "owpr-test-"));
    try {
      const asked = { times: 0 };
      assert.equal(await resolveVersionKept("latest", cache, latestIs("1.15.1", asked), 1_000_000), "1.15.1");
      assert.equal(await resolveVersionKept("latest", cache, latestIs("1.16.0", asked), 1_000_000 + 9 * 60 * 1000), "1.15.1");
      assert.equal(asked.times, 1);
      assert.equal(await resolveVersionKept("latest", cache, latestIs("1.16.0", asked), 1_000_000 + 11 * 60 * 1000), "1.16.0");
      assert.equal(asked.times, 2);
    } finally {
      await rm(cache, { recursive: true, force: true });
    }
  });

  it("takes a version that is named as it is, whatever was found before", async () => {
    const cache = await mkdtemp(join(tmpdir(), "owpr-test-"));
    try {
      const asked = { times: 0 };
      await resolveVersionKept("latest", cache, latestIs("1.15.1", asked), 5);
      assert.equal(await resolveVersionKept("1.14.5", cache, latestIs("1.15.1", asked), 6), "1.14.5");
      assert.equal(asked.times, 1);
    } finally {
      await rm(cache, { recursive: true, force: true });
    }
  });
});
