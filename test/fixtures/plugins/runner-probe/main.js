// A plugin for the tests of owpr. It puts its functions on the window, under the name its id gives (runner-probe:
// window.runnerProbe), and uses nothing of Obsidian but what Obsidian publishes for plugins.
const { Plugin } = require("obsidian");

const sleep = (millis) => new Promise((resolve) => setTimeout(resolve, millis));
const nameOf = (id) => id.replace(/-(.)/g, (_all, letter) => letter.toUpperCase());

module.exports = class RunnerProbe extends Plugin {
  onload() {
    // Which of the probes are on: a copy of it may be in the vault under another id
    const on = (window.runnerProbesOn ??= new Set());
    on.add(this.manifest.id);
    window[nameOf(this.manifest.id)] = {
      // Says what it found once Obsidian has read the notes, after waiting as real work does, and leaves a file
      report: async (args) => {
        await this.whenRead();
        await sleep(200);
        const notes = this.app.vault.getMarkdownFiles();
        const links = notes.reduce((sum, note) => sum + (this.app.metadataCache.getFileCache(note)?.links?.length ?? 0), 0);
        console.log(`probe: ${notes.length} notes`);
        await this.app.vault.adapter.write("probe-report.json", JSON.stringify({ notes: notes.length }));
        return { notes: notes.map((note) => note.path).sort(), links, args: args ?? null, plugins: [...on].sort() };
      },
      fail: async () => {
        await sleep(50);
        throw new Error("The probe was asked to fail.");
      },
      // Takes as long as it is told, and leaves a file when it is done
      slow: async (args) => {
        await sleep(args?.ms ?? 1000);
        await this.app.vault.adapter.write("probe-slow.txt", "done");
        return "slept";
      },
      // Never done: leaves a file to say that it has started
      hang: async () => {
        await this.app.vault.adapter.write("probe-hanging.txt", "hanging");
        return new Promise(() => undefined);
      },
      // Writes down the settings it was given
      settings: async () => {
        const data = await this.loadData();
        await this.app.vault.adapter.write("probe-settings.json", JSON.stringify(data));
        return data;
      },
      nothing: () => undefined,
      circle: () => {
        const circle = {};
        circle.self = circle;
        return circle;
      },
    };
  }

  onunload() {
    delete window[nameOf(this.manifest.id)];
    window.runnerProbesOn?.delete(this.manifest.id);
  }

  /** Resolves when Obsidian has read every note, or after ten seconds */
  async whenRead() {
    await new Promise((resolve) => this.app.workspace.onLayoutReady(resolve));
    const until = Date.now() + 10_000;
    while (Date.now() < until && !this.app.vault.getMarkdownFiles().every((note) => this.app.metadataCache.getFileCache(note) !== null)) {
      await sleep(50);
    }
  }
};
