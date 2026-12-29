# Changelog

## 0.8.0 (2026-12-29)

### Added

- Chrome and Edge extensions can use gg-login. You approve one extension by its id, `chrome-extension://<id>`, never extensions in general ([#5](https://github.com/corridor/gg-login/pull/5)).
- `ask()` works with Claude Code too, and so does `warm('claude')`. Each question gets a Claude Code of its own, and the next one is started ahead. `health().can` lists `ask_claude`.
- `ask()` can search the web with `web: true`, in Claude Code and Codex. It's off by default. `health().can` lists `ask_web`.
- `ask()` takes `timeout_s`, up to an hour. The default stays 90 seconds, or 300 with `web`.
- `gg-login/panel`: a ready-made panel that shows the user the command to run, then lets them pick a CLI and a model. It works in web pages and extensions.
- `gg-login/extension`: `ask()` with what the user picked, and `serveContentScripts()`, which lets an extension's content scripts ask through its background with `ggLogin.ask()`.
- An example extension in `examples/chrome-extension`, and [step-by-step instructions](https://corridor.github.io/gg-login/).

### Fixed

- A call from an extension's background no longer ends when Chrome stops the background after 30 quiet seconds.

### Security

- A browser extension can't pass as a program on the same computer to get in without approval ([#5](https://github.com/corridor/gg-login/pull/5)).

## 0.7.0 (2026-12-27)

- `read_only` runs: the CLI can read its folder but not change it. Claude Code gets only its reading tools and no shell, and Codex its read-only sandbox.
- `edits` on a follow-up: what changed in your app since the last turn goes into the folder first, and the conversation goes on.
- `health().can` lists `edits` and `read_only`.

## 0.6.0 (2026-12-25)

- `ask()`: ask a model directly, with pictures. Codex stays open between calls and is locked down, with only a tool of your own.
- `warm()`, and `login()` for programs on the same computer.
- `health()` gives `signed_in` and `can`.

## 0.5.0 (2026-12-23)

- `repo` on a run: work in a whole GitHub repository at one commit. `deleted` names paths to remove first. This needs git on the user's computer.
- `changes(workspace)` gives what differs from that commit afterwards.
- A repository's own `.claude`, `.codex` and `.mcp.json` are left out, because they could run programs on the user's computer.

## 0.4.0 (2026-12-22)

- `health()` lists the models each CLI offers, with its default first.
- A CLI that is installed or updated while gg-login runs shows up without a restart.

## 0.3.0 (2026-12-22)

- gg-login is on npm: start it with `npx -y gg-login@latest --allow <site>`, and install the client with `npm install gg-login`. The curl download and `DOWNLOAD_URL` are gone.
