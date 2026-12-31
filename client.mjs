// The browser (or Node 18+) side of gg-login: find it, run a CLI turn on it, and read back the files it made.
// No dependencies; works anywhere `fetch` and streams do.

export const DEFAULT_URL = 'http://127.0.0.1:5180';

// ── proving who is calling ──────────────────────────────────────────────────────────────────────────────────────
// This site or extension has a private key of its own in the browser's storage, which not even its own code can read
// out. The user approves the key's fingerprint, and gg-login asks for a signature before it lets anyone in.

const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' };
const base64url = (buffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const settled = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function findKeys() {
  const { subtle } = globalThis.crypto;
  const generate = () => subtle.generateKey(ALGORITHM, false, ['sign', 'verify']);
  if (!globalThis.indexedDB) return generate(); // not a browser: for as long as this runs
  const opening = indexedDB.open('gg-login', 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore('keys');
  const db = await settled(opening);
  try {
    const saved = await settled(db.transaction('keys').objectStore('keys').get('key'));
    if (saved) return saved;
    const made = await generate();
    // another tab may have made one meanwhile: the first one stays
    const keys = db.transaction('keys', 'readwrite').objectStore('keys');
    return (await settled(keys.get('key'))) ?? (await settled(keys.put(made, 'key')), made);
  } finally {
    db.close();
  }
}

let identity = null;
/** This site's key, made the first time. Null where the browser has no cryptography: on plain http, except localhost. */
function whoAmI() {
  identity ??= (async () => {
    const { subtle } = globalThis.crypto ?? {};
    if (!subtle) return null;
    const { privateKey, publicKey } = await findKeys();
    const raw = await subtle.exportKey('raw', publicKey);
    const hash = [...new Uint8Array(await subtle.digest('SHA-256', raw))];
    const fingerprint = hash.map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
    return { privateKey, publicKey: base64url(raw), fingerprint };
  })().catch(() => {
    identity = null;
    return null;
  });
  return identity;
}

/** For a program: the token gg-login keeps in a file that only this user can read. */
async function readLocalToken(url, home) {
  try {
    const node = (name) => import(/* @vite-ignore */ /* webpackIgnore: true */ `node:${name}`);
    const [{ readFile }, { homedir }, { join }] = await Promise.all(['fs/promises', 'os', 'path'].map(node));
    const folder = home ?? globalThis.process.env.GG_LOGIN_HOME ?? join(homedir(), '.gg-login');
    return await readFile(join(folder, `local-${new URL(url).port}`), 'utf8');
  } catch {
    return null;
  }
}

/**
 * The command your users run to start gg-login for your site, from npm (needs Node 18+). Prefer `client.startCommand()`:
 * its command also approves this browser's key, so gg-login has nothing left to ask.
 */
export const startCommand = (origin = globalThis.location?.origin) =>
  `npx -y gg-login@latest${origin ? ` --allow ${origin}` : ''}`;

/**
 * Chrome stops an extension's background worker after 30 quiet seconds, even in the middle of a call. Using one of
 * Chrome's own functions counts as activity, so a call does that until it ends. Does nothing anywhere else.
 */
function stayAwake() {
  const runtime = globalThis.document ? null : globalThis.chrome?.runtime;
  if (!runtime?.getPlatformInfo) return () => {};
  const timer = setInterval(() => runtime.getPlatformInfo(() => {}), 20_000);
  return () => clearInterval(timer);
}

/**
 * @param {{ url?: string, local?: boolean, home?: string }} [options] `local: true` from a program on the same
 * computer (not a web page): it needs no approval. `home` is where gg-login keeps its files, if not ~/.gg-login.
 */
export function createClient({ url = DEFAULT_URL, local = false, home } = {}) {
  // Chrome leaves Origin off an extension's GETs, so gg-login couldn't tell which extension is asking.
  const method = globalThis.location?.protocol === 'chrome-extension:' ? 'POST' : 'GET';
  const reading = { method, cache: 'no-store' };
  const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  let pass = null; // the header that says who is calling, once gg-login gave it
  let signingIn = null;

  async function signIn() {
    if (local) {
      // Without a token it is a gg-login from before 0.8.0, which takes anything here, or one that is still starting,
      // which answers 401 until its token is there.
      return { 'x-gg-login-client': (await readLocalToken(url, home)) || '1' };
    }
    const me = await whoAmI();
    if (!me) return null;
    const post = async (body) => {
      const res = await fetch(`${url}/session`, json(body));
      return res.ok ? res.json() : null; // null from a gg-login before 0.8.0, which goes by the address alone
    };
    const asked = await post({});
    if (!asked?.challenge) return null;
    const origin = globalThis.location?.origin;
    const said = new TextEncoder().encode(`gg-login\n${origin}\n${new URL(url).host}\n${asked.challenge}`);
    const signature = base64url(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, me.privateKey, said));
    // an extension's address says nothing to a person, so gg-login's app shows its name too
    const name = globalThis.chrome?.runtime?.getManifest?.().name;
    const got = await post({ publicKey: me.publicKey, challenge: asked.challenge, signature, ...(name ? { name } : {}) });
    return got?.token ? { 'x-gg-login-session': got.token } : null;
  }

  /** `fetch` as this site or program. It signs in first, and again once gg-login has been restarted. */
  async function request(route, init) {
    for (let again = false; ; again = true) {
      signingIn ??= pass ? null : signIn().finally(() => (signingIn = null));
      if (signingIn) pass = await signingIn;
      const used = pass;
      const res = await fetch(`${url}${route}`, { ...init, headers: { ...init.headers, ...used } });
      if (res.status !== 401 || again) return res;
      if (pass === used) pass = null;
    }
  }

  async function health(signal) {
    try {
      const res = await request('/health', { ...reading, signal });
      if (!res.ok) return null;
      const body = await res.json();
      return body?.ok && body.name === 'gg-login' ? body : null;
    } catch {
      return null;
    }
  }

  /** Posts JSON and passes on each event of the answer until its exit. */
  async function stream(...call) {
    const rest = stayAwake();
    try {
      return await answer(...call);
    } finally {
      rest();
    }
  }

  async function answer(route, spec, signal, onEvent) {
    let exit = { type: 'exit', exit_code: null, error: 'failed', message: 'Lost contact with gg-login.' };
    let res;
    try {
      res = await request(route, { ...json(spec), signal });
    } catch (err) {
      if (signal?.aborted) return { ...exit, error: 'stopped', message: undefined };
      return exit;
    }
    if (!res.ok || !res.body) {
      const error = res.status === 403 ? 'not_allowed' : res.status === 429 ? 'busy' : 'failed';
      return { ...exit, error, message: `gg-login answered ${res.status}` };
    }
    try {
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let nl = buffer.indexOf('\n');
        while (nl >= 0) {
          const raw = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          nl = buffer.indexOf('\n');
          if (!raw.trim()) continue;
          const msg = JSON.parse(raw);
          if (msg.type === 'exit') exit = msg;
          else onEvent(msg);
        }
      }
    } catch {
      if (signal?.aborted) return { ...exit, error: 'stopped', message: undefined };
    }
    return exit;
  }

  const run = (spec, { signal, onLine } = {}) =>
    stream('/run', spec, signal, (msg) => {
      if (msg.type === 'line' && typeof msg.line === 'string') onLine?.(msg.line);
    });

  const ask = (spec, { signal, onEvent } = {}) => stream('/ask', spec, signal, (msg) => onEvent?.(msg));

  async function command(route, cli) {
    try {
      const res = await request(route, json({ cli }));
      return res.ok ? await res.json() : { ok: false, error: res.status === 403 ? 'not_allowed' : 'failed' };
    } catch {
      return { ok: false, error: 'failed', message: 'Lost contact with gg-login.' };
    }
  }

  const warm = (cli = 'codex') => command('/warm', cli);
  const login = (cli = 'codex') => command('/login', cli);

  async function files(workspace) {
    const res = await request(`/files?workspace=${encodeURIComponent(workspace)}`, reading);
    if (!res.ok) return [];
    return (await res.json()).files ?? [];
  }

  async function file(workspace, path) {
    const q = `workspace=${encodeURIComponent(workspace)}&path=${encodeURIComponent(path)}`;
    const res = await request(`/file?${q}`, reading);
    return res.ok ? res.blob() : null;
  }

  async function changes(workspace) {
    const res = await request(`/changes?workspace=${encodeURIComponent(workspace)}`, reading);
    return res.ok ? res.json() : null;
  }

  /** The start of this browser's key, as gg-login shows it when it asks the user. Null when there's no key. */
  const code = async () => (await whoAmI())?.fingerprint.slice(0, 6).toUpperCase() ?? null;

  /** The command that starts gg-login with this site, in this browser, already approved. */
  async function startWith() {
    const me = await whoAmI();
    return startCommand() + (me && globalThis.location?.origin ? `#${me.fingerprint}` : '');
  }

  return { url, startCommand: startWith, code, health, run, ask, warm, login, files, file, changes };
}
