import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { chooseScreen, readLine, start, startArgs } from "./launch.ts";

describe("chooseScreen", () => {
  it("has only the screen of the computer outside Linux", () => {
    assert.equal(chooseScreen("darwin", {}, false), "shown");
  });

  it("uses no screen on Linux, on a server and on a computer with a screen alike", () => {
    assert.equal(chooseScreen("linux", {}, false), "none");
    assert.equal(chooseScreen("linux", { DISPLAY: ":0" }, false), "none");
    assert.equal(chooseScreen("linux", {}, true), "none");
  });

  it("shows the window on a computer with a screen when asked to", () => {
    assert.equal(chooseScreen("linux", { DISPLAY: ":0" }, true), "shown");
    assert.equal(chooseScreen("linux", { WAYLAND_DISPLAY: "wayland-0" }, true), "shown");
  });

  it("takes the one that is chosen by hand", () => {
    assert.equal(chooseScreen("linux", { OWPR_SCREEN: "made" }, false), "made");
    assert.equal(chooseScreen("linux", { OWPR_SCREEN: "sideways" }, false), "none");
  });
});

describe("startArgs", () => {
  it("gives Obsidian a profile of its own, keeps it at full speed, and opens no way into it", () => {
    const args = startArgs("/tmp/p", "shown", "darwin");
    assert.ok(args.includes("--user-data-dir=/tmp/p"));
    assert.ok(args.includes("--disable-background-timer-throttling"));
    assert.ok(!args.includes("--no-sandbox"));
    assert.ok(!args.some((one) => one.startsWith("--remote-debugging") || one.startsWith("--inspect")));
    assert.ok(!args.includes("--enable-logging"));
    assert.ok(startArgs("/tmp/p", "shown", "darwin", true).includes("--enable-logging"));
    assert.ok(startArgs("/tmp/p", "shown", "darwin", true).includes("--v=1"));
  });

  it("turns the sandbox of the browser off on Linux, and asks for no screen only when there is to be none", () => {
    assert.ok(startArgs("/tmp/p", "made", "linux").includes("--no-sandbox"));
    assert.ok(!startArgs("/tmp/p", "made", "linux").includes("--ozone-platform=headless"));
    assert.ok(startArgs("/tmp/p", "none", "linux").includes("--ozone-platform=headless"));
  });
});

describe("readLine", () => {
  it("passes on what Obsidian writes, and what its page writes to its console, and leaves the browser's own log out", () => {
    assert.equal(readLine("Received command line [ 'version' ]"), "Received command line [ 'version' ]");
    assert.equal(readLine('[12004:1207/102559.874032:INFO:CONSOLE:320] "probe: 3 notes", source: app://obsidian.md/app.js (320)'), "probe: 3 notes");
    assert.equal(readLine('[12004:1207/102559.874032:ERROR:CONSOLE(7)] "Uncaught: no", source: plugin:x (7)'), "ERROR: Uncaught: no");
    assert.equal(readLine("[12004:1207/102558.108999:VERBOSE1:network_delegate.cc(32)] NetworkDelegate::NotifyBeforeURLRequest"), null);
  });
});

describe("start", () => {
  it("passes on each line it writes, with a letter that comes in two pieces read whole", async () => {
    const lines: string[] = [];
    // The euro sign, written in two parts
    const running = start("/bin/sh", ["-c", "printf 'one\\n\\342\\202'; sleep 0.1; printf '\\254 two\\n'; sleep 5"], process.env, (line) => lines.push(line));
    const end = Date.now() + 3000;
    while (lines.length < 2 && Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await running.stop();
    assert.deepEqual(lines, ["one", "€ two"]);
    assert.equal(running.wrote(), "one\n€ two");
  });

  it("ends what it started along with it, also what does not end when asked to", async () => {
    const work = await mkdtemp(join(tmpdir(), "owpr-test-"));
    try {
      const [ready, late] = [join(work, "ready"), join(work, "late")];
      // A helper that does not hear the signal, and would leave a file a moment after the program has ended
      const running = start("/bin/sh", ["-c", `(trap '' TERM; : > "${ready}"; sleep 0.5; : > "${late}") & wait`], process.env, () => undefined);
      while (!existsSync(ready)) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await running.stop();
      await new Promise((resolve) => setTimeout(resolve, 800));
      assert.equal(existsSync(late), false);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });

  it("keeps the lines of its two outputs apart, and passes on a last line without an end", async () => {
    const lines: string[] = [];
    // Half a line on one output, a whole one on the other, then the rest of the first, and a last line with no end
    const running = start("/bin/sh", ["-c", "printf 'out '; sleep 0.1; printf 'err\\n' >&2; sleep 0.1; printf 'line\\nlast'"], process.env, (line) => lines.push(line));
    await running.ending;
    const end = Date.now() + 3000;
    while (lines.length < 3 && Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.deepEqual(lines, ["err", "out line", "last"]);
  });
});
