// One model call with pictures, for apps that need an answer rather than an agent: `POST /ask`. This is the Codex side
// and what both CLIs share; Claude Code's is in ask-claude.mjs.
//
// Codex stays open between calls as `codex app-server` (JSON-RPC over stdio), so a call pays no start-up, and it is
// locked down harder than a run: no shell, apps, plugins, browser, sub-agents, MCP servers or (unless the call asks) web search (the running
// server has to confirm that), a read-only sandbox, approvals never granted, nothing saved, an empty working folder.
// The caller may name one tool of its own; the model's calls to it are handed back. Any other tool ends the call.
import { spawn } from 'node:child_process';
import { constants, accessSync, realpathSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

const windows = process.platform === 'win32';
/** How long a call may take, in seconds: what it asks for, or else longer when it searches the web. */
export const limitOf = (spec) => spec.timeout_s ?? (spec.web ? 300 : 90);
const COMMAND_LIMIT_MS = 15_000;
const MAX_LINE = 32 * 1024 * 1024;
const MCP_NAME = /^[A-Za-z0-9_-]+$/;

/** Turned off when this Codex has them: a name it doesn't know makes it refuse to start. */
const DISABLE = [
  'shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'browser_use_external', 'computer_use',
  'in_app_browser', 'image_generation', 'view_image', 'multi_agent', 'multi_agent_v2', 'memories', 'hooks', 'goals',
  'sleep_tool', 'tool_suggest', 'web_search_request', 'web_search_cached', 'standalone_web_search',
  'skill_mcp_dependency_install', 'request_permissions_tool',
]; // prettier-ignore
/** A Codex that can't turn this off isn't used at all. */
const MUST_DISABLE = 'shell_tool';
/** What a turn may contain. Anything else means Codex used a tool it shouldn't have. */
const ALLOWED_ITEMS = ['userMessage', 'agentMessage', 'reasoning', 'plan', 'dynamicToolCall', 'contextCompaction'];

/** What Codex needs to run and reach the network; never an API key. */
const ENV_KEEP = [
  'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'TERM', 'CODEX_HOME', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'ALL_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'all_proxy',
  '__CF_USER_TEXT_ENCODING',
  ...(windows
    ? ['PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'USERPROFILE', 'USERNAME', 'HOMEDRIVE',
       'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'TEMP', 'TMP']
    : []),
]; // prettier-ignore

/** An error with a kind for the program and words for the person. */
export const problem = (error, message) => Object.assign(new Error(message), { error });

// ── who may have changed the CLI ────────────────────────────────────────────────────────────────────────────────

/** Owned by root or you, and not writable by others (or by a group other than wheel and, on macOS, admin). */
function safeOwner(p) {
  try {
    const s = statSync(p);
    if (![0, process.getuid()].includes(s.uid) || s.mode & 0o002) return false;
    return !(s.mode & 0o020) || s.gid === 0 || (process.platform === 'darwin' && s.gid === 80);
  } catch {
    return false;
  }
}

/** Whether only you or an administrator can replace this program. Windows has no such check here, as for a run. */
export function trusted(bin) {
  if (!path.isAbsolute(bin)) return false;
  if (windows) return true;
  try {
    const real = realpathSync(bin);
    accessSync(real, constants.X_OK);
    return [real, path.dirname(real), path.dirname(bin)].every(safeOwner);
  } catch {
    return false;
  }
}

function childEnv(bin, more) {
  const keep = (k) => [...ENV_KEEP, ...more].includes(windows ? k.toUpperCase() : k) || k.startsWith('LC_');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => keep(k)));
  if (!windows) {
    // Where Codex is, where it really lives and this Node (an npm install starts with `env node`), and the system's.
    const dirs = [path.dirname(bin), path.dirname(realpathSync(bin)), path.dirname(process.execPath)];
    dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin');
    env.PATH = [...new Set(dirs)].filter(safeOwner).join(path.delimiter);
  }
  return env;
}

/** Starts a CLI with a trimmed environment; `more` names variables it needs besides the usual ones. */
export function start(bin, args, cwd, more = []) {
  const shell = windows && /\.(cmd|bat)$/i.test(bin);
  return spawn(bin, args, { cwd, shell, env: childEnv(bin, more), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
}

/** A short command's output, or null when it failed. */
export function output(bin, args, more) {
  return new Promise((resolve) => {
    // your home folder: no project settings from wherever gg-login was started
    const child = start(bin, args, homedir(), more);
    const out = [];
    const timer = setTimeout(() => child.kill('SIGKILL'), COMMAND_LIMIT_MS);
    child.stdin.on('error', () => {});
    child.stdin.end();
    child.stderr.resume();
    child.stdout.on('data', (c) => out.push(c));
    child.on('error', () => (clearTimeout(timer), resolve(null)));
    child.on('close', (code) => (clearTimeout(timer), resolve(code === 0 ? Buffer.concat(out).toString() : null)));
  });
}

const featuresOf = new Map();

async function features(bin) {
  const s = statSync(bin);
  const key = `${bin}:${s.mtimeMs}:${s.size}`;
  if (!featuresOf.has(key)) {
    const out = await output(bin, ['features', 'list']);
    if (out === null) return [];
    featuresOf.set(key, out.split('\n').map((l) => l.trim().split(/\s+/)[0]).filter(Boolean)); // prettier-ignore
  }
  return featuresOf.get(key);
}

/** The locked-down command line, and the MCP servers it turns off. */
async function lockdown(bin) {
  const has = await features(bin);
  if (!has.includes(MUST_DISABLE))
    throw problem('unsafe', `This Codex can't turn off ${MUST_DISABLE}, so gg-login won't use it. Update Codex and try again.`);
  const flags = DISABLE.filter((f) => has.includes(f)).flatMap((f) => ['--disable', f]);
  let servers;
  try {
    servers = JSON.parse(await output(bin, [...flags, 'mcp', 'list', '--json'])).map((s) => s.name);
    if (!servers.every((n) => typeof n === 'string' && n)) throw new Error('a server without a name');
  } catch {
    throw problem('unsafe', "Couldn't list Codex's MCP servers, so gg-login can't turn them off.");
  }
  const odd = servers.find((n) => !MCP_NAME.test(n));
  if (odd !== undefined)
    throw problem('unsafe', `Can't turn off the Codex MCP server ${JSON.stringify(odd)}. Rename or disable it in ~/.codex/config.toml.`);
  const off = servers.flatMap((n) => ['-c', `mcp_servers.${n}.enabled=false`]);
  return { args: ['app-server', ...flags, '-c', 'web_search="disabled"', ...off], servers };
}

// ── the open Codex ──────────────────────────────────────────────────────────────────────────────────────────────

class Server {
  constructor(bin, args, cwd) {
    this.closed = false;
    this.next = 1;
    this.pending = new Map();
    this.threads = new Map(); // thread id → the call that waits for its messages
    this.abandoned = new Set(); // threads stopped before their turn had an id
    this.errors = [];
    this.child = start(bin, args, cwd);
    live.add(this.child);
    this.child.stdin.on('error', () => {});
    this.child.stderr.on('data', (c) => (this.errors = [...this.errors, ...String(c).split('\n').filter(Boolean)].slice(-3)));
    this.child.on('error', () => this.gone());
    this.child.on('close', () => this.gone());
    this.read();
  }

  /** Each line of its output, whole: a reply may be megabytes, one over the limit is skipped. */
  read() {
    const text = new StringDecoder('utf8');
    let parts = [];
    let size = 0;
    const end = () => {
      const line = size > MAX_LINE ? '' : parts.join('');
      parts = [];
      size = 0;
      try {
        this.route(JSON.parse(line));
      } catch {
        /* not a message */
      }
    };
    this.child.stdout.on('data', (chunk) => {
      const pieces = text.write(chunk).split('\n');
      pieces.forEach((piece, i) => {
        if (i) end();
        size += piece.length;
        if (size <= MAX_LINE) parts.push(piece);
        else parts = [];
      });
    });
  }

  gone() {
    live.delete(this.child);
    this.closed = true;
    const why = this.stopped();
    for (const { reject } of this.pending.values()) reject(why);
    for (const call of this.threads.values()) call.fail(why);
    this.pending.clear();
    this.threads.clear();
  }

  stopped() {
    const tail = this.errors.join(' | ').slice(-400);
    return problem('failed', `Codex stopped${tail ? `: ${tail}` : '.'}`);
  }

  close() {
    this.closed = true;
    this.child.stdin.end();
    setTimeout(() => this.child.kill('SIGKILL'), 2000).unref();
  }

  /** Closes once the calls it is answering have ended. */
  retire() {
    if (this.threads.size) setTimeout(() => this.retire(), 1000).unref();
    else this.close();
  }

  send(msg) {
    this.child.stdin.write(JSON.stringify(msg) + '\n');
  }

  request(method, params, seconds) {
    if (this.closed) return Promise.reject(this.stopped());
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(problem('timeout', `Codex didn't answer ${method} in ${seconds} s.`));
      }, seconds * 1000);
      const settle = (f) => (v) => (clearTimeout(timer), f(v));
      this.pending.set(id, { resolve: settle(resolve), reject: settle(reject) });
      this.send({ method, id, params });
    });
  }

  route(msg) {
    if (msg === null || typeof msg !== 'object') return;
    if (typeof msg.method !== 'string') {
      const waiting = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) waiting?.reject(codexError('Codex refused the call', msg.error));
      else waiting?.resolve(msg.result ?? {});
      return;
    }
    const thread = msg.params?.threadId;
    if (msg.method === 'turn/started' && this.abandoned.delete(thread)) return this.interrupt(thread, msg.params.turn?.id);
    const call = this.threads.get(thread);
    if (call) call.message(msg);
    else if (msg.id !== undefined) this.refuse(msg); // for no call that runs here
  }

  /** Says no to a request of Codex's, in the words of its kind. */
  refuse({ id, method }) {
    if (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(method))
      this.send({ id, result: { decision: 'cancel' } });
    else if (['execCommandApproval', 'applyPatchApproval'].includes(method)) this.send({ id, result: { decision: 'abort' } });
    else this.send({ id, error: { code: -32601, message: 'not supported by gg-login' } });
  }

  interrupt(threadId, turnId) {
    this.send({ method: 'turn/interrupt', id: this.next++, params: { threadId, turnId } });
  }

  /** The greeting, the proof that no MCP server is on, and the sign-in. */
  async prepare(disabled, version) {
    await this.request(
      'initialize',
      { clientInfo: { name: 'gg-login', title: 'gg-login', version }, capabilities: { experimentalApi: true } },
      30,
    );
    this.send({ method: 'initialized' });
    await this.verifyNoMcp(disabled);
    const { account } = await this.request('account/read', {}, 30);
    if (!account || typeof account !== 'object') throw problem('signed_out', 'Codex is not signed in.');
  }

  /** Every MCP server the running Codex has must be one turned off here, with no tools. No answer counts as a no. */
  async verifyNoMcp(disabled) {
    const unsure = (why) => problem('unsafe', `Couldn't confirm that Codex's MCP servers are off (${why}).`);
    let cursor;
    for (let page = 0; page < 50; page++) {
      const got = await this.request('mcpServerStatus/list', { detail: 'toolsAndAuthOnly', ...(cursor ? { cursor } : {}) }, 30) //
        .catch((err) => Promise.reject(unsure(err.message)));
      if (!Array.isArray(got.data)) throw unsure('unexpected answer');
      for (const s of got.data) {
        const none = s?.tools === undefined || s?.tools === null || (typeof s.tools === 'object' && !Object.keys(s.tools).length);
        if (!disabled.includes(s?.name) || !none)
          throw problem('unsafe', `The Codex MCP server ${JSON.stringify(s?.name ?? '?')} is still on. Disable it in ~/.codex/config.toml.`);
      }
      cursor = got.nextCursor;
      if (!cursor) return;
    }
    throw unsure('too many pages');
  }
}

/** Codex's error in plain words: the message inside the API's JSON, and what to do about a model the plan lacks. */
function codexError(what, err, model) {
  const raw = typeof err?.message === 'string' && err.message ? err.message : 'unknown';
  let text = raw;
  let code = '';
  const at = raw.indexOf('{');
  if (at >= 0) {
    try {
      const body = JSON.parse(raw.slice(at, raw.lastIndexOf('}') + 1));
      const inner = body.error && typeof body.error === 'object' ? body.error : body;
      if (typeof inner.message === 'string' && inner.message.trim()) {
        const before = raw.slice(0, at).replace(/[\s:]+$/, '');
        text = (before ? `${before}: ` : '') + inner.message.trim();
        code = inner.code ?? '';
      }
    } catch {
      /* not JSON after all */
    }
  }
  let out = `${what}: ${text.slice(0, 300)}`;
  if (code === 'model_not_found' || /model_not_found|model is not supported|model[^.]{0,80}does not exist/i.test(raw))
    out += model
      ? ` The model asked for was "${model}". Leave it out so Codex picks one your plan includes.`
      : ' Check the "model" line in ~/.codex/config.toml.';
  return problem('failed', out);
}

let version = '';
let workdir = '';
/** Set once by gg-login: its version, and the empty folder Codex works in. */
export function setUp(options) {
  ({ version, workdir } = options);
}

export const live = new Set(); // every open Codex process, and Claude Code's (see ask-claude.mjs)
let open = null; // { key, server: Promise<Server> }

async function connect(bin, { args, servers }) {
  const key = JSON.stringify([bin, args]);
  while (open?.key === key) {
    const mine = open;
    const server = await mine.server.catch(() => null);
    if (server && !server.closed) return server;
    if (open === mine) open = null;
  }
  // Codex or its settings changed: calls that run now keep the old one until they end.
  reset();
  open = { key, server: launch(bin, args, servers) };
  return open.server;
}

async function launch(bin, args, servers) {
  await mkdir(workdir, { recursive: true, mode: 0o700 });
  const server = new Server(bin, args, workdir);
  try {
    await server.prepare(servers, version);
    return server;
  } catch (err) {
    server.close(); // also when signed out: it read the sign-in once
    throw err;
  }
}

/** Gets Codex ready before the first call. Sends nothing to a model. */
export async function warm(bin) {
  if (!trusted(bin)) throw untrusted(bin);
  await connect(bin, await lockdown(bin));
}

/** Ends the open Codex, so the next call reads the sign-in again. */
export function reset() {
  const old = open;
  open = null;
  old?.server.then((s) => s.retire(), () => {}); // prettier-ignore
}

/** Stops every open CLI as gg-login exits. */
export function stopNow() {
  for (const child of live) child.kill('SIGKILL');
}

export const untrusted = (bin) => problem('unsafe', `Other users of this computer could replace ${bin}, so gg-login won't use it.`);

// ── one call ────────────────────────────────────────────────────────────────────────────────────────────────────

const EFFORT = /^[a-z]{1,16}$/;
const TOOL = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const absent = (v) => v === undefined || v === null;
const text = (v, max) => typeof v === 'string' && v.length < max;

export function validAsk(s, MODEL) {
  return (
    isObject(s) &&
    ['claude', 'codex'].includes(s.cli) &&
    (absent(s.model) || MODEL.test(s.model)) &&
    text(s.prompt, 400_000) &&
    s.prompt.length > 0 &&
    (absent(s.system) || text(s.system, 400_000)) &&
    (absent(s.effort) || EFFORT.test(s.effort)) &&
    (absent(s.web) || typeof s.web === 'boolean') &&
    (absent(s.timeout_s) || (Number.isFinite(s.timeout_s) && s.timeout_s > 0 && s.timeout_s <= 3600)) &&
    (absent(s.images) ||
      (Array.isArray(s.images) &&
        s.images.length <= 16 &&
        s.images.every((i) => isObject(i) && /^image\/(jpeg|png|webp)$/.test(i.type ?? '') && typeof i.data === 'string'))) &&
    (absent(s.tool) ||
      (isObject(s.tool) &&
        TOOL.test(s.tool.name ?? '') &&
        text(s.tool.description, 10_000) &&
        isObject(s.tool.input) &&
        (absent(s.tool.reply) || text(s.tool.reply, 2000))))
  );
}

/** Answers one call. `emit` gets each event; aborting `signal` stops Codex too. */
export async function ask(bin, spec, { emit, signal }) {
  if (!trusted(bin)) throw untrusted(bin);
  const params = {
    baseInstructions: spec.system ?? '',
    sandbox: 'read-only',
    approvalPolicy: 'never',
    ephemeral: true,
    dynamicTools: spec.tool
      ? [{ type: 'function', name: spec.tool.name, description: spec.tool.description, inputSchema: spec.tool.input }]
      : [],
    config: { web_search: spec.web ? 'live' : 'disabled' },
    serviceName: 'gg-login',
    cwd: workdir,
    ...(spec.model ? { model: spec.model } : {}),
  };
  // Your Codex settings are read again for every call: an MCP server added since gets turned off too. That takes a
  // moment, so the thread starts meanwhile; nothing of the call's prompt or pictures is sent before it is done.
  const checked = lockdown(bin);
  checked.catch(() => {});
  const early = open;
  const guess = early?.server.then((s) => (s.closed ? null : s.request('thread/start', params, 60)));
  guess?.catch(() => {});
  const server = await connect(bin, await checked);
  const same = early && open === early;
  const started = (same && (await guess)) || (await server.request('thread/start', params, 60));
  const threadId = started.thread?.id;
  if (!threadId) throw problem('failed', 'Codex started no thread.');
  if (signal.aborted) throw problem('stopped', 'Stopped.');

  let turnId;
  let finished = false;
  let timer;
  const stop = () => call.fail(problem('stopped', 'Stopped.'));
  const call = {};
  const ended = new Promise((resolve, reject) => {
    call.fail = reject;
    call.message = (msg) => {
      try {
        if (!handle(msg)) return;
        resolve();
      } catch (err) {
        reject(err);
      }
      // it is over: nothing that came along with this message counts
      call.message = () => {};
    };
  });
  ended.catch(() => {});
  const seen = new Set();
  const handle = (msg) => {
    const { method, params: p = {} } = msg;
    if (msg.id !== undefined) {
      if (method !== 'item/tool/call' || !spec.tool || p.tool !== spec.tool.name || p.namespace) {
        server.refuse(msg);
        throw problem('unsafe', `Codex asked for ${method}, which isn't allowed; the call was stopped.`);
      }
      // Codex can deliver a call again: it is answered again and handed over once.
      const again = p.callId && seen.has(p.callId);
      seen.add(p.callId);
      const words = spec.tool.reply ?? 'Received. End your turn now.';
      server.send({ id: msg.id, result: { success: true, contentItems: [{ type: 'inputText', text: words }] } });
      if (!again) emit({ type: 'call', arguments: p.arguments ?? null });
      return false;
    }
    switch (method) {
      case 'item/started': {
        const kind = p.item?.type ?? 'nameless';
        if (!(ALLOWED_ITEMS.includes(kind) || (spec.web && kind === 'webSearch')) || (kind === 'dynamicToolCall' && p.item.tool !== spec.tool?.name))
          throw problem('unsafe', `Codex started a ${kind} step, which isn't allowed; the call was stopped.`);
        break;
      }
      case 'item/agentMessage/delta':
        if (p.delta) emit({ type: 'text', text: String(p.delta) });
        break;
      case 'thread/tokenUsage/updated': {
        const last = p.tokenUsage?.last;
        if (last) emit({ type: 'usage', input_tokens: last.inputTokens, output_tokens: last.outputTokens });
        break;
      }
      case 'error':
        // Codex tries again by itself: the text so far belongs to the attempt that failed.
        if (!p.willRetry) throw codexError('Codex error', p.error, spec.model);
        emit({ type: 'retry' });
        break;
      case 'turn/completed':
        finished = true;
        if (p.turn?.status === 'failed') throw codexError('Codex turn failed', p.turn.error, spec.model);
        return true;
    }
    return false;
  };

  server.threads.set(threadId, call);
  signal.addEventListener('abort', stop);
  try {
    timer = setTimeout(() => call.fail(problem('timeout', `Codex took longer than ${limitOf(spec)} s.`)), limitOf(spec) * 1000);
    const input = (spec.images ?? []).map((i) => ({ type: 'image', url: `data:${i.type};base64,${i.data}` }));
    input.push({ type: 'text', text: spec.prompt, text_elements: [] });
    const turn = server.request('turn/start', { threadId, input, ...(spec.effort ? { effort: spec.effort } : {}) }, 60);
    turn.then((r) => (turnId = r.turn?.id), call.fail);
    await ended;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    server.threads.delete(threadId);
    if (!finished && !server.closed) {
      if (turnId) server.interrupt(threadId, turnId);
      else server.abandoned.add(threadId);
    }
  }
}

// ── signing in ──────────────────────────────────────────────────────────────────────────────────────────────────

/** How Codex is signed in: 'chatgpt', 'api_key', 'none', or null when it doesn't say. Its words are dropped. */
export function signIn(bin) {
  return new Promise((resolve) => {
    if (!trusted(bin)) return resolve(null);
    const child = start(bin, ['login', 'status'], homedir());
    let out = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), COMMAND_LIMIT_MS);
    child.stdin.on('error', () => {});
    child.stdin.end();
    for (const s of [child.stdout, child.stderr]) s.on('data', (c) => (out += c));
    child.on('error', () => resolve(null));
    child.on('close', (code, killed) => {
      clearTimeout(timer);
      out = out.toLowerCase();
      if (killed) resolve(null);
      else if (code !== 0 || out.includes('not logged in')) resolve('none');
      else resolve(out.includes('chatgpt') ? 'chatgpt' : out.includes('api key') ? 'api_key' : null);
    });
  });
}

/** Runs a CLI's own sign-in, which opens the browser. The CLI keeps the sign-in itself. Resolves to whether it worked. */
export function runLogIn(bin, args, more) {
  if (!trusted(bin)) return Promise.reject(untrusted(bin));
  return new Promise((resolve) => {
    const child = start(bin, args, homedir(), more);
    const timer = setTimeout(() => child.kill('SIGKILL'), 10 * 60_000);
    child.stdin.on('error', () => {});
    child.stdout.resume();
    child.stderr.resume();
    child.on('error', () => (clearTimeout(timer), resolve(false)));
    child.on('close', (code) => (clearTimeout(timer), resolve(code === 0)));
  });
}

let signingIn = null;

/** Signs in to Codex, once at a time. */
export function logIn(bin) {
  signingIn ??= runLogIn(bin, ['login']).finally(() => {
    signingIn = null;
    reset();
  });
  return signingIn;
}
