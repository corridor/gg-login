#!/usr/bin/env node
// gg-login: lets a web app (or any local program) run the Claude Code and Codex CLIs you are already signed in to,
// on this computer and on your own subscription. It listens on 127.0.0.1 only, answers only the sites you approve,
// and never holds or sends your CLI credentials.
import { createHash } from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { constants, createReadStream, openSync, readFileSync } from 'node:fs';
import { access, lstat, mkdir, open, readFile, readdir, realpath, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { devNull, homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import * as answer from './ask.mjs';
import * as claudeAnswer from './ask-claude.mjs';
import { cleanName, inApp, listen, spoken, tell } from './app.mjs';
import { isExtensionOrigin, normalizeOrigin, parseApproval } from './origin.mjs';
import * as identity from './sessions.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const HELP = `gg-login ${VERSION}: run the Claude Code and Codex CLIs you are signed in to, for the sites you approve.

Usage: gg-login [--allow <origin>]... [--port <n>]
       gg-login --list | --revoke <origin> | --help

  --allow <origin>#<key>
                      Let this site or browser extension use gg-login while it runs. It shows you this
                      command itself: the key is how it proves who it is
  --port <n>          Port to listen on (default 5180, or GG_LOGIN_PORT)
  --list              Show the sites you approved for good
  --revoke <origin>   Forget a site you approved

A site that isn't allowed asks you in this terminal the first time it connects.`;

// ── command line ────────────────────────────────────────────────────────────────────────────────────────────────

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = { allow: [], port: Number(process.env.GG_LOGIN_PORT ?? 5180), list: false, revoke: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) fail(`${a} needs a value`);
      return v;
    };
    const origin = () => {
      const v = value();
      return normalizeOrigin(v) ?? fail(`not a site origin: ${v}`);
    };
    if (a === '--allow') {
      const v = value();
      opts.allow.push(parseApproval(v) ?? fail(`not a site origin: ${v}`));
    }
    else if (a === '--port') opts.port = Number(value());
    else if (a === '--list') opts.list = true;
    else if (a === '--revoke') opts.revoke = origin();
    else if (a === '--help' || a === '-h') opts.help = true;
    else fail(`unknown option ${a}\n\n${HELP}`);
  }
  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) fail('the port must be 1-65535');
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const port = opts.port;

// ── approved sites ──────────────────────────────────────────────────────────────────────────────────────────────

const home = process.env.GG_LOGIN_HOME ?? path.join(homedir(), '.gg-login');
const allowedFile = path.join(home, 'allowed-origins.json');

/** One approval: an address and the key it was approved with. */
const idOf = ({ origin, key }) => `${origin}#${key}`;
const originOf = (id) => id.split('#')[0];

async function loadSaved() {
  try {
    const list = JSON.parse(await readFile(allowedFile, 'utf8'));
    // those from before 0.8.0 have no key, so they are asked about once more
    return Array.isArray(list) ? list.map(parseApproval).filter((a) => a?.key).map(idOf) : [];
  } catch {
    return [];
  }
}

async function save(list) {
  await keep(allowedFile, [...new Set(list)].sort());
}

/** Writes a list whole and then moves it into place, so nobody ever reads half of it. */
async function keep(file, data) {
  await mkdir(home, { recursive: true });
  const part = `${file}.${process.pid}.part`;
  await writeFile(part, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  await rename(part, file);
}

const saved = new Set(await loadSaved());
const sessionAllowed = new Set(
  [
    ...opts.allow,
    ...(process.env.GG_LOGIN_ORIGINS ?? '')
      .split(',')
      .map((o) => parseApproval(o.trim()))
      .filter(Boolean),
  ]
    // without a key anyone could claim to be that site: it is asked about in the terminal, like any other
    .filter((a) => a.key)
    .map(idOf),
);
// Sites you said no to, so they don't ask again until gg-login restarts.
const denied = new Set();
const isAllowed = (session) => saved.has(idOf(session)) || sessionAllowed.has(idOf(session));

if (opts.help) {
  console.log(HELP);
  process.exit(0);
}
if (opts.list) {
  console.log(saved.size ? [...new Set([...saved].map(originOf))].sort().join('\n') : 'No sites approved yet.');
  process.exit(0);
}
if (opts.revoke) {
  for (const id of saved) if (originOf(id) === opts.revoke) saved.delete(id);
  await save([...saved]);
  console.log(`Forgot ${opts.revoke}.`);
  process.exit(0);
}

/** The terminal to ask in, even when stdin is something else. */
function terminalInput() {
  if (process.platform !== 'win32') {
    try {
      return createReadStream(null, { fd: openSync('/dev/tty', 'r') });
    } catch {
      /* no terminal */
    }
  }
  return process.stdin.isTTY ? process.stdin : null;
}

let asking = Promise.resolve();
const pendingAsk = new Set();
const toldOld = new Set();
/** A site whose client can't prove who it is, because it is from before 0.8.0. */
function tellOld(origin) {
  if (toldOld.has(origin) || toldOld.size > 50) return;
  toldOld.add(origin);
  console.log(`\n  ✗ ${origin} uses an older gg-login client, which can't prove who it is. It needs version 0.8.0 or later.\n`);
}

/**
 * Asks in the terminal whether a new site may use gg-login; one question at a time, never twice for one site. The
 * code is the start of the key: the site shows it too, so you can tell the question comes from there.
 */
function requestApproval(session) {
  if (inApp) return askInApp(session);
  const { origin, key } = session;
  if (pendingAsk.has(origin) || denied.has(origin) || isAllowed(session)) return;
  const code = key.slice(0, 6).toUpperCase();
  const another = [...saved, ...sessionAllowed].some((id) => originOf(id) === origin);
  pendingAsk.add(origin);
  asking = asking
    .then(async () => {
      const input = terminalInput();
      if (!input) {
        console.log(`\n  ✗ ${origin} wants to use gg-login. If it shows you the code ${code}, allow it by restarting with\n    --allow ${idOf(session)}\n    If it shows another code or none, something else is pretending to be it.\n`);
        denied.add(origin);
        return;
      }
      const rl = createInterface({ input, output: process.stdout });
      const answer = await new Promise((resolve) =>
        rl.question(
          `\n  ? ${isExtensionOrigin(origin) ? `The browser extension ${origin}` : origin} wants to run Claude Code / Codex on this computer, on your subscription.\n    ${another ? 'You approved it before, with another key. That is normal in another browser or after clearing its data.\n    ' : ''}It should be showing you the code ${code}. If it isn't, say no.\n    Allow it? [y = always / o = only until gg-login stops / N] `,
          resolve,
        ),
      );
      rl.close();
      if (input !== process.stdin) input.destroy();
      const a = answer.trim().toLowerCase();
      if (a === 'y' || a === 'yes') {
        saved.add(idOf(session));
        await save([...saved]);
        console.log(`  ✓ Allowed ${origin} (undo with: gg-login --revoke ${origin})\n`);
      } else if (a === 'o') {
        sessionAllowed.add(idOf(session));
        console.log(`  ✓ Allowed ${origin} until gg-login stops\n`);
      } else {
        denied.add(origin);
        console.log(`  ✗ Not allowed: ${origin}\n`);
      }
    })
    .catch((err) => console.error(`  ${err.message}`))
    .finally(() => pendingAsk.delete(origin));
}

// ── the Mac app ─────────────────────────────────────────────────────────────────────────────────────────────────
// There the user answers in a window, and can switch an app off without forgetting it. Those switched off are kept in a
// file of their own, so a gg-login that doesn't know about them never takes them for approved.

const appsFile = path.join(home, 'apps.json');
const off = new Set();
const names = new Map(); // what an extension calls itself, by its address
const waiting = new Map(); // approvals the window waits for, by their id
const MAX_ASKING = 5;
const isOff = (origin) => [...off].some((id) => originOf(id) === origin);

if (inApp) {
  try {
    const kept = JSON.parse(await readFile(appsFile, 'utf8'));
    for (const id of kept.off ?? []) if (parseApproval(id)?.key) off.add(id);
    for (const [origin, name] of Object.entries(kept.names ?? {})) names.set(origin, cleanName(name));
  } catch {
    /* none yet */
  }
}

let saving = Promise.resolve();
/** Keeps the lists and shows them. One write at a time, so the last one stays. */
function appsChanged() {
  saving = saving
    .then(() => save([...saved]))
    .then(() => keep(appsFile, { off: [...off].sort(), names: Object.fromEntries(names) }))
    .catch((err) => console.error(err.message));
  showApps();
}

const shown = (origin) => ({ origin, name: names.get(origin) ?? '', extension: isExtensionOrigin(origin) });

function showApps() {
  const origins = [...new Set([...saved, ...sessionAllowed, ...off].map(originOf))].sort();
  tell({ type: 'apps', apps: origins.map((origin) => ({ ...shown(origin), on: !isOff(origin) })) });
  tell({ type: 'asking', asking: [...waiting.values()].map((s) => ({ ...shown(s.origin), name: s.name, id: idOf(s), code: s.key.slice(0, 6).toUpperCase() })) });
}

function askInApp(session) {
  const { origin } = session;
  if (isOff(origin) || waiting.size >= MAX_ASKING || [...waiting.values()].some((s) => s.origin === origin)) return;
  waiting.set(idOf(session), session);
  showApps();
}

/** Remembers an approved extension's name, which only the holder of its key can give. */
function keepName({ origin, name }) {
  if (!name || names.get(origin) === name) return;
  names.set(origin, name);
  appsChanged();
}

const activities = new Map(); // what runs now, by number: who asked, and how to stop it
let lastActivity = 0;
const stopAll = (origin) => {
  for (const a of activities.values()) if (origin === undefined || a.origin === origin) a.stop();
};

/** Shows one run or question in the app as it goes. */
function activity(origin, spec, stop) {
  const id = ++lastActivity;
  activities.set(id, { origin, stop });
  const model = clis[spec.cli]?.models.find((m) => m.id === spec.model)?.label ?? spec.model ?? '';
  tell({ type: 'started', id, origin, cli: spec.cli, model, question: spec.prompt, at: Date.now() });
  return {
    say: (text) => text && tell({ type: 'said', id, text }),
    again: () => tell({ type: 'again', id }),
    end: (error, message) => {
      activities.delete(id);
      tell({ type: 'ended', id, error: error ?? null, message: message ?? '', at: Date.now() });
    },
  };
}

const showClis = () =>
  tell({ type: 'clis', clis: Object.fromEntries(['claude', 'codex'].map((c) => [c, { found: Boolean(clis[c]), signedIn: clis[c]?.signedIn ?? null }])) });

listen({
  answer({ id, allow }) {
    const session = waiting.get(id);
    if (!session) return;
    waiting.delete(id);
    if (allow) {
      saved.add(id);
      if (session.name) names.set(session.origin, session.name);
    } else off.add(id);
    appsChanged();
  },
  switch({ origin, on }) {
    if (on) {
      for (const id of off) if (originOf(id) === origin) off.delete(id), saved.add(id);
    } else {
      for (const from of [saved, sessionAllowed]) for (const id of from) if (originOf(id) === origin) from.delete(id), off.add(id);
      stopAll(origin);
    }
    appsChanged();
  },
  remove({ origin }) {
    for (const from of [saved, sessionAllowed, off]) for (const id of from) if (originOf(id) === origin) from.delete(id);
    names.delete(origin);
    stopAll(origin);
    appsChanged();
  },
  stop: ({ id }) => activities.get(id)?.stop(),
  look: () => detect().catch(() => {}),
  async login({ cli }) {
    const ok = await ASKING[cli]?.logIn(clis[cli]?.bin ?? '').catch(() => false);
    if (clis[cli]) clis[cli].listedAt = 0; // the models depend on the plan
    await detect().catch(() => {});
    tell({ type: 'loggedIn', cli, ok: Boolean(ok) });
  },
  quit() {
    stopAll();
    process.exit(0);
  },
});

// ── running the CLIs ────────────────────────────────────────────────────────────────────────────────────────────

const root = path.join(tmpdir(), 'gg-login');
// The repositories runs have asked for, each at one commit, so only the first run downloads it.
const reposRoot = path.join(tmpdir(), 'gg-login-repos');
const MAX_FILES = 100;
const MAX_FILE_BYTES = 25_000_000;
const MAX_TOTAL_BYTES = 100_000_000;
const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', '.claude', '.agents']);
const MAX_RUNS = 4;
// How often a site's checks make gg-login look at the installed CLIs again, and ask them for their models again.
const LOOK_EVERY_MS = 30_000;
const MODELS_TTL_MS = 10 * 60_000;
const MAX_BODY = 20_000_000;
// A workspace nobody has used for this long is removed (a run can't last longer than an hour).
const WORKSPACE_TTL_MS = 2 * 3600_000;
const REPO_TTL_MS = 7 * 24 * 3600_000;
const REPO_URL = /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const COMMIT = /^[0-9a-f]{40}$/;
// What a repository could use to change how a CLI runs on your computer: hooks, MCP servers and settings.
const CLI_CONFIG = ['.claude', '.codex', '.mcp.json'];
const KEY = /^[A-Za-z0-9-]{1,100}$/;
const MODEL = /^[A-Za-z0-9][\w.:@-]{0,127}$/;
const SESSION = /^[A-Za-z0-9_-]{1,128}$/;
const SKILL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SKILLS_DIR = { claude: ['.claude', 'skills'], codex: ['.agents', 'skills'] };
// The token of a program on this computer, from a file only you can read, and the session of a site (see sessions.mjs).
const LOCAL_CLIENT_HEADER = 'x-gg-login-client';
const SESSION_HEADER = 'x-gg-login-session';

let running = 0;
let asks = 0;

// The Claude Code tools a read-only run has.
const READING = ['Read', 'Grep', 'Glob', 'Skill'];

function cliArgs(spec) {
  // The prompt always goes in on stdin, so no text from the caller is ever a command-line argument.
  if (spec.cli === 'claude') {
    const sandbox = { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false };
    return [
      '-p',
      ...(spec.resume ? ['--resume', spec.resume] : []),
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--model',
      spec.model,
      ...(spec.read_only
        ? // these tools are all it has, and only for what's inside the workspace: nothing can write, no shell
          ['--tools', READING.join(','), '--allowedTools', 'Skill', '--permission-mode', 'dontAsk']
        : // file edits only inside the workspace; shell commands run in Claude Code's own sandbox
          ['--permission-mode', 'acceptEdits', '--settings', JSON.stringify({ sandbox })]),
      // without your own settings, hooks and MCP servers unless the run asks for them
      ...(spec.user_config ? [] : ['--setting-sources', 'project', '--strict-mcp-config']),
      ...(spec.web ? [] : ['--disallowedTools', 'WebFetch,WebSearch']),
    ];
  }
  // never ask for approval (nobody is there to answer): a command the sandbox doesn't allow just fails
  const common = [
    '--json',
    '--skip-git-repo-check',
    ...(spec.user_config ? [] : ['--ignore-user-config']),
    '-c',
    'approval_policy="never"',
    '-m',
    spec.model,
  ];
  const search = spec.web ? ['--search'] : [];
  const mode = spec.read_only ? 'read-only' : 'workspace-write';
  return spec.resume
    ? [...search, 'exec', 'resume', spec.resume, ...common, '-c', `sandbox_mode="${mode}"`, '-']
    : [...search, 'exec', ...common, '--sandbox', mode, '-'];
}

async function which(name) {
  const exts = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    for (const ext of exts) {
      const full = path.join(dir, name + ext.toLowerCase());
      try {
        await access(full, constants.X_OK);
        return full;
      } catch {
        /* try the next one */
      }
    }
  }
  return null;
}

function capture(cmd, args) {
  return new Promise((resolve) => {
    const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd);
    const child = spawn(cmd, args, { shell, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (c) => (out += c));
    child.on('error', () => resolve(''));
    child.on('close', () => resolve(out.trim().split('\n')[0].slice(0, 80)));
    setTimeout(() => child.kill(), 10_000);
  });
}

/** Claude Code's models by the names its --model takes. Its "default" is usually one of the others: that one goes first. */
function claudeModels(models) {
  const main = models.find((m) => m.value === 'default')?.resolvedModel;
  const known = models.some((m) => m.value !== 'default' && m.resolvedModel === main);
  const listed = models
    .filter((m) => m.value !== 'default' || !known)
    .map((m) => {
      // "Opus 5.6 · For complex work": the version is only in the description
      const [name, ...rest] = (m.description ?? '').split(' · ');
      const versioned = name.startsWith(m.displayName) || m.value === 'default';
      return {
        id: m.value === 'default' ? m.resolvedModel : m.value,
        label: versioned ? name : m.displayName,
        description: versioned ? rest.join(' · ') : m.description,
        main: m.resolvedModel === main,
      };
    });
  return listed.sort((a, b) => Number(b.main) - Number(a.main));
}

/** How to ask each CLI which models it offers. Neither starts a turn, so asking uses none of your plan. */
const LISTING = {
  claude: {
    args: ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose']
      .concat(['--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence']),
    ask: [{ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } }],
    read: (d) => d.type === 'control_response' && claudeModels(d.response?.response?.models ?? []),
  },
  codex: {
    args: ['app-server'],
    ask: [
      { id: 0, method: 'initialize', params: { clientInfo: { name: 'gg-login', version: VERSION } } },
      { method: 'initialized' },
      { id: 1, method: 'model/list', params: {} },
    ],
    read: (d) =>
      d.id === 1 &&
      (d.result?.data ?? [])
        .filter((m) => !m.hidden)
        .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
        .map((m) => ({ id: m.model, label: m.displayName, description: m.description })),
  },
};

/** The models a CLI offers right now, its default first; none when it doesn't say. */
function listModels(name, bin) {
  const { args, ask, read } = LISTING[name];
  return new Promise((resolve) => {
    const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
    const child = spawn(bin, args, { cwd: root, shell, stdio: ['pipe', 'pipe', 'ignore'] });
    const done = (models) => {
      clearTimeout(timer);
      child.stdin.end();
      child.kill();
      resolve(models);
    };
    const timer = setTimeout(() => done([]), 20_000);
    child.on('error', () => done([]));
    child.on('close', () => done([]));
    child.stdin.on('error', () => {});
    child.stdin.write(ask.map((m) => JSON.stringify(m) + '\n').join(''));
    createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const models = read(JSON.parse(line));
        // only those a run would accept
        if (models)
          done(models.filter((m) => MODEL.test(m.id)).map(({ id, label, description }) => ({ id, label, description })));
      } catch {
        /* not the answer */
      }
    });
  });
}

const clis = {};
let looking = null;
let lookedAt = 0;

async function detect() {
  await Promise.all(
    ['claude', 'codex'].map(async (name) => {
      const bin = await which(name);
      const version = bin && (await capture(bin, ['--version']));
      // what it listed before still holds while the CLI is the same one
      const had = clis[name]?.bin === bin && clis[name]?.version === version ? clis[name] : null;
      // can change at any time, so it's asked every time
      const signedIn = bin && (inApp || name === 'codex') ? await ASKING[name].signIn(bin) : null;
      if (had) had.signedIn = signedIn;
      if (had?.models.length && Date.now() - had.listedAt < MODELS_TTL_MS) return;
      const models = bin ? await listModels(name, bin) : [];
      clis[name] = bin
        ? { bin, version, models: models.length ? models : (had?.models ?? []), listedAt: Date.now(), signedIn }
        : null;
    }),
  );
  showClis();
}

/** Looks again now and then while a site is asking, so a CLI you install or update shows up without a restart. */
function lookAgain() {
  if (looking || Date.now() - lookedAt < LOOK_EVERY_MS) return;
  looking = detect()
    .catch(() => {}) // what it knew before still stands
    .finally(() => {
      looking = null;
      lookedAt = Date.now();
    });
}

const workspaceDir = (key) => path.join(root, key);
// Next to the workspace, not in it, so nothing a CLI writes there can change what gg-login's own git does.
const indexFile = (key) => path.join(root, `${key}.index`);
const repoFile = (key) => path.join(root, `${key}.repo`);

/** Runs git and resolves to its output. Your own git settings only apply to downloads, which may need your proxy. */
function git(args, { env = {}, own = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        ...(own ? {} : { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull }),
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out = [];
    let err = '';
    child.stdout.on('data', (c) => out.push(c));
    child.stderr.on('data', (c) => (err = (err + c).slice(-2000)));
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve(Buffer.concat(out).toString()) : reject(new Error(err.trim() || `git ended with ${code}`)),
    );
  });
}

/** A message for the person at the page, which the run ends with. */
const refuse = (message) => Object.assign(new Error(message), { shown: message });

const downloads = new Map();

/** The repository's git folder with the commit in it, downloaded unless it's already here. */
function download({ url, commit }) {
  const dir = path.join(reposRoot, createHash('sha256').update(`${url}@${commit}`).digest('hex').slice(0, 32));
  const get = async () => {
    if (await exists(dir)) {
      await utimes(dir, new Date(), new Date());
      return dir;
    }
    const part = `${dir}.${process.pid}.part`;
    await rm(part, { recursive: true, force: true });
    await mkdir(reposRoot, { recursive: true });
    console.log(`  ↓ ${url}`);
    try {
      await git(['init', '-q', '--bare', part]);
      await git([`--git-dir=${part}`, 'fetch', '-q', '--depth', '1', url, commit], { own: true });
      await rename(part, dir);
    } catch (err) {
      await rm(part, { recursive: true, force: true });
      console.log(`    ${err.message}`);
      throw refuse(err.code === 'ENOENT' ? 'Install git, then try again.' : `Couldn't download ${url}. Try again.`);
    }
    return dir;
  };
  if (!downloads.has(dir)) downloads.set(dir, get().finally(() => downloads.delete(dir)));
  return downloads.get(dir);
}

// A link in a repository could lead out of the folder, so links are written as plain files.
const inRepo = (gitDir, key, args) =>
  git(['-c', 'core.symlinks=false', `--git-dir=${gitDir}`, `--work-tree=${workspaceDir(key)}`, '-C', workspaceDir(key), ...args], {
    env: { GIT_INDEX_FILE: indexFile(key) },
  });

/** Puts the whole repository in the run's folder. The index beside it goes on saying what the commit has. */
async function checkOut(key, repo) {
  for (let tries = 1; ; tries++) {
    const gitDir = await download(repo);
    try {
      await inRepo(gitDir, key, ['read-tree', repo.commit]);
      await inRepo(gitDir, key, ['checkout-index', '-a', '-f', '-q', '-u']);
      await writeFile(repoFile(key), gitDir);
      break;
    } catch (err) {
      console.log(`    ${err.message}`);
      if (tries > 1) throw refuse(`Couldn't open ${repo.url}. Try again.`);
      // a copy the system has cleaned out in part
      await rm(gitDir, { recursive: true, force: true });
    }
  }
  for (const name of CLI_CONFIG) await rm(path.join(workspaceDir(key), name), { recursive: true, force: true });
}

const ours = (rel) => rel.split('/').some((part) => SKIP_DIRS.has(part)) || CLI_CONFIG.includes(rel.split('/')[0]);

/** What differs from the repository's commit: the files added or changed, in base64, and the paths deleted. What the
 * repository ignores is left out. Null for a run that had no repository. */
async function changesOf(key) {
  let gitDir;
  try {
    gitDir = await readFile(repoFile(key), 'utf8');
  } catch {
    return null;
  }
  const out = await inRepo(gitDir, key, ['ls-files', '-z', '-m', '-d', '-o', '--exclude-standard']);
  const files = {};
  const deleted = [];
  let total = 0;
  for (const rel of [...new Set(out.split('\0'))].filter((p) => p && !ours(p)).sort()) {
    const full = path.join(workspaceDir(key), rel);
    let st;
    try {
      st = await lstat(full);
    } catch {
      deleted.push(rel);
      continue;
    }
    if (!st.isFile()) continue;
    total += st.size;
    if (total > MAX_BODY) throw Object.assign(new Error('too many changes'), { status: 413 });
    const handle = await open(full, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      files[rel] = (await handle.readFile()).toString('base64');
    } finally {
      await handle.close();
    }
  }
  return { files, deleted };
}

async function exists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

/** A path under `base`, refusing one that would land outside it. */
function inside(base, rel) {
  const target = path.resolve(base, rel);
  if (!target.startsWith(base + path.sep)) throw Object.assign(new Error('unsafe file path'), { status: 400 });
  return target;
}

/** Writes base64 files under `base`. */
async function writeTree(base, files) {
  for (const [rel, b64] of Object.entries(files ?? {})) {
    const target = inside(base, rel);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, Buffer.from(b64, 'base64'));
  }
}

/** Makes the caller's changes in a folder a CLI has worked in. A link it left there could lead anywhere on your
 * computer, so nothing is written or deleted through one. */
async function applyEdits(base, { files, deleted }) {
  const lstatOf = (p) => lstat(p).catch(() => null);
  /** The folder a path is in, or null when it isn't there; `make` puts real folders in the way of anything else. */
  const parentOf = async (target, make) => {
    let dir = base;
    for (const part of path.relative(base, path.dirname(target)).split(path.sep).filter(Boolean)) {
      dir = path.join(dir, part);
      if ((await lstatOf(dir))?.isDirectory()) continue;
      if (!make) return null;
      await rm(dir, { force: true });
      await mkdir(dir);
    }
    return dir;
  };
  for (const rel of deleted ?? []) {
    const target = inside(base, rel);
    if ((await parentOf(target, false)) && !(await lstatOf(target))?.isDirectory()) await rm(target, { force: true });
  }
  for (const [rel, b64] of Object.entries(files ?? {})) {
    const target = inside(base, rel);
    await parentOf(target, true);
    const there = await lstatOf(target);
    if (there && !there.isFile()) await rm(target, { recursive: true, force: true });
    await writeFile(target, Buffer.from(b64, 'base64'));
  }
}

const skillsOf = (spec) => [...(spec.skill ? [spec.skill] : []), ...(spec.skills ?? [])];

/** A fresh workspace for a first turn, with its starting files and skills (never in your own config). */
async function prepare(spec) {
  const dir = workspaceDir(spec.workspace);
  if (spec.resume) {
    if (!(await exists(dir))) return null;
    for (const kept of [dir, indexFile(spec.workspace), repoFile(spec.workspace)])
      if (await exists(kept)) await utimes(kept, new Date(), new Date());
    if (spec.edits) await applyEdits(dir, spec.edits);
    return dir;
  }
  for (const old of [dir, indexFile(spec.workspace), repoFile(spec.workspace)])
    await rm(old, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  if (spec.repo) await checkOut(spec.workspace, spec.repo);
  for (const rel of spec.deleted ?? []) await rm(inside(dir, rel), { force: true });
  await writeTree(dir, spec.files);
  for (const skill of skillsOf(spec)) await writeTree(path.join(dir, ...SKILLS_DIR[spec.cli], skill.name), skill.files);
  return dir;
}

/** Your workspace paths, written back as /workspace, so the caller never sees your user name or folders. */
async function rewriter(dir, hide) {
  if (!hide) return (line) => line;
  const forms = new Set([dir]);
  try {
    forms.add(await realpath(dir));
  } catch {
    /* keep the plain path */
  }
  for (const f of [...forms]) forms.add(JSON.stringify(f).slice(1, -1));
  const sorted = [...forms].sort((a, b) => b.length - a.length);
  return (line) => {
    for (const f of sorted) line = line.split(f).join('/workspace');
    return line;
  };
}

/** The CLI's own words when a turn fails (a usage limit, a sign-in that expired), so the app can show them. */
function failureMessage(line) {
  let d;
  try {
    d = JSON.parse(line);
  } catch {
    return null;
  }
  const text =
    (d?.type === 'error' && d.message) ||
    (d?.type === 'turn.failed' && d.error?.message) ||
    (d?.type === 'result' && d.is_error && typeof d.result === 'string' && d.result) ||
    null;
  return typeof text === 'string' && text.trim() ? text.trim().slice(0, 500) : null;
}

const absent = (v) => v === undefined || v === null;
const optionalBool = (v) => absent(v) || typeof v === 'boolean';
const fileMap = (v) =>
  absent(v) || (typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'string'));
const validSkill = (s) => s && typeof s === 'object' && SKILL.test(s.name ?? '') && !absent(s.files) && fileMap(s.files);

const pathList = (v) => absent(v) || (Array.isArray(v) && v.every((p) => typeof p === 'string' && p));

function validRun(s) {
  return (
    s &&
    typeof s === 'object' &&
    KEY.test(s.workspace ?? '') &&
    ['claude', 'codex'].includes(s.cli) &&
    MODEL.test(s.model ?? '') &&
    typeof s.prompt === 'string' &&
    s.prompt.length > 0 &&
    (absent(s.resume) || SESSION.test(s.resume)) &&
    (absent(s.skill) || validSkill(s.skill)) &&
    (absent(s.skills) || (Array.isArray(s.skills) && s.skills.every(validSkill))) &&
    fileMap(s.files) &&
    (absent(s.repo) || (REPO_URL.test(s.repo.url ?? '') && COMMIT.test(s.repo.commit ?? ''))) &&
    pathList(s.deleted) &&
    (absent(s.edits) || (typeof s.edits === 'object' && fileMap(s.edits.files) && pathList(s.edits.deleted))) &&
    optionalBool(s.web) &&
    optionalBool(s.read_only) &&
    // web tools aren't among the ones a read-only Claude Code has
    !(s.read_only && s.web) &&
    optionalBool(s.user_config) &&
    optionalBool(s.hide_path) &&
    (absent(s.timeout_s) || (Number.isFinite(s.timeout_s) && s.timeout_s > 0))
  );
}

async function run(spec, who, res) {
  const cli = clis[spec.cli];
  let dir = null;
  let refused = null;
  try {
    dir = cli ? await prepare(spec) : null;
  } catch (err) {
    if (!err.shown) throw err;
    refused = err.shown;
  }
  // stopped while the repository was on its way
  if (res.destroyed) return;
  res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
  const emit = (obj) => res.write(JSON.stringify(obj) + '\n');
  if (!cli) {
    emit({ type: 'exit', exit_code: null, error: 'cli_missing' });
    return res.end();
  }
  if (refused) {
    emit({ type: 'exit', exit_code: null, error: 'failed', message: refused, version: cli.version });
    return res.end();
  }
  if (!dir) {
    emit({ type: 'exit', exit_code: null, error: 'workspace_gone', version: cli.version });
    return res.end();
  }
  const rewrite = await rewriter(dir, spec.hide_path !== false);
  const shell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cli.bin);
  const grouped = process.platform !== 'win32';
  const child = spawn(cli.bin, cliArgs(spec), { cwd: dir, shell, detached: grouped, stdio: ['pipe', 'pipe', 'pipe'] });
  running += 1;
  const label = `${who} · ${spec.workspace} · ${spec.cli} ${spec.model}${spec.resume ? ' (follow-up)' : ''}`;
  console.log(`  ▶ ${label}`);
  let error = null;
  let finished = false;
  const kill = () => {
    try {
      process.kill(grouped ? -child.pid : child.pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  };
  const timer = setTimeout(
    () => {
      error = 'timeout';
      kill();
    },
    Math.min(spec.timeout_s ?? 3600, 3600) * 1000,
  );
  const seen = activity(who, spec, () => {
    error = error ?? 'stopped';
    kill();
  });
  // The caller went away (page closed or reloaded, run stopped): stop the CLI too.
  res.on('close', () => {
    if (!finished) {
      error = error ?? 'stopped';
      kill();
    }
  });
  let stderr = '';
  let message = null;
  child.stderr.on('data', (c) => (stderr = (stderr + c).slice(-2000)));
  child.stdin.on('error', () => {});
  child.stdin.end(spec.prompt);
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (!line.trim()) return;
    const out = rewrite(line);
    message = failureMessage(out) ?? message;
    emit({ type: 'line', line: out });
    if (inApp) seen.say(spoken(out));
  });
  child.on('error', (err) => {
    error = 'failed';
    stderr += String(err);
  });
  child.on('close', (code) => {
    finished = true;
    clearTimeout(timer);
    running -= 1;
    if (code !== 0 && !error) error = 'failed';
    seen.end(error, message);
    console.log(`  ${error ? '✗' : '✓'} ${label}${error ? ` — ${error}` : ''}`);
    if (error === 'failed' && stderr.trim()) console.log(`    ${rewrite(stderr.trim()).split('\n').slice(-3).join('\n    ')}`);
    emit({ type: 'exit', exit_code: code, error, version: cli.version, ...(error && message ? { message } : {}) });
    res.end();
  });
}

const ASKING = { claude: claudeAnswer, codex: answer };
const CLI_NAMES = { claude: 'Claude Code', codex: 'Codex' };

/** One model call with pictures (see ask.mjs and ask-claude.mjs), as events and then one exit. */
async function runAsk(spec, who, res) {
  const cli = clis[spec.cli];
  const stopped = new AbortController();
  res.on('close', () => stopped.abort());
  res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
  res.flushHeaders();
  res.socket?.setNoDelay(true);
  const seen = activity(who, spec, () => stopped.abort());
  const emit = (obj) => {
    res.write(JSON.stringify(obj) + '\n');
    if (obj.type === 'text') seen.say(obj.text);
    else if (obj.type === 'retry') seen.again();
  };
  const label = `${who} · asks ${spec.cli} ${spec.model ?? '(its default model)'}`;
  let exit = { type: 'exit', error: null, version: cli?.version };
  asks += 1;
  try {
    if (!cli) throw Object.assign(new Error(`${CLI_NAMES[spec.cli]} is not installed.`), { error: 'cli_missing' });
    await ASKING[spec.cli].ask(cli.bin, spec, { emit, signal: stopped.signal });
    console.log(`  ✓ ${label}`);
  } catch (err) {
    exit = { ...exit, error: err.error ?? 'failed', message: err.message };
    if (err.error === 'signed_out' && spec.cli === 'codex') cli.signedIn = 'none';
    console.log(`  ✗ ${label} — ${exit.error}${exit.error === 'stopped' ? '' : `: ${err.message}`}`);
  } finally {
    asks -= 1;
    seen.end(exit.error, exit.message);
  }
  emit(exit);
  res.end();
}

/** The files a run made, breadth first, within the caps; skill copies and dependency folders are left out. */
async function listFiles(dir) {
  const found = [];
  let level = [''];
  while (level.length) {
    const next = [];
    for (const rel of level) {
      let entries;
      try {
        entries = await readdir(path.join(dir, rel), { withFileTypes: true });
      } catch {
        continue;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        const child = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) {
          if (!SKIP_DIRS.has(e.name)) next.push(child);
        } else if (e.isFile()) {
          const st = await lstat(path.join(dir, child));
          if (st.isFile() && st.size <= MAX_FILE_BYTES) found.push({ path: child, size: st.size });
        }
      }
    }
    level = next;
  }
  const kept = [];
  let total = 0;
  for (const f of found) {
    if (kept.length >= MAX_FILES || total + f.size > MAX_TOTAL_BYTES) break;
    kept.push(f);
    total += f.size;
  }
  return kept;
}

async function cleanup() {
  await cleanOut(root, WORKSPACE_TTL_MS);
  await cleanOut(reposRoot, REPO_TTL_MS);
}

async function cleanOut(folder, ttl) {
  let entries = [];
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const dir = path.join(folder, e.name);
    try {
      if (Date.now() - (await stat(dir)).mtimeMs > ttl) await rm(dir, { recursive: true, force: true });
    } catch {
      /* gone already */
    }
  }
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('too large'), { status: 413 });
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

// ── HTTP ────────────────────────────────────────────────────────────────────────────────────────────────────────

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  const send = (code, data) => {
    if (res.headersSent) return res.end();
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(data));
  };
  // Only by this machine's own address (no DNS rebinding).
  if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(req.headers.host)) return send(403, { error: 'bad host' });
  // Any site may ask whether gg-login is here (and so ask you to approve it); only approved ones get further.
  if (origin) res.setHeader('access-control-allow-origin', origin);
  res.setHeader('vary', 'Origin');
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  res.setHeader('access-control-allow-headers', `Content-Type, ${SESSION_HEADER}`);
  // Chrome's Private Network Access: an HTTPS page calling 127.0.0.1 must be let in explicitly.
  if (req.headers['access-control-request-private-network'] === 'true')
    res.setHeader('access-control-allow-private-network', 'true');
  if (req.method === 'OPTIONS') return send(204, null);

  const given = { local: req.headers[LOCAL_CLIENT_HEADER], session: req.headers[SESSION_HEADER] };
  const local = !origin && req.headers['sec-fetch-site'] === undefined && identity.isLocalToken(given.local);
  const session = origin && given.session ? identity.sessionOf(given.session, origin) : null;
  // from before gg-login was restarted, or never good: the client signs in again
  if ((given.local && !local) || (given.session && !session)) return send(401, { error: 'signed_out' });
  const allowed = local || (session !== null && isAllowed(session));
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
  // Chrome leaves Origin off an extension's GETs, so an extension reads with POST to say who it is.
  const reading = req.method === 'GET' || req.method === 'POST';
  try {
    // A site proves here which key it holds. That alone allows nothing.
    if (req.method === 'POST' && url.pathname === '/session') {
      if (!origin || normalizeOrigin(origin) !== origin) return send(400, { error: 'invalid origin' });
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(415, { error: 'JSON required' });
      const proof = await readJson(req);
      if (!proof?.signature) return send(200, { challenge: identity.challenge() });
      const token = await identity.open({ ...proof, name: cleanName(proof.name), origin, host: req.headers.host });
      return token ? send(200, { token }) : send(403, { error: 'invalid proof' });
    }
    if (reading && url.pathname === '/health') {
      const base = { ok: true, name: 'gg-login', version: VERSION, allowed, ...(inApp ? { app: true } : {}) };
      if (!allowed) {
        if (session) requestApproval(session);
        else if (origin && normalizeOrigin(origin) === origin) tellOld(origin);
        return send(200, { ...base, denied: origin ? denied.has(origin) || isOff(origin) : false });
      }
      lookAgain();
      if (inApp && session) keepName(session);
      const show = (c) =>
        c
          ? { found: true, version: c.version, models: c.models, ...(c === clis.codex && c.signedIn ? { signed_in: c.signedIn } : {}) }
          : { found: false };
      return send(200, { ...base, can: ['run', 'ask', 'ask_claude', 'ask_web', 'edits', 'read_only'], clis: { claude: show(clis.claude), codex: show(clis.codex) } });
    }
    if (!allowed) return send(403, { error: 'not_allowed' });
    const who = origin ?? 'local';
    if (req.method === 'POST' && url.pathname === '/run') {
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(415, { error: 'JSON required' });
      const spec = await readJson(req);
      if (!validRun(spec)) return send(400, { error: 'invalid run' });
      if (running >= MAX_RUNS) return send(429, { error: 'busy' });
      return await run(spec, who, res);
    }
    if (req.method === 'POST' && ['/ask', '/warm', '/login'].includes(url.pathname)) {
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(415, { error: 'JSON required' });
      const spec = await readJson(req);
      if (url.pathname === '/ask') {
        if (!answer.validAsk(spec, MODEL)) return send(400, { error: 'invalid call' });
        if (asks >= MAX_RUNS) return send(429, { error: 'busy' });
        return await runAsk(spec, who, res);
      }
      if (!(url.pathname === '/warm' ? ['claude', 'codex'] : ['codex']).includes(spec?.cli)) return send(400, { error: 'invalid cli' });
      // Opening a sign-in page is for the person at this computer to start, not for a site.
      if (url.pathname === '/login' && !local) return send(403, { error: 'not_allowed' });
      // it may have been installed a moment ago
      if (!clis[spec.cli]) await detect();
      if (!clis[spec.cli]) return send(200, { ok: false, error: 'cli_missing' });
      try {
        if (url.pathname === '/warm') await ASKING[spec.cli].warm(clis[spec.cli].bin);
        else {
          const ok = await answer.logIn(clis.codex.bin);
          clis.codex.listedAt = 0; // the models depend on the plan
          await detect();
          return send(200, { ok, signed_in: clis.codex?.signedIn ?? null, ...(ok ? {} : { error: 'failed' }) });
        }
        return send(200, { ok: true });
      } catch (err) {
        return send(200, { ok: false, error: err.error ?? 'failed', message: err.message });
      }
    }
    const key = url.searchParams.get('workspace') ?? '';
    if (reading && (['/files', '/file', '/changes'].includes(url.pathname))) {
      if (!KEY.test(key)) return send(400, { error: 'invalid workspace' });
      const dir = workspaceDir(key);
      if (!(await exists(dir))) return send(404, { error: 'no such workspace' });
      if (url.pathname === '/changes') {
        const changes = await changesOf(key);
        return changes ? send(200, changes) : send(404, { error: 'no repository' });
      }
      if (url.pathname === '/files') return send(200, { files: await listFiles(dir) });
      const rel = url.searchParams.get('path') ?? '';
      const listed = new Set((await listFiles(dir)).map((f) => f.path));
      if (!listed.has(rel)) return send(404, { error: 'no such file' });
      const handle = await open(path.join(dir, rel), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
      return handle.createReadStream().pipe(res);
    }
    return send(404, { error: 'unknown route' });
  } catch (err) {
    return send(err.status ?? (err instanceof SyntaxError ? 400 : 500), { error: err.message });
  }
});

answer.setUp({ version: VERSION, workdir: path.join(home, 'empty') });
// Claude Code tells the model its folder, so not one with your user name in it. No run can have a name with a dot.
claudeAnswer.setUp({ workdir: path.join(root, '.empty') });
process.on('exit', answer.stopNow);
await mkdir(root, { recursive: true });
await detect();
lookedAt = Date.now();
await cleanup();
setInterval(cleanup, 10 * 60_000).unref();

server
  .on('error', (err) => {
    if (inApp) return tell({ type: 'failed', busy: err.code === 'EADDRINUSE', message: err.message });
    fail(err.code === 'EADDRINUSE' ? `Port ${port} is in use. Is gg-login already running? (use --port to change)` : err.message);
  })
  .listen(port, '127.0.0.1', async () => {
    await identity.writeLocalToken(home, port).catch((err) => console.error(`  Programs on this computer can't connect: ${err.message}`));
    showApps();
    tell({ type: 'ready' });
    const mark = (c) => (c ? `✓ ${c.version || 'found'}` : '✗ not found');
    const sites = [...new Set([...saved, ...sessionAllowed].map(originOf))].sort();
    console.log(`
  gg-login ${VERSION}
  ─────────────────────────────────────
  Listening   http://127.0.0.1:${port}
  claude      ${mark(clis.claude)}
  codex       ${mark(clis.codex)}
  Allowed     ${sites.length ? sites.join('\n              ') : 'none yet: a site asks here the first time it connects'}

  Keep this running while your apps use it. Ctrl+C stops it.
${clis.claude || clis.codex ? '' : '\n  ⚠  Neither CLI is on your PATH. Install and sign in to Claude Code or Codex first.\n'}`);
  });
