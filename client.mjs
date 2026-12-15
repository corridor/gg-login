// The browser (or Node 18+) side of gg-login: find it, run a CLI turn on it, and read back the files it made.
// No dependencies; works anywhere `fetch` and streams do.

export const DEFAULT_URL = 'http://127.0.0.1:5180';

/** Where gg-login can be downloaded as one file. Until it is on npm, GG Skills serves the current release. */
export const DOWNLOAD_URL = 'https://ggskills.genguardx.ai/gg-login.mjs';

/** The command your users run to start gg-login for your site (downloads it, so it needs only Node 18+). */
export const startCommand = (origin = globalThis.location?.origin, url = DOWNLOAD_URL) =>
  `curl -fsSL ${url} | node --input-type=module -${origin ? ` --allow ${origin}` : ''}`;

/**
 * @param {{ url?: string, local?: boolean }} [options] `local: true` from a program on the same computer (not a
 * web page): it sends the header gg-login takes as proof the caller isn't a site.
 */
export function createClient({ url = DEFAULT_URL, local = false } = {}) {
  const headers = local ? { 'x-gg-login-client': '1' } : {};

  async function health(signal) {
    try {
      const res = await fetch(`${url}/health`, { signal, cache: 'no-store', headers });
      if (!res.ok) return null;
      const body = await res.json();
      return body?.ok && body.name === 'gg-login' ? body : null;
    } catch {
      return null;
    }
  }

  async function run(spec, { signal, onLine } = {}) {
    let exit = { type: 'exit', exit_code: null, error: 'failed', message: 'Lost contact with gg-login.' };
    let res;
    try {
      res = await fetch(`${url}/run`, {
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
          if (msg.type === 'line' && typeof msg.line === 'string') onLine?.(msg.line);
          else if (msg.type === 'exit') exit = msg;
        }
      }
    } catch {
      if (signal?.aborted) return { ...exit, error: 'stopped', message: undefined };
    }
    return exit;
  }

  async function files(workspace) {
    const res = await fetch(`${url}/files?workspace=${encodeURIComponent(workspace)}`, { cache: 'no-store', headers });
    if (!res.ok) return [];
    return (await res.json()).files ?? [];
  }

  async function file(workspace, path) {
    const q = `workspace=${encodeURIComponent(workspace)}&path=${encodeURIComponent(path)}`;
    const res = await fetch(`${url}/file?${q}`, { cache: 'no-store', headers });
    return res.ok ? res.blob() : null;
  }

  return { url, health, run, files, file };
}
