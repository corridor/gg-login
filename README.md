# gg-login

Let your web app run **Claude Code** and **Codex** on your users' own computers, with the CLIs they're already signed in to. Model usage goes to each user's own subscription. Your servers never see their CLI credentials. gg-login has no dependencies.

```
your web app ──fetch──▶ gg-login on 127.0.0.1:5180 ──▶ claude / codex (the user's own sign-in)
```

**[Step-by-step instructions](https://corridor.github.io/gg-login/)** for a web app and for a Chrome extension.

It started as the local runner for [GG Skills](https://ggskills.genguardx.ai). Any site can use it.

## For your users

### On a Mac, with the app

From the release after 0.9.0, download [gg-login.dmg](https://github.com/corridor/gg-login/releases/latest/download/gg-login.dmg), drag gg-login to Applications and open it. It needs no terminal and no Node.js, and helps you install and sign in to Claude Code or Codex. A new site or extension asks in its window. There you also see each app you allowed, switch it off or remove it, and see what it asks and what it is told. Closing the window leaves gg-login in the menu bar.

What your apps ask is kept in memory only, for as long as the app is open. [mac/](mac) has the source.

### With a terminal

1. Install and sign in to [Claude Code](https://code.claude.com/docs) (`claude`) or the Codex CLI (`codex`), or both.
2. Start gg-login with the command your app shows, and keep it running. It looks like this:

   ```sh
   npx -y gg-login@latest --allow https://your-app.example.com#3f9a0c51d27be8466b1f0e9dc2a87754
   ```

   What follows the `#` is the site's key in that browser (see [How a site proves who it is](#how-a-site-proves-who-it-is)).

   From a clone of this repository, run `node bin/gg-login.mjs`.

   Without `--allow`, or without the key, a site asks in the terminal the first time it connects. Check that the site shows the same code as the terminal, then answer `y` to allow it for good, `o` to allow it until gg-login stops, or `N` to refuse. To see the sites you approved, run `npx gg-login --list`. To remove one, run `npx gg-login --revoke <origin>`.
3. If the browser asks to allow access to devices on your local network, allow it.

Requires Node.js 18 or later.

## For your app

```sh
npm install gg-login
```

`gg.startCommand()` gives your users the `npx` command above.

```js
import { createClient } from 'gg-login/client';

const gg = createClient(); // http://127.0.0.1:5180

const health = await gg.health(); // null while gg-login isn't running
if (!health) show(`Run this in a terminal: ${await gg.startCommand()}`);
else if (!health.allowed) show(`Approve this site in the gg-login terminal. Its code is ${await gg.code()}`);
else {
  const models = health.clis.claude.models ?? []; // what this user can run right now
  if (!models.length) return show('Install or update Claude Code');
  const exit = await gg.run(
    { workspace: 'chat-123', cli: 'claude', model: models[0].id, prompt: 'Write hello.py' },
    { onLine: (line) => console.log(JSON.parse(line)) }, // the CLI's own JSON stream
  );
  for (const f of await gg.files('chat-123')) upload(f.path, await gg.file('chat-123', f.path));
}
```

Check `health()` every couple of seconds until it says `allowed`. Each call from a site that isn't approved yet asks the user once.

### A ready-made panel

`connectPanel()` shows your users a **Continue with Claude** button, and one for ChatGPT, which runs Codex. The first time, a click copies the start command and shows them what to do with it. While gg-login is running, one click is enough. It works in a web page and in an extension. To offer only one, pass `clis: ['claude']`.

```js
import { connectPanel } from 'gg-login/panel';

const panel = connectPanel(document.querySelector('#gg-login'), {
  onChange: ({ connected }) => (askButton.disabled = !connected),
});
// later
const answer = await panel.ask('Write a haiku about the sea.');
```

`panel.ask()` uses the AI and model the user picked, and resolves with the whole answer. It throws an `Error` with a `code`, and a `message` you can show. The question is a text, or the fields of [`ask()`](#asking-a-model-directly) without `cli` and `model`. Pass `onText` to show the answer so far, `signal` to stop, and `onEvent` for everything else. From version 0.9.0.

Set `--gg-text`, `--gg-muted`, `--gg-border`, `--gg-control`, `--gg-hover`, `--gg-accent` and `--gg-on-accent` on the element to change its colors, and `--gg-font` for its font. Call `panel.stop()` when you remove it.

### Models

For each CLI it finds, `health()` gives the models that CLI offers this user, as `{ id, label, description }` with its default first. The list comes from the CLI itself, so it depends on the installed version and the user's plan, and your app doesn't need one of its own. Asking for it uses none of the plan. gg-login looks again every so often while your page is checking, so a CLI that is installed or updated meanwhile shows up without a restart. `models` is empty when the CLI didn't answer.

### A run

| Field         | Default  | Purpose                                                                            |
| ------------- | -------- | ---------------------------------------------------------------------------------- |
| `workspace`   | required | Your id for the run's folder: letters, digits, dashes                              |
| `cli`         | required | `claude` or `codex`                                                                |
| `model`       | required | A model's `id` from `health()`, passed to the CLI's `--model` / `-m`               |
| `prompt`      | required | Sent on stdin, never on the command line                                           |
| `resume`      |          | The CLI's session id from an earlier turn. Continues it in the same folder         |
| `files`       |          | `{ path: base64 }` to put in the folder before the first turn                      |
| `repo`        |          | `{ url, commit }`: a public GitHub repository to check out in the folder first, whole, at that commit. Needs git |
| `deleted`     |          | Paths to delete from the folder before the first turn                              |
| `edits`       |          | With `resume`: `{ files, deleted }`, what changed in your app since the last turn. The folder gets it first, and the conversation goes on. From 0.7.0, when `health().can` includes `'edits'` |
| `skills`      |          | `[{ name, files }]`, installed as project skills (`.claude/skills`, `.agents/skills`) |
| `web`         | `false`  | Allow web search and fetch                                                         |
| `read_only`   | `false`  | The CLI can read the folder but not change it. Not with `web`. From 0.7.0, when `health().can` includes `'read_only'` |
| `user_config` | `false`  | Load the user's own CLI settings, hooks and MCP servers                            |
| `hide_path`   | `true`   | Show the folder's real path as `/workspace`, so the user's name doesn't leak       |
| `timeout_s`   | `3600`   | Stop after this many seconds (an hour at most)                                     |

`run()` passes each line of the CLI's JSON output (`stream-json` for Claude Code, `--json` for Codex) to `onLine`. It resolves with `{ exit_code, error, version, message }`. `error` is `null` on success. Otherwise it's one of `cli_missing`, `workspace_gone`, `timeout`, `stopped`, `failed`, `not_allowed` or `busy`, and `message` carries the CLI's own error text when it gave one, such as a usage limit or an expired sign-in. Aborting the `signal` stops the CLI.

### Working in a repository

Give a run a `repo` and the CLI works in the whole repository. gg-login downloads it from GitHub once and keeps it for a week, so later runs start in seconds. `files` and `deleted` then make the changes your app already has. Afterwards `gg.changes(workspace)` gives what differs from the commit, however big the repository is: `{ files: { path: base64 }, deleted: [path] }`, without what its `.gitignore` leaves out.

The repository's own `.claude`, `.codex` and `.mcp.json` are left out, because they could run hooks and programs on the user's computer. Links in the repository are written as plain files.

### Asking a model directly

`run()` starts an agent. When your app only needs an answer, about a screenshot for example, use `ask()`: a CLI is kept ready between calls, so they skip most of its start-up, and pictures go straight to the model without touching the disk.

```js
const exit = await gg.ask(
  {
    cli: 'codex', // or 'claude', from version 0.8.0
    model: 'gpt-6.1-terra', // leave it out for the CLI's own default
    system: 'Answer in one line.',
    prompt: 'Where is the Save button?',
    images: [{ type: 'image/jpeg', data: base64 }],
    effort: 'low',
    web: false, // true lets it search the web
    timeout_s: 90, // the default, or 300 with web
  },
  { onEvent: (e) => e.type === 'text' && show(e.text) },
);
```

The events are `text`, `call`, `usage` and `retry` (the CLI starts its reply again, so drop the text so far). Give a `tool` (`{ name, description, input, reply }`, where `input` is a JSON Schema) and the model can call it. Each call comes back as `{ type: 'call', arguments }`, and `reply` is what the model is told. `gg.warm(cli)` gets that CLI ready before the first call.

Codex stays open for all calls. An open Claude Code is a single conversation, so each call gets its own, and the next one is started ahead. One that gets no call for five minutes is stopped.

Here the model has no shell, files, browser or MCP servers, only your tool and, with `web: true`, web search and fetch. Leave `web` off unless you need it: a prompt with text from a page you don't trust could make the model put other parts of the prompt in a search. When an app needs the model to work on files or run commands, use `run()`. `error` is `unsafe` when the CLI can't be locked down that far or tries anything else, and `signed_out` when it needs a sign-in. `health().can` includes `'ask'` from version 0.6.0, and `'ask_claude'` and `'ask_web'` from 0.8.0.

### Browser extensions

A Chrome (or Edge) extension can use gg-login too. Its address is `chrome-extension://<id>`, and you approve that one id, never extensions in general. `gg.startCommand()`, or the panel, gives the command with the id and the key in it.

Make the calls from the extension's background service worker (give it `http://127.0.0.1:5180/*` under `host_permissions`), so that the request carries the extension's own origin. Don't make them from a content script on someone else's site: those calls count as that site's, and approving the site would let everything running on it use your subscription.

```js
const answer = await ggLogin.ask('Summarize this page: ' + document.body.innerText);
```

It takes what `panel.ask()` takes. If the user isn't connected, it opens a page where they can connect, brings them back and goes on with the question. With `connect: false` it throws `not_connected` instead.

The package has what an extension needs, as plain files that work without a build step:

| File | Purpose |
| --- | --- |
| `gg-login/panel` | `connectPanel(element)` for the popup, side panel or options page. Its command already names your extension. The choice is kept in `chrome.storage`, which needs the `storage` permission |
| `gg-login/extension` | For the background: `ask()`, and `serveContentScripts()`, which gives it to your content scripts |
| `gg-login/extension/connect.html` | The page to connect on. `ask()` opens it, and you can make it your `default_popup`. If a bundler leaves it out, `ask()` opens your own popup, which then needs the panel |
| `gg-login/extension/content.js` | List it before your own content script. It adds `ggLogin.ask()` and `ggLogin.health()`, which go through the background. The page can't see them |

During a call the background sends Chrome a sign of life, because Chrome stops a background worker after 30 quiet seconds. [examples/chrome-extension](examples/chrome-extension) is a small extension that uses them.

An unpacked extension's id depends on its folder, so it differs on each computer. To keep one id, put the `key` from the Chrome Web Store's developer dashboard in your manifest.

### Programs on the same computer

A desktop app or local tool can call gg-login too: use `createClient({ local: true })`. It needs no approval: it shows gg-login a token from `~/.gg-login/local-<port>`, a file that only you can read and that changes each time gg-login starts. Before version 0.8.0 no token was needed, so a program with an older client has to update.

Such a program can also call `gg.login()`, which opens Codex's own ChatGPT sign-in in the browser and waits for it. `health().clis.codex.signed_in` says how the user is signed in: `chatgpt`, `api_key` or `none`.

### HTTP API

If you'd rather not use the client: `GET /health`, `POST /run` (JSON body as above, NDJSON stream of `{type:"line",line}` then one `{type:"exit",…}`), `POST /ask` (the same, with its own events), `POST /warm` and `POST /login` (`{"cli":"codex"}`), `GET /files?workspace=`, `GET /file?workspace=&path=`, and `GET /changes?workspace=`. From a browser extension, send the `GET` ones as `POST`, as the client does: Chrome leaves `Origin` off an extension's `GET`s, so gg-login couldn't tell which extension is asking.

Every request needs a header that says who is calling. A site or an extension sends `x-gg-login-session`, which it gets in two steps:

1. `POST /session` with `{}` answers `{ challenge }`.
2. Sign `gg-login\n<your origin>\n127.0.0.1:5180\n<challenge>` with a P-256 key (ECDSA, SHA-256), and send `POST /session` with `{ publicKey, challenge, signature }`, all base64url and the public key raw. The answer is `{ token }`.

The key's fingerprint, for `--allow`, is the first 32 hex digits of the SHA-256 of the raw public key. A program on the same computer sends its token as `x-gg-login-client`. On a `401`, get a new one: gg-login was restarted.

## How it keeps users safe

### How a site proves who it is

A browser says on each request which site it comes from, in the `Origin` header, and a web page can't change that. But another extension can rewrite the header, and any program can write what it likes. So from version 0.8.0 the address isn't enough:

- The client makes a private key in the browser's storage for your site or extension. No code can read it out, not even yours.
- The user approves the address together with the key's fingerprint. The start command contains both, so there's nothing extra to do.
- Before gg-login answers, the client signs a one-time challenge that names the site and this gg-login. What it signs is no use to anyone else.

A key belongs to one browser profile. In another browser, or after clearing the site's data, the user approves the site again. The key needs `https`, `localhost` or an extension; a page on plain `http` can't be approved.

What this can't stop:

- An extension that the user lets change the pages of an approved **site** can act as that site, as it can with everything else there. An approved **extension** doesn't have this problem.
- Different apps you run on the same `localhost` port, one after the other, are one site to the browser and share a key.
- A program that already runs as the user can start `claude` or `codex` by itself.

### And also

- It listens only on `127.0.0.1` and answers only requests addressed to it by that name, which blocks DNS rebinding. It opts in to Chrome's Private Network Access.
- Only sites the user approved can run anything or read files. Others can only see that gg-login is there, which is what lets them ask.
- Each run gets its own folder under the temp directory. Skills are installed there, never in the user's `~/.claude` or `~/.codex`. Folders are deleted after two hours unused.
- The CLI runs in that folder with its own sandbox. Claude Code runs with `acceptEdits` and its Bash sandbox. Codex runs with `--sandbox workspace-write` and never asks for approval. With `read_only`, Claude Code has only its tools for reading files in that folder and no shell, and Codex runs with `--sandbox read-only`. By default both run without the user's own settings, hooks and MCP servers, and without web access.
- An `ask()` runs in a stricter CLI. Codex: no tools but yours and, when the call asks, the web, a read-only sandbox, nothing saved, and none of your API keys in its environment. gg-login checks that every MCP server is off before it sends anything, and won't use a Codex that other users of the computer could replace (macOS and Linux).
- An `ask()` to Claude Code has no tools but yours and, when the call asks, the web, no MCP servers, hooks, skills or settings, saves nothing and works in an empty folder. If it reports another tool, the call ends.
- Claude Code tells the model the email address of the user's Claude account, and gg-login can't turn that off. An app the user approved could ask the model for it.
- Only fixed flags, a checked model name and a checked session id go on the command line.
- At most four runs and four `ask()` calls at once. A run stops when the caller disconnects or after an hour.

## Subscription terms

gg-login exists so that the CLI runs **on the user's own computer, signed in as the user, for the user**. That's how personal Claude and ChatGPT plans are meant to be used. Don't use it to route other people's work through one person's subscription, or to resell access. If your app needs that, use API keys.

## Options

| Flag / env var                  | Default        | Purpose                                         |
| ------------------------------- | -------------- | ----------------------------------------------- |
| `--port`, `GG_LOGIN_PORT`       | `5180`         | Port to listen on                               |
| `--allow`, `GG_LOGIN_ORIGINS`   |                | Sites allowed while it runs, as `<origin>#<key>` (env: comma-separated) |
| `GG_LOGIN_HOME`                 | `~/.gg-login`  | Where approved sites are saved                  |

## Releasing

Bump `version` in `package.json`, put the release date in [CHANGELOG.md](CHANGELOG.md), run `node scripts/changelog.mjs` to update the docs page, merge to `main`, then publish a GitHub release tagged `v<version>`. The [Release workflow](.github/workflows/npm_release.yml) publishes it to npm, and [another](.github/workflows/mac_release.yml) adds the Mac app to the release.

## License

[Apache 2.0](LICENSE).
