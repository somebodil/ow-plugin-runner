# Which versions of Obsidian it works with, and how that is kept

owpr talks to Obsidian through its command line, which Obsidian made for scripts. A few things around it Obsidian does not promise to keep. So the promise is made here, and kept by tests:

**A version of owpr works with every Obsidian from the oldest one below to the newest one there is. A change to the runner does not take a version away.**

## The versions

| | Oldest that is tried | Also tried | Newest |
| --- | --- | --- | --- |
| Linux, x64 (a build server of GitHub) | 1.12.7 | 1.13.7 | the latest, every week |
| Linux, arm64 | 1.12.7 | 1.15.1 | 1.16.2 |
| macOS | 1.12.7 | | 1.16.2 |

- **Below the oldest.** Obsidian brings its command line (`obsidian-cli`) from its installer 1.12.7 on. owpr does not fetch an older version, and says so of an installed one that has no command line next to its program. Both end with 2.
- **Above the newest.** A new Obsidian is tried by the tests every week, before anybody is told that it works.

The oldest version was 1.6.7 up to owpr 0.4.1, which drove Obsidian through the port of its developer tools. owpr 0.5.0 raised it to 1.12.7, to talk to Obsidian only through its command line.

## How it is kept

1. **The tests run in a real Obsidian** (`npm run e2e`), on GitHub for every push and once a week, with the oldest version, one between, and the latest: with a screen made for the run and with none, and once without `XDG_RUNTIME_DIR`.
2. **A week in which the latest Obsidian fails is a week in which the runner is repaired,** so that the old versions and the new one both pass. A version is not taken out of the tests to make them pass.
3. **The oldest version is raised only on purpose:** with a line in this file that says which version went and why, and a new number for the runner that says so.

## Rules for the code

- **Ask Obsidian only through its command line,** and only with commands it documents in its help. Nothing of its page, nothing of its developer tools, no object of its own.
- **Everything that Obsidian does not promise has an answer for when it is missing:** a plain sentence for the one who runs it and the right number to end with. Never a wait without end, and never a run that says it went well when it cannot know.
- **A new use of something Obsidian does not promise is written into the table below,** with what happens without it, and into the table of the README ([What a new Obsidian can break](README.md#what-a-new-obsidian-can-break)), with the versions and how likely a new Obsidian is to change it. It is tried with the oldest version before it is kept.

## What is used that Obsidian does not promise

The commands of the command line (`version`, `vault info=path`, `plugins:restrict`, `plugin:enable`, `eval`) are what Obsidian offers for scripts, and are not in this table. What they write is read where it has to be: an error as `Error: ...`, what `eval` gives back after `=>`, and the answer of `plugins:restrict`, which is in the table.

| What | Where | Without it |
| --- | --- | --- |
| `"cli": true` in `obsidian.json` of the profile, which is what the switch "Command line interface" in the settings of Obsidian writes | `vault.ts` | Obsidian does not listen for its command line: the run ends with 3 and says where it was looked for |
| The list of vaults in `obsidian.json` of the profile, and `"updateDisabled": true` | `vault.ts` | Obsidian shows its list of vaults in place of the vault: the run ends with 3 |
| Where Obsidian listens for its command line: `.obsidian-cli.sock` in the home folder on macOS, and in `XDG_RUNTIME_DIR` on Linux, or in the home folder where that is not set | `obsidian-cli.ts` (`socketPlaces`) | The run ends with 3, says where it looked, and what Obsidian wrote |
| That `obsidian-cli` lies next to the program of Obsidian | `install.ts` (`cliOf`) | The run ends with 2 and says that this Obsidian has no command line |
| That `plugins:restrict` answers `off` for a vault that is trusted already | `run.ts` | Any other answer is taken as not trusted, and the vault is trusted as by the button: that works for a vault that is not trusted yet. For one that is trusted already, where its page is not loaded anew, the run ends with 3 after two minutes and says so |
| That trusting a vault loads its page anew, so that a mark owpr puts on the window is gone after it | `run.ts` | Where the page is not loaded anew, the mark stays: the run ends with 3 after two minutes and says so |
| Switches of the browser Obsidian is built on, which the browser documents: `--user-data-dir`, `--no-first-run`, the three that keep a window that is not seen at full speed, on Linux `--no-sandbox`, `--disable-gpu`, `--disable-dev-shm-usage`, `--ozone-platform=headless`, and with `--verbose` `--enable-logging` and `--v=1` | `launch.ts` | Obsidian does not start: the run ends with 3 and what Obsidian wrote. Without the last two, `--verbose` does not print what the page writes to its console. |
| The names of the files Obsidian publishes: `obsidian-<version>.tar.gz`, `obsidian-<version>-arm64.tar.gz`, `Obsidian-<version>.dmg` | `releases.ts` | The run ends with 3 and says that the version is not published for this kind of computer. `--obsidian-app` uses one that is installed. |
| Where the program of Obsidian lies in what it publishes: the `.tar.gz` holds one folder with `obsidian` in it, and an app on macOS, from the `.dmg` or named with `--obsidian-app`, has it at `Contents/MacOS/Obsidian` | `install.ts` (`programIn`, `programOfApp`) | A version that is fetched: the run ends with 3 and says that the program is not in what was unpacked, and nothing of it is kept. An app named with `--obsidian-app`: the run ends with 2 and says that there is no Obsidian there |
| The settings folder of a vault, and `community-plugins.json` in it | `vault.ts`, `run.ts` | Kept before a run and put back after it, whatever it holds |
