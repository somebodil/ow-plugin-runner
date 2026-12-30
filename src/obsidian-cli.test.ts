import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";
import { ask, callCode, errorIn, hasCode, identityOf, MARK, newSocket, readReply, socketPlaces, versionIn } from "./obsidian-cli.ts";

/** Runs code given to `obsidian eval` on a window of its own, and gives back what eval would print after `=>` */
const evaluate = async (code: string, window: Record<string, unknown>): Promise<unknown> => {
  const context: Record<string, unknown> = { window, Promise, JSON, String };
  return await (runInNewContext(code, context) as Promise<unknown>);
};

describe("hasCode", () => {
  it("says whether a function is on the window, and gives nothing wrong when a part is missing", async () => {
    const window = { site: { build: () => 1, notAFunction: 3 } };
    const asked = async (name: string): Promise<unknown> => readReply(String(await evaluate(hasCode(name), window)));
    assert.deepEqual(await asked("site.build"), { ok: true, result: true });
    assert.deepEqual(await asked("site.notAFunction"), { ok: true, result: false });
    assert.deepEqual(await asked("site.nothing"), { ok: true, result: false });
    assert.deepEqual(await asked("nothing.at.all"), { ok: true, result: false });
  });
});

describe("callCode", () => {
  const reply = async (name: string, args: Record<string, unknown> | null, window: Record<string, unknown>): Promise<unknown> =>
    readReply(String(await evaluate(callCode(name, args), window)));

  it("gives back what the promise of the function is kept with, as JSON", async () => {
    const window = { site: { build: (given: unknown) => Promise.resolve({ notes: 3, given }) } };
    assert.deepEqual(await reply("site.build", { to: "out", n: 2 }, window), { ok: true, result: { notes: 3, given: { to: "out", n: 2 } } });
    assert.deepEqual(await reply("site.build", null, window), { ok: true, result: { notes: 3 } });
  });

  it("gives null for nothing, and text for what cannot be written as JSON", async () => {
    const circle: Record<string, unknown> = {};
    circle.self = circle;
    assert.deepEqual(await reply("none", null, { none: () => undefined }), { ok: true, result: null });
    assert.deepEqual(await reply("odd", null, { odd: () => circle }), { ok: true, result: "[object Object]" });
    assert.deepEqual(await reply("line", null, { line: () => "two\nlines" }), { ok: true, result: "two\nlines" });
  });

  it("gives the reason when the function throws, its promise is broken, or it is not there", async () => {
    assert.deepEqual(await reply("bad", null, { bad: () => Promise.reject(new Error("no notes")) }), { ok: false, error: "no notes" });
    assert.deepEqual(
      await reply("thrown", null, {
        thrown: () => {
          throw new Error("at once");
        },
      }),
      { ok: false, error: "at once" },
    );
    assert.deepEqual(await reply("plain", null, { plain: () => Promise.reject("just text") }), { ok: false, error: "just text" });
    assert.equal(((await reply("site.gone", null, {})) as { ok: boolean }).ok, false);
  });
});

describe("readReply", () => {
  it("finds the marked line among what the command line writes around it", () => {
    assert.deepEqual(readReply(`=> ${MARK}{"ok":true,"result":[1,2]}\n`), { ok: true, result: [1, 2] });
    assert.deepEqual(readReply(`some words\n=> ${MARK}{"ok":false,"error":"x"}`), { ok: false, error: "x" });
    // The words of the mark in what a function gave back are its own
    assert.deepEqual(readReply(`=> ${MARK}${JSON.stringify({ ok: true, result: `said ${MARK}{}` })}\n`), { ok: true, result: `said ${MARK}{}` });
  });

  it("gives null where there is no line it understands", () => {
    assert.equal(readReply("Error: Command \"eval\" not found."), null);
    assert.equal(readReply(`=> ${MARK}{broken`), null);
    assert.equal(readReply(`=> ${MARK}{"neither":1}`), null);
  });
});

describe("errorIn and versionIn", () => {
  it("reads what the command line writes", () => {
    assert.equal(errorIn('Error: Plugin "x" not found. Use "plugins" to list available plugins.\n'), 'Plugin "x" not found. Use "plugins" to list available plugins.');
    assert.equal(errorIn("Enabled: x\n"), null);
    assert.equal(versionIn("1.15.1 (installer 1.15.1)\n"), "1.15.1");
    assert.equal(versionIn("(no output)"), null);
  });
});

describe("socketPlaces", () => {
  it("is the home folder on macOS, and the folder of the logged-in user before it on Linux", () => {
    assert.deepEqual(socketPlaces({ HOME: "/Users/a", XDG_RUNTIME_DIR: "/run/user/1" }, "darwin"), ["/Users/a/.obsidian-cli.sock"]);
    assert.deepEqual(socketPlaces({ HOME: "/home/a", XDG_RUNTIME_DIR: "/run/user/1" }, "linux"), ["/run/user/1/.obsidian-cli.sock", "/home/a/.obsidian-cli.sock"]);
    assert.deepEqual(socketPlaces({ HOME: "/home/a" }, "linux"), ["/home/a/.obsidian-cli.sock"]);
  });
});

describe("newSocket", () => {
  it("finds a socket that was not there before, or is another one, and not one that stayed", async () => {
    const work = await mkdtemp(join(tmpdir(), "owpr-test-"));
    const place = join(work, "s.sock");
    const servers: Server[] = [];
    const listen = (): Promise<Server> =>
      new Promise((resolve) => {
        const server = createServer();
        servers.push(server);
        server.listen(place, () => resolve(server));
      });
    try {
      assert.equal(await newSocket([place], [null]), null);
      // A file that is no socket does not count
      await writeFile(place, "");
      assert.equal(await identityOf(place), null);
      await rm(place);
      const first = await listen();
      const was = await identityOf(place);
      assert.notEqual(was, null);
      assert.deepEqual(await newSocket([place], [null]), { place, identity: was, tookOver: false });
      assert.equal(await newSocket([place], [was]), null);
      await new Promise((resolve) => first.close(resolve));
      await rm(place, { force: true });
      // A disk may give the new one the same number, and tells times apart only from some milliseconds on
      await new Promise((resolve) => setTimeout(resolve, 50));
      await listen();
      assert.equal((await newSocket([place], [was]))?.tookOver, true);
    } finally {
      // One that listens would keep the tests from ending
      servers.forEach((server) => server.close());
      await rm(work, { recursive: true, force: true });
    }
  });
});

describe("ask", () => {
  it("gives what the program wrote, ends it when it takes too long, and when it is told to", async () => {
    const said = await ask("/bin/sh", ["-c", "echo out; echo err >&2"], {}, 5000);
    assert.equal(said.late, false);
    assert.match(said.out, /out/);
    assert.match(said.out, /err/);
    // A shell that waits for a program of its own, which holds its output open after the shell is ended
    const from = Date.now();
    const late = await ask("/bin/sh", ["-c", "sleep 5; true"], {}, 50);
    assert.equal(late.late, true);
    const ending = new AbortController();
    const asked = ask("/bin/sh", ["-c", "sleep 5; true"], {}, 5000, ending.signal);
    ending.abort();
    assert.deepEqual(await asked, { out: "", late: false });
    // Told to before it was asked
    assert.deepEqual(await ask("/bin/sh", ["-c", "sleep 5; true"], {}, 5000, ending.signal), { out: "", late: false });
    assert.ok(Date.now() - from < 2000, "not held up by what the shell started");
  });

  it("reads a letter whole that comes in two pieces", async () => {
    // The euro sign, written in two parts
    const said = await ask("/bin/sh", ["-c", "printf '\\342\\202'; sleep 0.1; printf '\\254\\n'"], {}, 5000);
    assert.equal(said.out, "€\n");
  });
});
