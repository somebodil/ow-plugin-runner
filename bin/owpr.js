#!/usr/bin/env node
// The program is the JavaScript in `dist`, which the package brings. In a copy of the repository in which nothing was
// built, as where the GitHub Action runs, Node.js (from 22.18 on) runs the TypeScript as it is.
const { main } = await import("../dist/cli.js").catch(() => import("../src/cli.ts"));

// Where nobody reads what is written any more, as after `owpr ... | head -1` or in a terminal that was closed, the
// run goes on without its words: ended by them, it would leave the vault as Obsidian has it then.
for (const output of [process.stdout, process.stderr]) {
  output.on("error", () => undefined);
}

process.exitCode = await main(process.argv.slice(2));
