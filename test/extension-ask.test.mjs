import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { ask, serveContentScripts } from '../extension/background.mjs';

const health = { allowed: true, can: ['ask', 'ask_claude', 'ask_web'], clis: { claude: { found: true, models: [{ id: 'opus' }, { id: 'haiku' }] }, codex: { found: true, models: [{ id: 'gpt' }] } } };
const saved = { cli: 'claude', model: 'haiku' };
let kept, tabs, did, listener, asked, now, reply;

const client = {
  health: async () => now,
  async ask(spec, { signal, onEvent }) {
    asked.push(spec);
    for (const event of reply.events) onEvent(event);
    if (reply.wait) await new Promise((resolve) => signal.addEventListener('abort', resolve));
    return { type: 'exit', error: reply.wait ? 'stopped' : (reply.error ?? null), message: reply.message };
  },
};
const says = (...words) => words.map((text) => ({ type: 'text', text }));

beforeEach(() => {
  kept = { 'gg-login': saved };
  tabs = new Set();
  did = [];
  asked = [];
  now = health;
  reply = { events: says('Hel', 'lo') };
  globalThis.chrome = {
    storage: { local: { get: async (key) => ({ [key]: kept[key] }) } },
    action: { getPopup: async () => 'chrome-extension://x/popup.html' },
    tabs: {
      create: async (options) => (did.push(['open', options.url, options.openerTabId]), tabs.add(7), { id: 7 }),
      get: async (id) => (tabs.has(id) ? { id } : Promise.reject(new Error('No tab'))),
      remove: async (id) => (did.push(['close', id]), tabs.delete(id)),
      update: async (id) => did.push(['back to', id]),
    },
    runtime: { onConnect: { addListener: (fn) => (listener = fn) } },
  };
});
afterEach(() => delete globalThis.chrome);

for (const choice of [saved, { cli: 'codex', model: 'gpt' }])
  test(`${choice.cli}: a question in, the whole answer out, with the user’s own choice`, async () => {
    kept = { 'gg-login': choice };
    const seen = [];
    assert.equal(await ask('Hi', { client, onText: (t) => seen.push(t) }), 'Hello');
    assert.deepEqual(asked, [{ ...choice, prompt: 'Hi' }]);
    assert.deepEqual(seen, ['Hel', 'Hello']);
    assert.deepEqual(did, []);
  });

test('text from before a retry is dropped', async () => {
  reply = { events: [...says('wrong'), { type: 'retry' }, ...says('right')] };
  assert.equal(await ask({ prompt: 'Hi', web: true }, { client }), 'right');
});

test('the user’s model isn’t used with another CLI', async () => {
  await ask({ prompt: 'Hi', cli: 'codex' }, { client });
  assert.equal(asked[0].cli, 'codex');
  assert.equal(asked[0].model, undefined);
});

test('a failure is thrown, with words for the user', async () => {
  reply = { events: [], error: 'failed', message: 'You reached your limit.' };
  await assert.rejects(ask('Hi', { client }), { code: 'failed', message: 'You reached your limit.' });
  reply = { events: [], error: 'timeout' };
  await assert.rejects(ask('Hi', { client }), { code: 'timeout', message: 'It took too long.' });
  now = { ...health, can: ['ask'] };
  await assert.rejects(ask('Hi', { client }), { code: 'too_old' });
});

test('not connected: opens one page for all questions, then asks them and goes back', async () => {
  kept = {};
  const from = { id: 3, index: 0 };
  const both = Promise.all([ask('One', { client, from }), ask('Two', { client, from })]);
  setTimeout(() => (kept = { 'gg-login': saved }), 200);
  assert.deepEqual(await both, ['Hello', 'Hello']);
  assert.deepEqual(did.map(([what]) => what), ['open', 'close', 'back to']);
  assert.equal(did[0][2], 3);
});

test('disconnected on purpose: nothing is asked without the user', async () => {
  kept = {};
  await assert.rejects(ask('Hi', { client, connect: false }), { code: 'not_connected' });
  assert.deepEqual([asked, did], [[], []]);
});

test('closing the page to connect on gives up', async () => {
  now = null;
  const asking = ask('Hi', { client });
  setTimeout(() => tabs.clear(), 200);
  await assert.rejects(asking, { code: 'not_connected' });
});

test('aborting ends the wait and the question', async () => {
  kept = {};
  await assert.rejects(ask('Hi', { client, signal: AbortSignal.timeout(50) }), { code: 'stopped' });
  tabs.clear();
  kept = { 'gg-login': saved };
  reply = { events: says('Hel'), wait: true };
  await assert.rejects(ask('Hi', { client, signal: AbortSignal.timeout(50) }), { code: 'stopped' });
});

test('a content script gets the same through the background', async () => {
  await import('../extension/content.js');
  serveContentScripts({ client });
  globalThis.chrome.runtime.connect = ({ name }) => {
    const ends = [0, 1].map(() => ({ message: [], gone: [] }));
    const side = (me, other) => ({
      name,
      sender: { tab: { id: 3, index: 0 } },
      postMessage: (msg) => queueMicrotask(() => ends[other].message.forEach((fn) => fn(structuredClone(msg)))),
      disconnect: () => ends[other].gone.forEach((fn) => fn()),
      onMessage: { addListener: (fn) => ends[me].message.push(fn) },
      onDisconnect: { addListener: (fn) => ends[me].gone.push(fn) },
    });
    listener(side(1, 0));
    return side(0, 1);
  };
  const seen = [];
  assert.equal(await ggLogin.ask('Hi', { onText: (t) => seen.push(t) }), 'Hello');
  assert.deepEqual(seen, ['Hel', 'Hello']);
  assert.equal((await ggLogin.health()).allowed, true);
  reply = { events: [], error: 'busy' };
  await assert.rejects(ggLogin.ask('Hi'), { code: 'busy' });
  reply = { events: [], wait: true };
  await assert.rejects(ggLogin.ask('Hi', { signal: AbortSignal.timeout(50) }), { code: 'stopped' });
  kept = {};
  await assert.rejects(ggLogin.ask('Hi', { connect: false }), { code: 'not_connected' });
});
