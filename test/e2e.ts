/**
 * Runs with a real Obsidian: `npm run e2e`.
 *
 * Which Obsidian is said by the environment:
 *   OBSIDIAN_APP      an Obsidian that is installed (nothing is fetched), or
 *   OBSIDIAN_VERSION  a version to fetch (default: latest)
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULTS, type Call, type Options } from "../src/args.ts";
import { EXIT, run, RunError, type Io, type RunResult } from "../src/run.ts";

const here = dirname(fileURLToPath(import.meta.url));
const probe = join(here, "fixtures", "plugins", "runner-probe");
const wantedVersion = process.env.OBSIDIAN_VERSION ?? "latest";
const said: string[] = [];
const wrote: string[] = [];
const io: Io = { say: (text) => said.push(text), obsidian: (text) => wrote.push(text), fetch, env: process.env };

let work = "";
const newVault = async (name: string): Promise<string> => {
  const vault = join(work, name);
  await mkdir(join(vault, "Sub"), { recursive: true });
  await writeFile(join(vault, "Home.md"), "# Home\n\nA link to [[Other]] and [[Sub/Deep]].\n");
  await writeFile(join(vault, "Other.md"), "# Other\n\nBack to [[Home]].\n");
  await writeFile(join(vault, "Sub", "Deep.md"), "# Deep\n\n[[Home]]\n");
  return vault;
};
/** A function of the probe */
const of = (fn: string, plugin: string = probe): Call => ({ plugin, fn: `runnerProbe.${fn}` });
const options = (vault: string, more: Partial<Options>): Options => ({
  ...DEFAULTS,
  vault,
  trust: true,
  obsidianApp: process.env.OBSIDIAN_APP ?? null,
  obsidianVersion: wantedVersion,
  ...more,
});
const go = (vault: string, more: Partial<Options>): Promise<RunResult> => run(options(vault, more), io);
const exitIs = (exit: number) => (error: unknown): boolean => error instanceof RunError && error.exit === exit;

describe("a run in a real Obsidian", { concurrency: false }, () => {
  before(async () => {
    work = await mkdtemp(join(tmpdir(), "owpr-e2e-"));
  });
  after(async () => {
    await rm(work, { recursive: true, force: true });
  });

  it("calls a function of a plugin, gives it what it was given, waits for its answer, and leaves the vault as it was", async () => {
    // Names and words as people write them: with spaces, not only Latin letters, quotes, lines, and what a command line could read as a sign of its own
    const vault = await newVault("보고 report");
    const args = { greeting: '안녕 "you"\nC:\\new $HOME 😀', n: 3 };
    const result = await go(vault, { runs: [of("report")], args });
    assert.equal(result.ok, true, JSON.stringify(result.calls));
    // For the one who reads the log of a run: where the time of a run goes on this computer
    console.log(`Obsidian ${result.obsidian}, milliseconds: ${Object.entries(result.timings).map(([name, millis]) => `${name} ${String(millis)}`).join(", ")}`);
    assert.equal(result.vault, "보고 report");
    assert.match(result.obsidian, /^\d+\.\d+\.\d+$/);
    if (process.env.OBSIDIAN_APP === undefined && wantedVersion !== "latest") {
      assert.equal(result.obsidian, wantedVersion);
    }
    assert.deepEqual(result.plugins, ["runner-probe"]);
    const [call] = result.calls;
    assert.deepEqual([call?.plugin, call?.fn], ["runner-probe", "runnerProbe.report"]);
    assert.deepEqual(call?.result, { notes: ["Home.md", "Other.md", "Sub/Deep.md"], links: 4, args, plugins: ["runner-probe"] });
    // What the function wrote stays; what the run brought does not
    assert.deepEqual((await readdir(vault)).sort(), ["Home.md", "Other.md", "Sub", "probe-report.json"]);
  });

  it("puts the settings of a vault back, and turns the plugins the vault has on, or leaves them off", async () => {
    const vault = await newVault("settings");
    const settings = join(vault, ".obsidian");
    await mkdir(join(settings, "plugins", "vault-own"), { recursive: true });
    await writeFile(join(settings, "workspace.json"), '{"mine": true}');
    await writeFile(join(settings, "app.json"), '{"readableLineLength": false}');
    await writeFile(join(settings, "community-plugins.json"), '["vault-own"]');
    await cp(probe, join(settings, "plugins", "vault-own"), { recursive: true });
    await writeFile(join(settings, "plugins", "vault-own", "manifest.json"), JSON.stringify({ id: "vault-own", name: "Vault own", version: "1.0.0", minAppVersion: "1.0.0", description: "x", author: "x" }));

    const result = await go(vault, { runs: [of("report")] });
    assert.deepEqual((result.calls[0]?.result as { plugins: string[] }).plugins, ["runner-probe", "vault-own"]);
    assert.equal(await readFile(join(settings, "workspace.json"), "utf8"), '{"mine": true}');
    assert.equal(await readFile(join(settings, "app.json"), "utf8"), '{"readableLineLength": false}');
    assert.equal(await readFile(join(settings, "community-plugins.json"), "utf8"), '["vault-own"]');
    assert.deepEqual((await readdir(settings)).sort(), ["app.json", "community-plugins.json", "plugins", "workspace.json"]);
    assert.deepEqual(await readdir(join(settings, "plugins")), ["vault-own"]);

    const without = await go(vault, { runs: [of("report")], vaultPlugins: false });
    assert.deepEqual((without.calls[0]?.result as { plugins: string[] }).plugins, ["runner-probe"]);
    assert.equal(await readFile(join(settings, "community-plugins.json"), "utf8"), '["vault-own"]');
  });

  it("calls in the order given, puts a plugin named twice in once, and stops at the first that fails, with what it said", async () => {
    const vault = await newVault("order");
    const result = await go(vault, { runs: [of("slow"), of("nothing"), of("circle")], args: { ms: 300 } });
    assert.deepEqual(
      result.calls.map((one) => [one.fn, one.ok, one.result]),
      [
        ["runnerProbe.slow", true, "slept"],
        ["runnerProbe.nothing", true, null],
        ["runnerProbe.circle", true, "[object Object]"],
      ],
    );
    assert.ok((result.calls[0]?.millis ?? 0) >= 300, "the slow one was waited for");
    assert.equal(await readFile(join(vault, "probe-slow.txt"), "utf8"), "done");

    const failed = await go(await newVault("fail"), { runs: [of("fail"), of("report")] });
    assert.equal(failed.ok, false);
    assert.equal(failed.calls.length, 1, "what comes after a failure is not called");
    assert.equal(failed.calls[0]?.error, "The probe was asked to fail.");
  });

  it("gives up a function that does not end in time, and still tidies up", async () => {
    const vault = await newVault("hang");
    await assert.rejects(go(vault, { runs: [of("hang")], timeout: 2 }), (error: unknown) => exitIs(EXIT.timeout)(error) && /runnerProbe\.hang took longer than 2 seconds/.test(String(error)));
    assert.equal(existsSync(join(vault, ".obsidian")), false);
  });

  it("ends a run that is given up, before Obsidian is started and while a function runs, and still tidies up", async () => {
    const early = await newVault("stop-early");
    await assert.rejects(run(options(early, { runs: [of("report")] }), io, Promise.resolve()), exitIs(EXIT.stopped));
    assert.deepEqual((await readdir(early)).sort(), ["Home.md", "Other.md", "Sub"], "the function was not called, and nothing is left");

    const vault = await newVault("stop");
    let giveUp: () => void = () => undefined;
    const stop = new Promise<void>((resolve) => {
      giveUp = resolve;
    });
    // Given up as soon as the function has started
    const watch = setInterval(() => existsSync(join(vault, "probe-hanging.txt")) && giveUp(), 50);
    try {
      await assert.rejects(run(options(vault, { runs: [of("hang")] }), io, stop), exitIs(EXIT.stopped));
    } finally {
      clearInterval(watch);
    }
    assert.equal(existsSync(join(vault, ".obsidian")), false);
  });

  it("gives a plugin its settings for the run, and puts the settings of the vault's own plugin back", async () => {
    // A plugin that is brought for the run
    const brought = await newVault("settings-brought");
    const given = join(work, "given.json");
    await writeFile(given, JSON.stringify({ greeting: "hello" }));
    assert.deepEqual((await go(brought, { runs: [of("settings")], settings: { "runner-probe": given } })).calls[0]?.result, { greeting: "hello" });

    // A plugin the vault has, with settings of its own: named by its folder in the vault, it is that one
    const own = await newVault("settings-own");
    const folder = join(own, ".obsidian", "plugins", "runner-probe");
    await mkdir(folder, { recursive: true });
    await cp(probe, folder, { recursive: true });
    await writeFile(join(folder, "data.json"), '{"own":true}');
    said.length = 0;
    assert.deepEqual((await go(own, { runs: [of("settings", folder)], settings: { "runner-probe": given } })).calls[0]?.result, { greeting: "hello" });
    assert.ok(said.includes("The vault has the plugin runner-probe already: that one is used."), said.join(" | "));
    assert.equal(await readFile(join(folder, "data.json"), "utf8"), '{"own":true}', "the settings of the vault's plugin are as they were");

    // A plugin that is nowhere, and a file that is no JSON, are refused before Obsidian is started
    await assert.rejects(go(brought, { runs: [of("settings")], settings: { "no-such-plugin": given } }), exitIs(EXIT.usage));
    await writeFile(join(work, "broken.json"), "{");
    await assert.rejects(go(brought, { runs: [of("settings")], settings: { "runner-probe": join(work, "broken.json") } }), exitIs(EXIT.usage));
  });

  it("says when a plugin puts up no function by that name, and tidies up", { timeout: 180_000 }, async () => {
    const vault = await newVault("missing");
    await assert.rejects(go(vault, { runs: [of("reprot")] }), (error: unknown) => exitIs(EXIT.failed)(error) && /no function window\.runnerProbe\.reprot/.test(String(error)));
    assert.equal(existsSync(join(vault, ".obsidian")), false);
  });

  it("passes on what Obsidian writes when asked to", async () => {
    wrote.length = 0;
    const result = await go(await newVault("verbose"), { runs: [of("report")], verbose: true });
    assert.equal(result.ok, true);
    assert.ok(
      wrote.some((line) => line.includes("probe: 3 notes")),
      wrote.slice(-20).join("\n"),
    );
  });

  it("leaves what it brought when asked to", async () => {
    const vault = await newVault("keep");
    await go(vault, { runs: [of("report")], keep: true });
    assert.deepEqual(await readdir(join(vault, ".obsidian", "plugins")), ["runner-probe"]);
  });

  // With the plugin that builds a site, when a built copy of it is at hand: VAULT_TO_SITE=<folder with main.js and manifest.json>.
  // It is given its settings as its data.json, gives back what came of the build, and throws when it fails.
  it("builds a site of the marked notes with the settings it is given, of the whole vault with none, and fails on a setting with a mistake", { skip: process.env.VAULT_TO_SITE === undefined }, async () => {
    const vault = await newVault("site");
    await writeFile(join(vault, "Home.md"), "---\npublish: true\n---\n# Home\n\n[[Other]]\n\n```mermaid\nflowchart LR\n  A --> B\n```\n");
    await writeFile(join(vault, "Other.md"), "# Other\n\nZZNOTMARKED\n");
    const site: Partial<Options> = { runs: [{ plugin: process.env.VAULT_TO_SITE ?? "", fn: "vaultToSite.buildSaved" }] };
    const marked = join(work, "site-marked.json");
    await writeFile(marked, JSON.stringify({ ticks: { on: [""] }, only: "publish: true", format: "folder", folder: "_site" }));
    const result = await go(vault, { ...site, settings: { "vault-to-site": marked } });
    assert.equal(result.ok, true, JSON.stringify(result.calls));
    assert.equal(typeof result.calls[0]?.result, "string", "what came of the build, in words");
    assert.ok(existsSync(join(vault, "_site", "index.html")));
    const pages = await readdir(join(vault, "_site", "data", "n"));
    assert.equal(pages.length, 1, "only the marked note");
    const page = await readFile(join(vault, "_site", "data", "n", pages[0] ?? ""), "utf8");
    // The page holds the note as JSON, where "<" may be written as \u003c
    assert.match(page, /(?:<|\\u003c)svg\b/, "the diagram is drawn");
    assert.doesNotMatch(page, /ZZNOTMARKED/);
    assert.deepEqual((await readdir(vault)).sort(), ["Home.md", "Other.md", "Sub", "_site"]);

    // Without a word on what goes in, the whole vault does, as the plugin is to begin with: into an archive
    const bare = await newVault("site-bare");
    const whole = await go(bare, site);
    assert.equal(whole.ok, true, JSON.stringify(whole.calls));
    assert.ok(existsSync(join(bare, "vault-to-site.zip")));

    // A setting with a mistake in it is not passed over: the function throws, and the run fails with what it said
    const wrong = join(work, "site-wrong.json");
    await writeFile(wrong, JSON.stringify({ ticks: { on: [""] }, exlude: "Private/" }));
    const failed = await go(await newVault("site-wrong"), { ...site, settings: { "vault-to-site": wrong } });
    assert.equal(failed.ok, false);
    assert.match(failed.calls[0]?.error ?? "", /"exlude" is not a setting/);
  });

  it("refuses what cannot work before it starts Obsidian", async () => {
    await assert.rejects(go(await newVault("nothing"), {}), (error: unknown) => exitIs(EXIT.usage)(error) && /Nothing to run/.test(String(error)));
    await assert.rejects(go(await newVault("untrusted"), { runs: [of("report")], trust: false }), (error: unknown) => exitIs(EXIT.usage)(error) && /--trust/.test(String(error)));
    await assert.rejects(go(join(work, "nowhere"), { runs: [of("report")] }), exitIs(EXIT.usage));
    await assert.rejects(go(await newVault("bad-plugin"), { runs: [of("report", join(work, "nowhere"))] }), /is not a plugin|has no manifest/);
  });
});
