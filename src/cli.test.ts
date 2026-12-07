import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { EXIT } from "./run.ts";

const sleep = (millis: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, millis));

describe("main", () => {
  it("says the version of the package", async () => {
    const known = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    const child = spawn(process.execPath, [fileURLToPath(new URL("../bin/owpr.js", import.meta.url)), "--version"], { stdio: ["ignore", "pipe", "inherit"] });
    let said = "";
    child.stdout.on("data", (chunk: Buffer) => {
      said += chunk.toString();
    });
    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
    assert.equal(code, EXIT.ok);
    assert.equal(said, known.version + "\n");
  });

  it("ends an install of a version there is none of as a run of it ends: with 2", async () => {
    const work = await mkdtemp(join(tmpdir(), "owpr-test-"));
    try {
      const child = spawn(process.execPath, [fileURLToPath(new URL("../bin/owpr.js", import.meta.url)), "install", "--obsidian-version", "nope", "--cache-dir", work], {
        stdio: ["ignore", "ignore", "pipe"],
      });
      let said = "";
      child.stderr.on("data", (chunk: Buffer) => {
        said += chunk.toString();
      });
      const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
      assert.equal(code, EXIT.usage);
      assert.match(said, /"nope" is not a version of Obsidian/);
      assert.deepEqual(await readdir(work), []);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  it("puts the vault back when it is told to stop a second time while it tidies up", { timeout: 120_000 }, async () => {
    const work = await mkdtemp(join(tmpdir(), "owpr-test-"));
    try {
      const vault = join(work, "vault");
      const plugin = join(work, "plugin");
      await mkdir(vault);
      await writeFile(join(vault, "Note.md"), "x");
      await mkdir(plugin);
      await writeFile(join(plugin, "manifest.json"), JSON.stringify({ id: "probe" }));
      await writeFile(join(plugin, "main.js"), "module.exports = {}");
      // In place of Obsidian: a program that says when it is started, and does not end when it is told to.
      // Ending it takes the run five seconds, in which the second signal arrives.
      const started = join(work, "started");
      const program = join(work, "obsidian");
      await writeFile(program, `#!/bin/sh\ntrap '' TERM\n: > "${started}"\nsleep 20\n`);
      await writeFile(join(work, "obsidian-cli"), "#!/bin/sh\n");
      await chmod(program, 0o755);
      await chmod(join(work, "obsidian-cli"), 0o755);

      // The program as `bin` runs it, from the TypeScript
      const code = `const { main } = await import(${JSON.stringify(new URL("./cli.ts", import.meta.url).href)}); process.exitCode = await main(process.argv.slice(1));`;
      const child = spawn(process.execPath, ["--input-type=module", "-e", code, "--", "--vault", vault, "--obsidian-app", program, "--trust", "--run", plugin, "probe.any"], { stdio: ["ignore", "ignore", "pipe"] });
      let said = "";
      child.stderr.on("data", (chunk: Buffer) => {
        said += chunk.toString();
      });
      const ended = new Promise<{ code: number | null; signal: string | null }>((resolve) => child.on("exit", (exit, signal) => resolve({ code: exit, signal })));

      while (!existsSync(started) && child.exitCode === null) {
        await sleep(20);
      }
      assert.deepEqual(await readdir(join(vault, ".obsidian", "plugins")), ["probe"], "the plugin is in the vault while the run goes on");
      child.kill("SIGINT");
      await sleep(300);
      child.kill("SIGINT");

      assert.deepEqual(await ended, { code: EXIT.stopped, signal: null }, said);
      assert.match(said, /The run was stopped\./);
      assert.deepEqual(await readdir(vault), ["Note.md"]);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });
});
