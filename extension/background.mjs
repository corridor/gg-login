// For an extension's background service worker: asks with what the user picked when they connected, and answers the
// extension's own content scripts (see content.js), so that no web site has to be approved.
import { createClient } from '../client.mjs';
import { answer, askError, pick, savedChoice } from '../panel.mjs';

const CAN_ASK = { claude: 'ask_claude', codex: 'ask' }; // what gg-login has to know for each CLI
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** What the user picked, and gg-login's status, once both are there. Until they pick, gg-login isn't asked anything. */
async function connected(client) {
  const saved = await savedChoice();
  const health = saved && (await client.health());
  const choice = health?.allowed ? pick(health, saved) : null;
  return choice && choice.cli === saved.cli ? { choice, health } : null;
}

/** The page to connect on: ours, or the extension's own popup when a bundler left ours out. */
async function connectPage() {
  const page = new URL('./connect.html', import.meta.url).href;
  const there = await fetch(page).then((res) => res.ok, () => false);
  return there ? page : await chrome.action.getPopup({});
}

let connecting = null; // one tab, however many questions wait for it

/** Opens the page to connect on, waits for the user, and brings them back to `from`, the tab they were on. */
function connect(client, from) {
  return (connecting ??= (async () => {
    const tab = await chrome.tabs.create({ url: await connectPage(), ...(from && { openerTabId: from.id, index: from.index + 1 }) });
    let ready;
    while (!(ready = await connected(client))) {
      await sleep(1000);
      // this also keeps Chrome from stopping the background while the user is in the terminal
      if (!(await chrome.tabs.get(tab.id).catch(() => null))) throw askError('not_connected');
    }
    await sleep(800); // long enough to see that it worked
    await chrome.tabs.remove(tab.id).catch(() => {});
    if (from) await chrome.tabs.update(from.id, { active: true }).catch(() => {});
    return ready;
  })().finally(() => (connecting = null)));
}

const aborted = (signal) =>
  new Promise((_, reject) => {
    const stop = () => reject(askError('stopped'));
    if (signal?.aborted) stop();
    signal?.addEventListener('abort', stop, { once: true });
  });

/**
 * Asks the user's own Claude or ChatGPT and resolves with the answer. When the user isn't connected, it opens the page
 * to connect on and asks once they are; with `connect: false` it throws instead. Throws an Error with a `code`.
 */
export async function ask(question, { connect: open = true, client = createClient(), from, ...options } = {}) {
  const ready = await Promise.race([
    aborted(options.signal),
    (async () => {
      const now = await connected(client);
      if (!now && !open) throw askError('not_connected');
      return now ?? connect(client, from);
    })(),
  ]);
  const spec = typeof question === 'string' ? { prompt: question } : question;
  const cli = spec.cli ?? ready.choice.cli;
  const needs = [CAN_ASK[cli], spec.web && 'ask_web'].filter(Boolean);
  if (needs.some((n) => !ready.health.can?.includes(n))) throw askError('too_old');
  return answer(client, ready.choice, spec, options);
}

/** Lets this extension's content scripts use `ggLogin`. Call it once, at the top of the background script. */
export function serveContentScripts({ client = createClient() } = {}) {
  // Only this extension's own scripts reach onConnect; web pages and other extensions don't.
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'gg-login') return;
    const stopped = new AbortController();
    port.onDisconnect.addListener(() => stopped.abort());
    const post = (msg) => stopped.signal.aborted || port.postMessage(msg);
    port.onMessage.addListener(async ({ call, question, connect }) => {
      if (call === 'health') return post({ done: await client.health(stopped.signal) });
      if (call !== 'ask') return;
      try {
        const done = await ask(question, {
          connect,
          client,
          from: port.sender?.tab,
          signal: stopped.signal,
          onText: (text) => post({ text }),
          onEvent: (event) => post({ event }),
        });
        post({ done });
      } catch (err) {
        post({ failed: { code: err.code ?? 'failed', message: err.message } });
      }
    });
  });
}
