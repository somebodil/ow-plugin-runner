import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { EXIT } from "./run.ts";

/** The program as it is started: it runs `dist`, which `npm test` builds first */
const owpr = fileURLToPath(new URL("../bin/owpr.js", import.meta.url));

const sleep = (millis: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, millis));

describe("main", () => {
  it("says the version of the package", async () => {
    const known = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    const child = spawn(process.execPath, [owpr, "--version"], { stdio: ["ignore", "pipe", "inherit"] });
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
      const child = spawn(process.execPath, [owpr, "install", "--obsidian-version", "nope", "--cache-dir", work], {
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

  /** A vault, and a run in it with a program in place of Obsidian that changes the vault, says that it is started, and goes on as `rest` */
  const running = async (rest: string): Promise<{ work: string; vault: string; child: ChildProcess; ended: Promise<{ code: number | null; signal: string | null }> }> => {
    const work = await mkdtemp(join(tmpdir(), "owpr-test-"));
    const [vault, plugin, started, program] = [join(work, "vault"), join(work, "plugin"), join(work, "started"), join(work, "obsidian")];
    await mkdir(vault);
    await writeFile(join(vault, "Note.md"), "x");
    await mkdir(plugin);
    await writeFile(join(plugin, "manifest.json"), JSON.stringify({ id: "probe" }));
    await writeFile(join(plugin, "main.js"), "module.exports = {}");
    await writeFile(program, `#!/bin/sh\n: > "${vault}/.obsidian/app.json"\n: > "${started}"\n${rest}\n`);
    await writeFile(join(work, "obsidian-cli"), "#!/bin/sh\n");
    await chmod(program, 0o755);
    await chmod(join(work, "obsidian-cli"), 0o755);
    const child = spawn(process.execPath, [owpr, "--vault", vault, "--obsidian-app", program, "--trust", "--verbose", "--run", plugin, "probe.any"], { stdio: ["ignore", "ignore", "pipe"] });
    const ended = new Promise<{ code: number | null; signal: string | null }>((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
    while (!existsSync(started) && child.exitCode === null) {
      await sleep(20);
    }
    assert.deepEqual(await readdir(join(vault, ".obsidian", "plugins")), ["probe"], "the plugin is in the vault while the run goes on");
    return { work, vault, child, ended };
  };

  // SIGHUP is what a terminal that is closed sends
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    it(`puts the vault back on ${signal}, also when it comes a second time while it tidies up`, { timeout: 60_000 }, async () => {
      // A program that does not end when it is told to: ending it takes the run five seconds, in which the second signal arrives
      const { work, vault, child, ended } = await running("trap '' TERM\nsleep 20");
      try {
        let said = "";
        child.stderr?.on("data", (chunk: Buffer) => {
          said += chunk.toString();
        });
        child.kill(signal);
        await sleep(300);
        child.kill(signal);
        assert.deepEqual(await ended, { code: EXIT.stopped, signal: null }, said);
        assert.match(said, /The run was stopped\./);
        assert.deepEqual(await readdir(vault), ["Note.md"]);
      } finally {
        await rm(work, { recursive: true, force: true });
      }
    });
  }

  it("goes on when nobody reads what it says any more, and puts the vault back", { timeout: 60_000 }, async () => {
    const { work, vault, child, ended } = await running("for i in 1 2 3 4 5 6 7 8; do echo $i; sleep 0.1; done");
    try {
      child.stderr?.destroy();
      assert.deepEqual(await ended, { code: EXIT.obsidian, signal: null });
      assert.deepEqual(await readdir(vault), ["Note.md"]);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });
});
