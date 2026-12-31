# Changelog

## Unreleased

- **A Mac app**, for people who don't use a terminal. It installs from a `.dmg` and needs no Node.js. It asks before a new site or extension gets in, lists the ones you allowed with a switch for each, and shows what they ask and the answers as they come. It can install Claude Code and Codex, and sign you in to them ([#3](https://github.com/corridor/gg-login/issues/3), [#6](https://github.com/corridor/gg-login/issues/6)).
- On a Mac, the connect panel offers the app first, and the terminal command after it.
- `health()` has `app: true` when the Mac app answers.
- An extension's own name is sent when it signs in, so the app can show it.

## 0.9.0 (2026-12-29)

- **Asking takes one line.** `panel.ask()` in a web page, and `ask()` and `ggLogin.ask()` in an extension, take a text and resolve with the whole answer, from whichever AI the user connected. `onText` gives the answer so far.
- In an extension, asking opens a page to connect on when the user isn't connected, and goes on once they are.
- `gg-login/extension/connect.html` is that page, ready to be your extension's popup.
- **Changed:** `ask()` from `gg-login/extension`, and `ggLogin.ask()`, used to resolve with `{ error, message }` and give the text in events. They now resolve with the text and throw an `Error` with a `code`. `createClient().ask()` is as it was.
- After the user disconnects, an extension's questions no longer go to the first CLI found.
- The connect panel is now a **Continue with Claude** button, and one for ChatGPT. It has the services' own logos. A click copies the start command and says what to do with it; while gg-login is running, one click connects. From an extension's popup the steps open in a tab, because Chrome closes a popup when the user goes to the terminal.
- The panel asks gg-login nothing until the user clicks, and has a way to disconnect.
- Its colors follow the page it is on, not only the computer's dark mode.
- `connectPanel()` takes `clis`, to offer only one of them.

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

### Changed

- **A site or extension now proves who it is with a key, not just its address.** Update the client to 0.8.0 together with gg-login: an older client can't connect to gg-login 0.8.0. The 0.8.0 client still works with an older gg-login.
- Sites approved for good before 0.8.0 are asked about once more, because they have no key yet.
- `client.startCommand()` gives the start command with the key in it, and `client.code()` the code to compare when gg-login asks in the terminal. `startCommand()` without a client still works, but then gg-login has to ask.
- A program using `createClient({ local: true })` shows a token from a file only the user can read. Programs with an older client need to update.

### Security

- Another browser extension could rewrite the `Origin` header of its requests, and a program could write any, to pass as a site you approved. Neither works any more, because they don't have the site's key ([#4](https://github.com/corridor/gg-login/issues/4)). This affects 0.3.0 to 0.7.0.
- Another user of the same computer could use gg-login as a local program. That now needs the token.
- When a call was ended because the CLI used something it shouldn't, text that arrived in the same moment could still be passed on. Now nothing is.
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
