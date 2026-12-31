// The Mac app: starts gg-login, and shows its approvals, apps and activity in one small window.
import { execFile, spawn } from 'node:child_process';
import { homedir, userInfo } from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, ipcMain, Menu, nativeImage, shell, Tray, utilityProcess } from 'electron';

const here = import.meta.dirname;
const engineFile = app.isPackaged ? path.join(process.resourcesPath, 'engine/bin/gg-login.mjs') : path.join(here, '../bin/gg-login.mjs');
const MAX_ACTIVITIES = 100;
const MAX_TEXT = 200_000;

// What the makers of the CLIs publish for a computer without Node.js. Each runs only when the user clicks Install.
const INSTALLER = { claude: 'https://claude.ai/install.sh', codex: 'https://chatgpt.com/codex/install.sh' };

let engine = null;
let window = null;
let tray = null;
let quitting = false;
let open = null; // the activity the window shows whole

// Questions and answers are only ever here, in memory: they are gone when the app quits.
const activities = new Map();
const state = { status: 'starting', apps: [], asking: [], clis: null, busy: {}, problem: {} };

// ── gg-login itself ─────────────────────────────────────────────────────────────────────────────────────────────

/** The folders the user's own terminal finds programs in: an app started from Finder doesn't get them. */
function terminalPath() {
  const home = homedir();
  const usual = [`${home}/.local/bin`, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  return new Promise((resolve) => {
    const mark = '__gg_login__';
    // $PATH inside marks, because a shell's start-up files may print things of their own
    execFile(userInfo().shell || '/bin/zsh', ['-ilc', `/usr/bin/printenv PATH | /usr/bin/sed 's/^/${mark}/'`], { timeout: 5000 }, (_, out = '') => {
      const line = out.split('\n').find((l) => l.startsWith(mark)) ?? '';
      const own = line.slice(mark.length).split(':').filter((p) => p.startsWith('/'));
      resolve([...new Set([...own, ...usual])].join(':'));
    });
  });
}

const tell = (type, more) => engine?.postMessage({ type, ...more });

const heard = {
  ready: () => (state.status = 'on'),
  failed: ({ busy }) => (state.status = busy ? 'busy' : 'failed'),
  apps: ({ apps }) => (state.apps = apps),
  clis: ({ clis }) => (state.clis = clis),
  asking({ asking }) {
    const more = asking.some((a) => !state.asking.some((b) => b.id === a.id));
    state.asking = asking;
    if (more) show();
  },
  loggedIn({ cli, ok }) {
    delete state.busy[cli];
    if (ok) delete state.problem[cli];
    else state.problem[cli] = 'Sign-in didn’t finish. Try again.';
  },
  started({ id, origin, cli, model, question, at }) {
    activities.set(id, { id, origin, cli, model, question: question.slice(0, MAX_TEXT), answer: '', at, ended: null, error: null, message: '' });
    for (const old of activities.values()) {
      if (activities.size <= MAX_ACTIVITIES) break;
      if (old.ended) activities.delete(old.id);
    }
  },
  said({ id, text }) {
    const a = activities.get(id);
    if (a && a.answer.length < MAX_TEXT) a.answer = (a.answer + text).slice(0, MAX_TEXT);
  },
  again({ id }) {
    const a = activities.get(id);
    if (a) a.answer = '';
  },
  ended({ id, error, message, at }) {
    const a = activities.get(id);
    if (a) Object.assign(a, { ended: at, error, message });
  },
};

async function startEngine() {
  engine?.kill();
  engine = null;
  state.status = 'starting';
  update();
  const PATH = await terminalPath();
  if (quitting) return;
  const mine = utilityProcess.fork(engineFile, [], { env: { ...process.env, PATH, GG_LOGIN_APP: '1' }, stdio: app.isPackaged ? 'ignore' : 'inherit', serviceName: 'gg-login' });
  engine = mine;
  mine.on('message', (message) => {
    if (engine !== mine || !Object.hasOwn(heard, message?.type)) return;
    heard[message.type](message);
    update();
  });
  mine.on('exit', () => {
    if (quitting) return app.quit();
    if (engine !== mine) return;
    engine = null;
    state.status = 'failed';
    state.asking = [];
    for (const a of activities.values()) if (!a.ended) Object.assign(a, { ended: Date.now(), error: 'stopped' });
    update();
  });
}

/** Runs the maker's own installer, then looks for the CLI again. */
function install(cli) {
  state.busy[cli] = 'install';
  delete state.problem[cli];
  const child = spawn('/bin/bash', ['-c', 'set -o pipefail; /usr/bin/curl -fsSL "$1" | /bin/bash', 'install', INSTALLER[cli]], {
    cwd: homedir(),
    env: { ...process.env, CODEX_NON_INTERACTIVE: 'true' },
    stdio: 'ignore',
  });
  const done = (ok) => {
    if (!state.busy[cli]) return;
    delete state.busy[cli];
    if (!ok) state.problem[cli] = 'It couldn’t be installed. Check your internet connection and try again.';
    tell('look');
    update();
  };
  child.on('error', () => done(false));
  child.on('close', (code) => done(code === 0));
}

// ── the window ──────────────────────────────────────────────────────────────────────────────────────────────────

let timer = null;
/** Sends the window what changed, at most ten times a second. */
function update() {
  timer ??= setTimeout(() => {
    timer = null;
    if (!window || window.isDestroyed()) return;
    const list = [...activities.values()].reverse().map(({ question, answer, message, ...a }) => a);
    window.webContents.send('state', { ...state, activities: list, open: activities.get(open) ?? null });
  }, 100);
}

function show() {
  if (!window) {
    window = new BrowserWindow({
      width: 420,
      height: 620,
      minWidth: 380,
      minHeight: 520,
      maxWidth: 560,
      show: false,
      title: 'gg-login',
      titleBarStyle: 'hiddenInset',
      fullscreenable: false,
      webPreferences: { preload: path.join(here, 'preload.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.once('ready-to-show', () => (window?.show(), app.focus({ steal: true })));
    window.on('focus', () => tell('look'));
    window.on('close', (event) => {
      if (quitting) return;
      event.preventDefault(); // it goes on in the menu bar
      window.hide();
      app.dock.hide();
    });
    window.loadFile(path.join(here, 'window/index.html'));
  } else {
    window.show();
    app.focus({ steal: true });
  }
  app.dock.show();
  update();
}

const known = (cli) => Object.hasOwn(INSTALLER, cli);
const actions = {
  loaded: () => update(),
  answer: ({ id, allow }) => tell('answer', { id: String(id), allow: allow === true }),
  switch: ({ origin, on }) => tell('switch', { origin: String(origin), on: on === true }),
  remove: ({ origin }) => tell('remove', { origin: String(origin) }),
  stop: ({ id }) => tell('stop', { id }),
  open: ({ id }) => (open = id ?? null),
  restart: () => startEngine(),
  login({ cli }) {
    if (!known(cli) || state.busy[cli]) return;
    state.busy[cli] = 'login';
    delete state.problem[cli];
    tell('login', { cli });
  },
  install({ cli }) {
    if (known(cli) && !state.busy[cli]) install(cli);
  },
};
ipcMain.on('do', (event, type, more) => {
  if (event.sender !== window?.webContents || !Object.hasOwn(actions, type)) return;
  actions[type](more ?? {});
  update();
});

// ── the app ─────────────────────────────────────────────────────────────────────────────────────────────────────

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', show);
  app.on('activate', show);
  app.on('open-url', (event) => (event.preventDefault(), app.whenReady().then(show))); // gg-login://open, from a site's button
  app.on('window-all-closed', () => {});
  app.on('before-quit', (event) => {
    quitting = true;
    if (!engine) return;
    // it stops what it is running first, then the app goes too
    event.preventDefault();
    const mine = engine;
    engine = null;
    mine.once('exit', () => app.quit());
    mine.postMessage({ type: 'quit' });
    setTimeout(() => mine.kill(), 3000);
  });

  app.whenReady().then(begin); // not awaited here: Electron is only ready once this file has run
}

function begin() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { label: 'gg-login', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'quit' }] },
      { role: 'editMenu' },
      { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'close' }] },
      { label: 'Help', submenu: [{ label: 'gg-login website', click: () => shell.openExternal('https://corridor.github.io/gg-login/') }] },
    ]),
  );
  const icon = nativeImage.createFromPath(path.join(here, 'icons/menuTemplate.png'));
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip('gg-login');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open gg-login', click: show },
      { type: 'separator' },
      { label: 'Quit gg-login', click: () => app.quit() },
    ]),
  );
  show();
  startEngine();
}
