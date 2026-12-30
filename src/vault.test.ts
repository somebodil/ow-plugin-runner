import assert from "node:assert/strict";
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { keepSettings, putBack, restoreSettings, vaultId, vaultList } from "./vault.ts";

const temp = (): Promise<string> => mkdtemp(join(tmpdir(), "owpr-test-"));

describe("vaultId and vaultList", () => {
  it("gives the same folder the same id, and another folder another", () => {
    assert.equal(vaultId("/a/b"), vaultId("/a/b"));
    assert.notEqual(vaultId("/a/b"), vaultId("/a/c"));
    assert.match(vaultId("/a/b"), /^[0-9a-f]{16}$/);
  });

  it("lists one vault, to be opened, turns the command line on, and asks for no look for updates", () => {
    assert.deepEqual(JSON.parse(vaultList("/my vault", 5)), { vaults: { [vaultId("/my vault")]: { path: "/my vault", ts: 5, open: true } }, updateDisabled: true, cli: true });
  });
});

describe("keepSettings and restoreSettings", () => {
  it("puts back what was changed, removes what is new, and leaves the rest", async () => {
    const vault = await temp();
    try {
      const folder = join(vault, ".obsidian");
      await mkdir(join(folder, "plugins", "mine"), { recursive: true });
      await writeFile(join(folder, "workspace.json"), "before");
      await writeFile(join(folder, "app.json"), "same");
      await writeFile(join(folder, "plugins", "mine", "data.json"), "{}");
      const kept = await keepSettings(vault);

      await writeFile(join(folder, "workspace.json"), "after");
      await writeFile(join(folder, "graph.json"), "new");
      await mkdir(join(folder, "plugins", "run-only"));
      await rm(join(folder, "plugins", "run-only"), { recursive: true });
      await restoreSettings(kept, assert.ifError);

      assert.equal(await readFile(join(folder, "workspace.json"), "utf8"), "before");
      assert.equal(await readFile(join(folder, "app.json"), "utf8"), "same");
      assert.deepEqual((await readdir(folder)).sort(), ["app.json", "plugins", "workspace.json"]);
      assert.equal(await readFile(join(folder, "plugins", "mine", "data.json"), "utf8"), "{}");
    } finally {
      await rm(vault, { recursive: true, force: true });
    }
  });

  it("puts back a file that is a link to one kept elsewhere, and leaves the link", async () => {
    const vault = await temp();
    try {
      const [own, link] = [join(vault, "own.json"), join(vault, ".obsidian", "community-plugins.json")];
      await mkdir(join(vault, ".obsidian"));
      await writeFile(own, "mine");
      await symlink(own, link);
      await symlink(join(vault, "nowhere"), join(vault, ".obsidian", "broken.json"));
      const kept = await keepSettings(vault);
      await writeFile(link, "the run's");
      await writeFile(join(vault, ".obsidian", "broken.json"), "the run's");
      await restoreSettings(kept, assert.ifError);
      assert.equal(await readFile(own, "utf8"), "mine");
      assert.ok((await lstat(link)).isSymbolicLink());
      assert.deepEqual((await readdir(join(vault, ".obsidian"))).sort(), ["broken.json", "community-plugins.json"]);
    } finally {
      await rm(vault, { recursive: true, force: true });
    }
  });

  it("puts back a file that the run took away, also with its folder", async () => {
    const vault = await temp();
    try {
      const folder = join(vault, ".obsidian");
      await mkdir(folder);
      await writeFile(join(folder, "app.json"), "mine");
      await writeFile(join(folder, "hotkeys.json"), "keys");
      const kept = await keepSettings(vault);
      await rm(join(folder, "hotkeys.json"));
      await restoreSettings(kept, assert.ifError);
      assert.deepEqual((await readdir(folder)).sort(), ["app.json", "hotkeys.json"]);
      assert.equal(await readFile(join(folder, "hotkeys.json"), "utf8"), "keys");
      await rm(folder, { recursive: true });
      await restoreSettings(kept, assert.ifError);
      assert.equal(await readFile(join(folder, "app.json"), "utf8"), "mine");
      assert.equal(await readFile(join(folder, "hotkeys.json"), "utf8"), "keys");
    } finally {
      await rm(vault, { recursive: true, force: true });
    }
  });

  it("says which files cannot be put back, and puts the others back", { skip: process.getuid?.() === 0 }, async () => {
    const vault = await temp();
    try {
      const folder = join(vault, ".obsidian");
      await mkdir(folder);
      for (const name of ["a.json", "b.json", "c.json"]) {
        await writeFile(join(folder, name), "mine");
      }
      const kept = await keepSettings(vault);
      for (const name of ["a.json", "b.json", "c.json"]) {
        await writeFile(join(folder, name), "the run's");
      }
      await chmod(join(folder, "a.json"), 0o400);
      await chmod(join(folder, "b.json"), 0o000);
      const failed: string[] = [];
      await restoreSettings(kept, (error) => failed.push(String(error)));
      assert.equal(failed.length, 2);
      assert.match(failed.join("\n"), /a\.json[\s\S]*b\.json/);
      assert.equal(await readFile(join(folder, "c.json"), "utf8"), "mine");
    } finally {
      await rm(vault, { recursive: true, force: true });
    }
  });

  it("takes away a settings folder that was not there before, when the run has left nothing in it", async () => {
    const vault = await temp();
    try {
      await writeFile(join(vault, "Note.md"), "x");
      const kept = await keepSettings(vault);
      await mkdir(join(vault, ".obsidian", "plugins"), { recursive: true });
      await writeFile(join(vault, ".obsidian", "app.json"), "{}");
      await restoreSettings(kept, assert.ifError);
      assert.deepEqual(await readdir(vault), ["Note.md"]);
    } finally {
      await rm(vault, { recursive: true, force: true });
    }
  });

  it("keeps a folder that still holds something", async () => {
    const vault = await temp();
    try {
      const kept = await keepSettings(vault);
      await mkdir(join(vault, ".obsidian", "plugins", "left"), { recursive: true });
      await restoreSettings(kept, assert.ifError);
      assert.deepEqual(await readdir(join(vault, ".obsidian", "plugins")), ["left"]);
    } finally {
      await rm(vault, { recursive: true, force: true });
    }
  });
});

describe("putBack", () => {
  it("gives a file what it held byte for byte, takes away one that was not there, and leaves a link that led nowhere", async () => {
    const work = await temp();
    try {
      const [file, link] = [join(work, "data.json"), join(work, "link.json")];
      const before = Buffer.from([0x7b, 0xff, 0x7d]);
      await writeFile(file, "the run's");
      await putBack(file, before);
      assert.deepEqual(await readFile(file), before);
      await putBack(file, null);
      await putBack(file, null);
      await symlink(join(work, "nowhere"), link);
      await putBack(link, null);
      assert.deepEqual(await readdir(work), ["link.json"]);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });
});
