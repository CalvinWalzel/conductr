# Conductr

A [Herdr](https://herdr.dev) layout and mods for working with coding agents in git worktrees, in the
style of Conductor: spaces grouped by status in the sidebar, Claude Code as a chat or a terminal, a
PR status bar with CI checks, and Files and Source Control in the right panel.

## Install

Install Herdr and start it once. Then run:

```sh
curl -fsSL https://raw.githubusercontent.com/CalvinWalzel/conductr/main/install.sh | sh
```

The script adds the `conductr` layout and the `conductr-*` mods to Herdr's folder,
`~/.config/herdr-app`, and switches Herdr to the Conductr layout. It never overwrites a file that is
already there, and it leaves your keys, settings and other mods alone.

On the first start, a setup dialog checks the programs Conductr uses (`git`, `gh`, `jq`, `python3`,
`claude`, and `codex` if you use it). It asks before it changes anything outside Herdr:

- **Resume hooks.** A SessionStart and SessionEnd hook in `~/.claude/settings.json` and
  `~/.codex/hooks.json` label each agent's terminal, so its session comes back after a reboot.
- **`restore_screen`.** herdr-core shows a terminal's last screen after a reboot.

It also asks for your branch prefix and the prompt that Create PR sends. Settings opens it again.

## Idle sessions

With the resume hooks, a Claude Code session that sits idle in a hidden tab for 30 minutes stops, to
free its memory. It resumes when you open its tab. Settings changes the time, and 0 turns this off.
A session with an unsent draft or a running background command does not stop. After a reboot, a
session also resumes only when you open its tab. To hibernate a session at once, right-click its tab
in the sidebar. With a draft or a background command, Conductr asks first, because hibernation loses both.

Claude Code updates itself, but a running session keeps its old version. While such sessions run, a
Claude button shows next to Settings. It restarts the ones that are not busy on the new version.

## Updates

Herdr checks for a new release every hour. When one exists, a blue button shows next to Settings.
It opens the changelog of every release you don't have yet, and Update installs it. Herdr reloads the
changed mods at once. Conductr settings, Changelog has a button that checks now. To update by hand,
run the install command again.

## Change it

Conductr's files in `~/.config/herdr-app` are a git checkout, but its `.git` folder is not there.
Herdr's folder holds much more than Conductr, and it may already be a git repo of your own. So the
history lives in `~/.local/share/conductr.git`, and you point git at it with `--git-dir`:

```sh
alias conductr='git --git-dir="$HOME/.local/share/conductr.git"'
conductr status
conductr commit -am "..."
```

Herdr refuses an import from outside a mod's folder. So the JavaScript sources are in `src/<mod>/`,
files that several mods use are in `src/shared/`, and [esbuild](https://esbuild.github.io) bundles
them into each `mods/<mod>/main.js`. The bundles are committed, so an install needs no build.

```sh
./build.sh           # build the bundles that changed
./build.sh --watch   # build again whenever a source is saved
./build.sh --check   # fail if a bundle does not match its sources; run it before a commit
```

Change the files in `src/`, never a `mods/<mod>/main.js`: the build stops at a bundle that was edited
by hand. Icons, scripts and `mod.json` stay in `mods/<mod>/`. Herdr reloads a mod as soon as its
bundle changes. `herdr-app check mods/<mod>` checks a mod, and `node src/<mod>/<name>.check.mjs`
checks one module.

## Remove it

```sh
cd ~/.config/herdr-app && rm -rf mods/conductr-* layouts/conductr.json install.sh build.sh src .build README.md changelog .gitignore
rm -rf ~/.local/share/conductr.git
```

Then pick another layout with `ctrl-shift-l`.

## Release

Commits on `main` reach nobody until you release them. A release is an annotated `v*` tag and its
notes in `changelog/<version>.md`. The notes are markdown: a short text, then the list of changes.
An image on a line of its own, like `![The new header](media/header.png)`, shows in the update
dialog; put the file in `changelog/media/`. The tag's date shows next to the version.

```sh
# Write changelog/0.2.0.md, then:
conductr add changelog && conductr commit -am "Release 0.2.0"
conductr tag -a v0.2.0 -m "Conductr 0.2.0" && conductr push --follow-tags
```
