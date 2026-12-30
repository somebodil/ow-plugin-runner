import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { DEFAULTS, type Options } from "./args.ts";
import { MARK } from "./obsidian-cli.ts";
import { EXIT, run, RunError, type Io } from "./run.ts";

const temp = (): Promise<string> => mkdtemp(join(tmpdir(), "owpr-test-"));
/** True of the error a run ends with, when it ends with this number */
const exitIs = (exit: number) => (error: unknown): boolean => error instanceof RunError && error.exit === exit;

describe("run, up to the start of Obsidian", () => {
  /**
   * A vault with one note, a plugin in a folder, and in place of Obsidian a
   * program that leaves a file when it is started and ends, with a command
   * line next to it
   */
  const prepare = async (pluginId: string): Promise<{ work: string; vault: string; plugin: string; options: Options; started: () => boolean }> => {
    const work = await temp();
    const vault = join(work, "vault");
    const plugin = join(work, "plugin");
    await mkdir(vault);
    await writeFile(join(vault, "Note.md"), "x");
    await mkdir(plugin);
    await writeFile(join(plugin, "manifest.json"), JSON.stringify({ id: pluginId }));
    await writeFile(join(plugin, "main.js"), "module.exports = {}");
    const program = join(work, "obsidian");
    await writeFile(program, `#!/bin/sh\n: > "${join(work, "started")}"\n`);
    await writeFile(join(work, "obsidian-cli"), "#!/bin/sh\n");
    await chmod(program, 0o755);
    await chmod(join(work, "obsidian-cli"), 0o755);
    const options: Options = { ...DEFAULTS, vault, obsidianApp: program, trust: true, runs: [{ plugin, fn: "probe.go" }] };
    return { work, vault, plugin, options, started: () => existsSync(join(work, "started")) };
  };
  /** Answers with the files of a release, and notes what was asked for */
  const answering = (files: Record<string, string>, asked: string[]): typeof fetch =>
    ((url: string) => {
      asked.push(String(url));
      const body = files[String(url).split("/").pop() ?? ""];
      return Promise.resolve(body === undefined ? new Response("no", { status: 404 }) : new Response(body, { status: 200 }));
    }) as unknown as typeof fetch;
  const io = (fetcher: typeof fetch): Io => ({ say: () => undefined, obsidian: () => undefined, fetch: fetcher, env: {} });

  it("does not start Obsidian when the run was given up before, and leaves the vault as it was", async () => {
    const { work, vault, options, started } = await prepare("probe");
    try {
      await assert.rejects(run(options, io(answering({}, [])), Promise.resolve()), exitIs(EXIT.stopped));
      assert.equal(started(), false);
      assert.deepEqual(await readdir(vault), ["Note.md"]);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  it("lets go of what it is fetching when the run is given up", async () => {
    const { work, vault, options, started } = await prepare("probe");
    try {
      let giveUp: () => void = () => undefined;
      const stop = new Promise<void>((resolve) => {
        giveUp = resolve;
      });
      // A fetch that does not end by itself: given up as soon as it is asked for
      const hanging = ((_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          const letGo = (): void => reject(new Error("let go"));
          init?.signal?.addEventListener("abort", letGo);
          if (init?.signal?.aborted === true) {
            letGo();
          }
          giveUp();
        })) as unknown as typeof fetch;
      await assert.rejects(run({ ...options, runs: [{ plugin: "owner/repo", fn: "probe.go" }] }, io(hanging), stop), exitIs(EXIT.stopped));
      assert.equal(started(), false);
      assert.deepEqual(await readdir(vault), ["Note.md"]);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  it("runs nothing when it is told nothing, or is not told that the vault is trusted: nothing is fetched, and Obsidian is not started", async () => {
    const { work, vault, options, started } = await prepare("other");
    try {
      const asked: string[] = [];
      await assert.rejects(run({ ...options, runs: [] }, io(answering({}, asked))), (error: unknown) => exitIs(EXIT.usage)(error) && /Nothing to run/.test(String(error)));
      await assert.rejects(
        run({ ...options, trust: false, runs: [{ plugin: "owner/repo", fn: "probe.go" }] }, io(answering({}, asked))),
        (error: unknown) => exitIs(EXIT.usage)(error) && /--trust/.test(String(error)),
      );
      assert.deepEqual(asked, []);
      assert.equal(started(), false);
      assert.deepEqual(await readdir(vault), ["Note.md"]);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  it("does not run an Obsidian that has no command line, nor fetch one that is too old for it", async () => {
    const { work, vault, options, started } = await prepare("probe");
    try {
      await rm(join(work, "obsidian-cli"));
      await assert.rejects(run(options, io(answering({}, []))), (error: unknown) => exitIs(EXIT.usage)(error) && /no command line/.test(String(error)));
      const asked: string[] = [];
      await assert.rejects(
        run({ ...options, obsidianApp: null, obsidianVersion: "1.12.6", cacheDir: join(work, "cache") }, io(answering({}, asked))),
        (error: unknown) => exitIs(EXIT.usage)(error) && /1\.12\.7 or newer/.test(String(error)),
      );
      assert.deepEqual(asked, []);
      assert.equal(started(), false);
      assert.deepEqual(await readdir(vault), ["Note.md"]);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  it("says so when a part of the vault cannot be put back, and puts the rest back", { skip: process.getuid?.() === 0 }, async () => {
    const { work, vault, options } = await prepare("probe");
    const settings = join(vault, ".obsidian");
    try {
      await mkdir(settings);
      await writeFile(join(settings, "app.json"), "mine");
      await writeFile(join(settings, "hotkeys.json"), "mine");
      // In place of Obsidian: changes the settings, and locks the file
      await writeFile(join(work, "obsidian"), `#!/bin/sh\necho theirs > "${settings}/app.json"\necho theirs > "${settings}/hotkeys.json"\nchmod 400 "${settings}/app.json"\n`);
      const said: string[] = [];
      await assert.rejects(run(options, { ...io(answering({}, [])), say: (text) => said.push(text) }), exitIs(EXIT.obsidian));
      assert.match(said.join("\n"), /The vault could not be put back as it was: .*app\.json/);
      assert.equal(await readFile(join(settings, "hotkeys.json"), "utf8"), "mine");
      assert.deepEqual((await readdir(settings)).sort(), ["app.json", "hotkeys.json"], "the plugin of the run is gone");
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  it("keeps the settings of a plugin of the vault that it cannot read", { skip: process.getuid?.() === 0 }, async () => {
    const { work, vault, plugin, options, started } = await prepare("probe");
    try {
      const own = join(vault, ".obsidian", "plugins", "probe");
      await cp(plugin, own, { recursive: true });
      await writeFile(join(own, "data.json"), "mine");
      await chmod(join(own, "data.json"), 0o000);
      await writeFile(join(work, "given.json"), "{}");
      await assert.rejects(run({ ...options, settings: { probe: join(work, "given.json") } }, io(answering({}, []))), /EACCES/);
      assert.equal(started(), false);
      await chmod(join(own, "data.json"), 0o600);
      assert.equal(await readFile(join(own, "data.json"), "utf8"), "mine");
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  it("says when Obsidian ends before it opens its command line, and leaves the vault as it was", { timeout: 30_000 }, async () => {
    const { work, vault, options, started } = await prepare("probe");
    try {
      await assert.rejects(run(options, io(answering({}, []))), (error: unknown) => exitIs(EXIT.obsidian)(error) && /Obsidian did not start/.test(String(error)));
      assert.equal(started(), true);
      assert.deepEqual(await readdir(vault), ["Note.md"]);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  it("asks again when an answer of the command line is lost", { timeout: 60_000 }, async () => {
    const { work, vault, options } = await prepare("probe");
    try {
      // In place of Obsidian: a program that listens where Obsidian does, and a command line that leaves a question without an answer the first time
      const program = `#!${process.execPath}\nrequire("node:net").createServer().listen(process.env.HOME + "/.obsidian-cli.sock");\n`;
      await writeFile(join(work, "obsidian"), program);
      const lose = (name: string): string => `if [ ! -e "${work}/lost-${name}" ]; then : > "${work}/lost-${name}"; exec sleep 30; fi`;
      const cli = `#!/bin/sh
case "$1" in
  version) echo "1.16.2 (installer 1.16.2)" ;;
  vault) ${lose("vault")}; echo "${await realpath(vault)}" ;;
  plugins:restrict) echo off ;;
  plugin:enable) ${lose("enable")}; echo "Enabled: probe" ;;
  eval) echo '=> ${MARK}{"ok":true,"result":true}' ;;
esac
`;
      await writeFile(join(work, "obsidian-cli"), cli);
      const result = await run(options, { ...io(answering({}, [])), env: { ...process.env, HOME: work, XDG_RUNTIME_DIR: "" } });
      assert.deepEqual([result.ok, result.obsidian, result.calls[0]?.result], [true, "1.16.2", true]);
      assert.deepEqual([existsSync(join(work, "lost-vault")), existsSync(join(work, "lost-enable"))], [true, true]);
      assert.deepEqual(await readdir(vault), ["Note.md"]);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });
});
