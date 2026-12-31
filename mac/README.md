# The Mac app

A small window around gg-login, for people who don't use a terminal: allow an app, see what it does, switch it off.

- `main.js` starts `../bin/gg-login.mjs` as a process of its own and keeps what the window shows. The two talk over the private channel between them ([bin/app.mjs](../bin/app.mjs)), so no site or program can reach the app's controls.
- `window/` draws it. `preload.cjs` holds the only two things the window can do.
- Questions and answers are never written to disk by the app. Apps that are switched off, and the names of extensions, are in `~/.gg-login/apps.json`.

To try it, run `npm install` and `npm start` here. To build `dist/gg-login.dmg` without a signing certificate:

```sh
npm run build -- -c.mac.identity=- -c.mac.hardenedRuntime=false
```

A `.dmg` built like that only opens on the Mac that built it, or after allowing it in System Settings. The [release workflow](../.github/workflows/mac_release.yml) makes the signed one.
