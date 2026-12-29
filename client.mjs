// The browser (or Node 18+) side of gg-login: find it, run a CLI turn on it, and read back the files it made.
// No dependencies; works anywhere `fetch` and streams do.

export const DEFAULT_URL = 'http://127.0.0.1:5180';

/** The command your users run to start gg-login for your site, from npm (needs Node 18+). */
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
 * @param {{ url?: string, local?: boolean }} [options] `local: true` from a program on the same computer (not a
 * web page): it sends the header gg-login takes as proof the caller isn't a site.
 */
export function createClient({ url = DEFAULT_URL, local = false } = {}) {
  const headers = local ? { 'x-gg-login-client': '1' } : {};
  // Chrome leaves Origin off an extension's GETs, so gg-login couldn't tell which extension is asking.
  const method = globalThis.location?.protocol === 'chrome-extension:' ? 'POST' : 'GET';
  const reading = { method, cache: 'no-store', headers };

  async function health(signal) {
    try {
      const res = await fetch(`${url}/health`, { ...reading, signal });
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
      res = await fetch(`${url}${route}`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(spec),
        signal,
      });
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
      const res = await fetch(`${url}${route}`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ cli }),
      });
      return res.ok ? await res.json() : { ok: false, error: res.status === 403 ? 'not_allowed' : 'failed' };
    } catch {
      return { ok: false, error: 'failed', message: 'Lost contact with gg-login.' };
    }
  }

  const warm = (cli = 'codex') => command('/warm', cli);
  const login = (cli = 'codex') => command('/login', cli);

  async function files(workspace) {
    const res = await fetch(`${url}/files?workspace=${encodeURIComponent(workspace)}`, reading);
    if (!res.ok) return [];
    return (await res.json()).files ?? [];
  }

  async function file(workspace, path) {
    const q = `workspace=${encodeURIComponent(workspace)}&path=${encodeURIComponent(path)}`;
    const res = await fetch(`${url}/file?${q}`, reading);
    return res.ok ? res.blob() : null;
  }

  async function changes(workspace) {
    const res = await fetch(`${url}/changes?workspace=${encodeURIComponent(workspace)}`, reading);
    return res.ok ? res.json() : null;
  }

  return { url, health, run, ask, warm, login, files, file, changes };
}
