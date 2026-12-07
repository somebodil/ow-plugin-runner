# owpr

Call a function of an [Obsidian](https://obsidian.md) plugin from the command line.

```sh
owpr --vault notes --trust --run somebodil/vault-to-site vaultToSite.buildSaved
```

It starts Obsidian, opens your vault, turns the plugin on, calls the function, waits for its answer, and ends. Everything is asked of Obsidian through its own command line, `obsidian-cli`, which Obsidian made for scripts. Nothing else of Obsidian is touched.

- **For a plugin that offers a function.** owpr can run a plugin that puts a function on the window of Obsidian, does its work in it, and resolves when the work is done. A plugin that has only commands cannot be run this way. See [For authors of plugins](#for-authors-of-plugins).
- **For a build server.** Nothing to click, no screen needed on Linux, and the program ends with a number that says how it went.
- **Your vault is left as it was.** The plugin is put in for the run and taken out after it, and the settings Obsidian writes are put back.

owpr is not made by Obsidian, nor endorsed or supported by it. Obsidian is not part of this package: the version you ask for is fetched from where Obsidian publishes it.

## Contents

- [Install](#install)
- [Quick start](#quick-start)
- [Plugins that can be run](#plugins-that-can-be-run)
- [Options](#options)
- [Trusting the vault](#trusting-the-vault)
- [What happens to the vault](#what-happens-to-the-vault)
- [Your own Obsidian](#your-own-obsidian)
- [Which Obsidian, and how long a run takes](#which-obsidian-and-how-long-a-run-takes)
- [On GitHub Actions](#on-github-actions)
- [From code](#from-code)
- [For authors of plugins](#for-authors-of-plugins)
- [What it rests on](#what-it-rests-on)
- [What was tried](#what-was-tried)
- [From 0.4 to 0.5](#from-04-to-05)
- [Its first name](#its-first-name)
- [Development](#development)

## Install

You need [Node.js](https://nodejs.org) 22.18 or later, on Linux (x64 or arm64) or macOS. On Linux nothing else: Obsidian runs with no screen at all.

```sh
npm install -g ow-plugin-runner
```

The first run fetches Obsidian (about 130 MB on Linux, 230 MB on macOS) and keeps it for later runs. A run needs Obsidian 1.12.7 or newer: the first whose installer brings its command line.

## Quick start

**Run a function of a plugin.** `--run` takes two values that belong together: the plugin, and the name of its function on the window.

```sh
owpr --vault notes --trust --run somebodil/vault-to-site vaultToSite.buildSaved
```

**With its settings for the run.** A plugin reads its settings from its file `data.json`. `--settings plugin-id=file.json` gives it that file for the run:

```sh
owpr --vault notes --trust \
  --run somebodil/vault-to-site vaultToSite.buildSaved \
  --settings vault-to-site=site.json
```

**Several, in order.** A function that fails ends the run:

```sh
owpr --vault notes --trust \
  --run owner/first first.prepare \
  --run owner/second second.export
```

**`--trust` is needed.** Obsidian runs no plugin in a vault until it is told that the vault is trusted. See [Trusting the vault](#trusting-the-vault).

**How it ended** is the number the program ends with:

| Number | The run |
| --- | --- |
| 0 | Every function was done |
| 1 | A function failed, or a plugin put up no function by that name |
| 2 | What was asked cannot work, as an option that is not one |
| 3 | Obsidian could not be started, or did not open the vault |
| 124 | A function took too long |
| 130 | The run was stopped, as with Ctrl+C. The vault is still put back. |

What a function gives back is printed, and with `--json` the whole result is printed as JSON.

## Plugins that can be run

| Plugin | Function | What it does |
| --- | --- | --- |
| [vault-to-site](https://github.com/somebodil/vault-to-site) 0.2.13 or later | `vaultToSite.buildSaved` | Builds a site of the vault with the settings saved in the plugin, or given with `--settings`. Gives back what came of the build, in words. |

A plugin that is not here can be run as soon as it offers a function. Show its author [For authors of plugins](#for-authors-of-plugins).

## Options

| Option | What it does |
| --- | --- |
| `--run <plugin> <function>` | What to run: a plugin, and the name of its function on the window, as `vaultToSite.buildSaved` (`window.` before it may be written or not). May be given again: they run in that order. A plugin named for more than one function is put in once. |
| `--trust` | Needed. Tells Obsidian that the vault is trusted. See [below](#trusting-the-vault). |
| `--vault <folder>` | The vault. To begin with, the folder you are in. |
| `--settings <id=file.json>` | Give a plugin its settings for the run: the file is its `data.json` then. May be given again. The settings a plugin of the vault had are put back. |
| `--arg <key=value>` | What each function is given, as one object. A value that is JSON is read as JSON. May be given again. |
| `--args-file <file.json>` | The same, from a file. |
| `--timeout <seconds>` | How long a function may take. To begin with, 600. |
| `--obsidian-version <v>` | A version as `1.15.1`, or `latest`. To begin with, `latest`. |
| `--obsidian-app <path>` | Use an Obsidian that is installed, and fetch nothing. |
| `--no-vault-plugins` | Leave the plugins the vault has turned on off. |
| `--keep` | Leave in the vault what the run put there. |
| `--cache-dir <folder>` | Where Obsidian is kept between runs. To begin with, `.owpr` in your home folder, on every kind of computer. `OWPR_CACHE` in the environment names another folder as well. |
| `--github-token <token>` | For a plugin in a repository that is not public. `GITHUB_TOKEN` in the environment does the same. |
| `--json` | Print the result as JSON. |
| `--verbose` | Print what Obsidian writes, what its page writes to its console, each question to its command line, and how long each part took. |
| `--show` | On Linux, on a computer with a screen, show the window. |

An option without a value is on when it is given. A value after it, as in `--trust=false`, is not taken: the run ends with 2.

Other things it can do:

```sh
owpr install --obsidian-version 1.14.5   # only fetch Obsidian
owpr resolve-version                     # print the version that would be used
```

`owpr install` ends with the numbers a run ends with: 2 for a version there is none of, 3 when Obsidian cannot be fetched, and 130 when it is stopped, which leaves nothing half fetched behind.

### Naming a plugin

| Written as | What is used |
| --- | --- |
| `owner/repo` | The latest release of that repository on GitHub |
| An id, as `dataview` | The community plugin with that id: the latest release of the repository that the [list of Obsidian](https://github.com/obsidianmd/obsidian-releases/blob/HEAD/community-plugins.json) names for it. The id is the one in the address of the plugin. |
| `owner/repo@tag`, `id@tag` | That release |
| A folder | A folder with `main.js` and `manifest.json`, as the one you build your own plugin in |

A name with no slash is a folder when there is a folder of that name where you are, and an id when there is none. Write `./name` to say that a folder is meant.

A plugin the vault has already is used as it is, also when the same plugin is named with `--run`: what is installed in a vault is the choice of its owner.

## Trusting the vault

Obsidian runs no plugin of a vault until it is told that the vault is trusted: until then the vault is in restricted mode. In Obsidian you tell it with the button "Trust author and enable plugins". A run tells it the same through Obsidian's command line (`obsidian plugins:restrict off`), and only when you give `--trust`.

With `--trust` you say that you trust the plugins named with `--run`, and the plugins the vault turns on (unless `--no-vault-plugins`): they run with everything Obsidian can do, on the computer the run is on. The trust ends with the run: it is kept in the profile of the run, which is thrown away, and the settings folder of the vault is put back as it was.

## What happens to the vault

A run is not meant to change a vault.

- **The settings folder is put back.** Obsidian writes into it when it opens a vault: which notes are open, the plugins that are on, and settings where there are none. After a run, a file there that was changed has its old content again, and a file that is new is gone.
- **The plugins the run brought are taken out.** `--keep` leaves them.
- **What the functions write stays.** That is what they were run for.
- **The plugins the vault has turned on are on during a run,** as they are when you open the vault: a note may need them to be drawn right. `--no-vault-plugins` leaves them off.

Do not run it on a vault that is open in your own Obsidian at the same time: two Obsidians writing the settings of one vault get in each other's way.

## Your own Obsidian

A run is as far as it can be from your own Obsidian: it has a profile of its own, which is thrown away after the run, and it does not check for updates.

One thing is shared. Obsidian listens for its command line at one place for each user of a computer: `.obsidian-cli.sock` in the home folder on macOS, and on Linux in the folder the system keeps for a user who is logged in. The Obsidian of a run takes that place over while it runs, and it is gone when the run ends. An Obsidian of yours that has its command line turned on therefore stops answering `obsidian` commands from the start of the run until you start it anew. It is not touched otherwise, and the run says so when it took the place over.

For the same reason, runs on one computer under one user go one after the other: a second run that starts takes the place over, and the first ends with 3 and says why.

## Which Obsidian, and how long a run takes

**It works with Obsidian from 1.12.7 on, and is kept working with the newest.** The tests run in a real Obsidian with the oldest version, one between and the latest, on every change and once a week. A version is not dropped to make a change easier. Which versions were tried on which kind of computer, and what the runner uses that Obsidian does not promise, is in [COMPATIBILITY.md](COMPATIBILITY.md).

`--obsidian-version` takes any version from 1.12.7 on that Obsidian has published for your kind of computer: see [its releases](https://github.com/obsidianmd/obsidian-releases/releases). The first run with a version fetches it into `.owpr` in your home folder, and later runs take it from there. The folder holds nothing that cannot be fetched again: delete it, or a version in it, whenever you like. Which version is the newest is asked of GitHub at most every ten minutes.

Measured with a function that takes a fifth of a second, with Obsidian in the cache:

| | Start Obsidian, open the vault, trust it, turn the plugin on | The whole run |
| --- | --- | --- |
| macOS (a laptop) | 1.2 s | 1.9 s |
| Linux on x64 (a build server of GitHub) | 1.7 to 3.3 s | 3.6 to 5 s |
| Linux on arm64 (a tablet) | 1.4 to 2.5 s | 1.7 to 2.9 s |

Most of the rest is Obsidian ending once it is asked to. Obsidian 1.12.7 on the build servers of GitHub does not end when asked, and is ended after five seconds.

**The window.** On Linux there is no window, and nothing has to be installed for one. On macOS the window of Obsidian opens for the time of the run. A plugin that goes by the size of the window finds a small one where there is no screen. For such a plugin, `OWPR_SCREEN=made` gives Obsidian a screen of 1440 by 900 that is made for the run, which needs `Xvfb` to be installed. `--show`, on a computer with a screen, shows the window as it is.

## On GitHub Actions

```yaml
jobs:
  run:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: somebodil/ow-plugin-runner@main
        with:
          vault: .
          trust: true
          runs: somebodil/vault-to-site vaultToSite.buildSaved
```

| Input | |
| --- | --- |
| `vault` | The folder of the vault. To begin with, the repository. |
| `runs` | What to run, one a line: the plugin and its function, with a space between them |
| `trust` | `true`: needed, as `--trust` |
| `settings` | Settings of plugins for the run, one a line, as `plugin-id=file.json` |
| `obsidian-version` | A version, or `latest` |
| `args` | What the functions are given, as JSON |
| `timeout` | Seconds a function may take |
| `vault-plugins` | `false` to leave the plugins of the vault off |
| `github-token` | For a plugin in a repository that is not public |

The outputs are `result`, what the run gave back as JSON, and `obsidian-version`, the version that ran. Obsidian is kept in the cache of the workflow, by version.

## From code

```ts
import { DEFAULTS, run } from "ow-plugin-runner";

const result = await run(
  { ...DEFAULTS, vault: "notes", trust: true, runs: [{ plugin: "./my-plugin", fn: "myPlugin.export" }] },
  { say: console.error, obsidian: () => {}, fetch, env: process.env },
);
console.log(result.ok, result.calls[0]?.result);
```

For each function the result says whether it was done (`ok`), what it gave back (`result`) or why it failed (`error`), and how long it took (`millis`).

## For authors of plugins

A plugin is run by owpr through a function it puts on the window of Obsidian. The function does the work, and the promise it gives back says when the work is done and how it went. owpr only calls it: the plugin does not have to know of owpr.

```ts
export default class MyPlugin extends Plugin {
  async onload() {
    window.myPlugin = { export: (args) => this.export(args ?? {}) };
    this.addCommand({ id: "export", name: "Export", callback: () => void this.export({}) });
  }

  onunload() {
    delete window.myPlugin;
  }

  /** Resolves with what came of it when the export is done, and throws when it could not be done */
  async export(args: Record<string, unknown>): Promise<{ files: number }> {
    // ...
  }
}

declare global {
  interface Window {
    myPlugin?: { export(args?: Record<string, unknown>): Promise<{ files: number }> };
  }
}
```

```sh
owpr --vault notes --trust --run owner/my-plugin myPlugin.export --arg to=out
```

| | |
| --- | --- |
| **Where** | On the window, under a name of the plugin's own. Put it there in `onload`, and take it away in `onunload`. |
| **What it is given** | One object: what the run was given with `--arg` and `--args-file`. Nothing, when the run was given nothing. |
| **When it is done** | When the promise it gives back is kept. The run waits for it, up to `--timeout`. |
| **What comes of it** | What the promise is kept with, which has to be something that can be written as JSON. It is printed, and is `result` in the result of the run. |
| **When it fails** | When it throws, or its promise is broken. The message of the error is printed, and the run ends with 1. |

What makes a function good to run with nobody there:

- **It waits for what it needs.** owpr calls it as soon as it is on the window: Obsidian may not have read every note yet. Wait for `app.workspace.onLayoutReady`, and for `app.metadataCache` where the notes matter.
- **It asks nothing.** No window to confirm in. What a person would choose there is read from settings, or from what the function is given.
- **It fails out loud.** An error that is only shown as a notice is not seen by the run: throw it.
- **People can use it too.** A command, a button, or another plugin can call the same function.

## What it rests on

- **The command line of Obsidian.** Obsidian made `obsidian-cli` for scripts and automation, and brings it from its installer 1.12.7 on. A run uses five of its commands: `version` (whether Obsidian is ready), `vault` (which vault it has open), `plugins:restrict off` (the vault is trusted), `plugin:enable` (a plugin is turned on), and `eval`, which runs code in Obsidian. owpr gives `eval` the call of the function you named, a look whether that function is there, and a mark of its own on the window to see when Obsidian has loaded the vault anew after it was trusted. Nothing of Obsidian is read or changed through it.
- **Nothing else of Obsidian.** No port for developer tools, no object of Obsidian's own, nothing of its page. Obsidian is started as it is, with switches that its browser documents for everyone who starts it, and with a profile of its own in which its command line is turned on.
- **The licence of Obsidian** lets you install and run it "on machines operated by or for you". A run on your own vault, on your computer or on a build server working for you, is that. owpr does not change Obsidian, look inside it, or pass it on: Obsidian is fetched on each computer from where Obsidian publishes it, and is in no package or image of this project. It does not let you run Obsidian as a service for others.
- **A community plugin that is named by its id** is looked up in the list Obsidian itself reads, which is kept on GitHub by the makers of Obsidian. Where that list cannot be reached, the plugin is named by its repository.

What of this Obsidian does not promise to keep, and what happens without it, is in [COMPATIBILITY.md](COMPATIBILITY.md).

### What a new Obsidian can break

owpr needs Obsidian 1.12.7 or later from 0.5.0 on: the first installer that brings `obsidian-cli`. Up to 0.4.1 it needed 1.6.7 or later, and drove Obsidian through the port of its developer tools.

Where one of these breaks, the run ends with a number that is not 0 and says why: it does not wait without end, and it does not say that it went well. A plugin it runs is not touched: only a run through owpr stops. Every run of the tests uses all of them, with the latest Obsidian every week.

| What | Promised by Obsidian | Obsidian | Risk with a new Obsidian | When it breaks |
| --- | --- | --- | --- | --- |
| The commands of `obsidian-cli`: `version`, `vault info=path`, `plugins:restrict`, `plugin:enable` and `eval` | Yes: Obsidian made them for scripts | 1.12.7 or later | Low | The run ends, and says what Obsidian wrote |
| How what they write is read: an error as `Error: ...`, and what `eval` gives back after `=>` | No | 1.12.7 or later | Medium | The run ends, and says what Obsidian wrote |
| In `obsidian.json` of the profile: `"cli": true`, which the switch "Command line interface" writes, the list of vaults, and `"updateDisabled": true` | No | 1.12.7 or later | Medium | Obsidian does not listen for its command line, or shows its list of vaults: the run ends with 3 |
| Where Obsidian listens for its command line: `.obsidian-cli.sock` in the home folder on macOS, and in `XDG_RUNTIME_DIR` on Linux, or in the home folder where that is not set | No | 1.12.7 or later | Medium | The run ends with 3, and says where it looked |
| That `plugins:restrict` answers `off` for a vault that is trusted already, and that trusting a vault loads its page anew | No | 1.12.7 or later | Medium | The run ends with 3 after two minutes, and says so |
| Switches of the browser Obsidian is built on: `--user-data-dir`, `--no-first-run`, on Linux `--no-sandbox`, `--disable-gpu`, `--disable-dev-shm-usage` and `--ozone-platform=headless`, and a few more | No: the browser documents them | 1.12.7 or later | Medium: when Obsidian takes a new Electron | Obsidian does not start: the run ends with 3 and what Obsidian wrote |
| The names of the files Obsidian publishes, and where its program is in them: `obsidian-<version>.tar.gz`, `obsidian-<version>-arm64.tar.gz`, `Obsidian-<version>.dmg`, `Contents/MacOS/Obsidian` | No | 1.12.7 or later, as published for Linux (x64, arm64) and macOS | Low to medium | That version cannot be fetched: the run ends with 3. `--obsidian-app` uses one that is installed |
| That `obsidian-cli` lies next to the program of Obsidian | No | From the installer 1.12.7 on | Low | The run ends with 2, and says that this Obsidian has no command line |
| The settings folder of a vault, and `community-plugins.json` in it | No | 1.12.7 or later | Low | Kept before a run and put back after it, whatever it holds |

## What was tried

- **On macOS** with Obsidian 1.15.1 and 1.12.7: a function that gives back a result, one that fails, one that never ends, one that gives back nothing or something that cannot be written as JSON, a run that is stopped, a vault with settings and plugins of its own, settings for a plugin, a function name that is not there, and a site built through vault-to-site.
- **On Linux on x64,** on the build servers of GitHub, with Obsidian 1.15.1, 1.13.7 and 1.12.7: the same, with a screen made for the run and with none, once without `XDG_RUNTIME_DIR`, and through the action.
- **On Linux on arm64,** on a tablet, with Obsidian 1.15.1 and 1.12.7: the same, with no screen, and once without `XDG_RUNTIME_DIR`.
- **Not tried:** Windows, which it does not run on.

## From 0.4 to 0.5

0.5 talks to Obsidian only through its command line. With that:

- **Gone:** `--plugin`, `--command`, `--eval`, `--wait`, `owpr commands`, and `window.owpr`. A run calls a function a plugin offers, named with `--run <plugin> <function>`, and the plugin says when it is done by the promise it gives back.
- **New:** `--trust`, which a run needs.
- **Obsidian 1.12.7 or newer.** Older versions have no command line.
- **On GitHub Actions** the inputs `plugins` and `commands` are now `runs`, and `trust` is needed.

## Its first name

Up to 0.3.0 this was the package `obsidian-cmd-runner`. With the name, these changed: the package is `ow-plugin-runner`, and the program is `owpr`; Obsidian is kept in `.owpr` in your home folder, and `.obsidian-cmd` there can be deleted; the environment names `OWPR_CACHE` and `OWPR_SCREEN`. On GitHub Actions, `somebodil/ow-plugin-runner` is the action.

## Development

```sh
npm install
npm run check   # types and the tests that need no Obsidian
npm run e2e     # the tests in a real Obsidian: OBSIDIAN_VERSION=1.14.5 or OBSIDIAN_APP=/Applications/Obsidian.app
```

The program is TypeScript that Node.js runs as it is, so there is nothing to build while working on it. The JavaScript that the package holds is built when it is packed or installed.

## License

MIT
