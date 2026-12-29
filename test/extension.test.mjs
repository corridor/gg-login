import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createClient } from '../client.mjs';

const APPROVED = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const OTHER = 'chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba';
const port = 6000 + (process.pid % 500);
const url = `http://127.0.0.1:${port}`;
const dir = mkdtempSync(path.join(tmpdir(), 'gg-extension-test-'));
let child;
let approval;

/** `fetch` as Chrome does it for an extension with 127.0.0.1 in its host_permissions: no Origin on a GET. */
const chromeFetch = (origin) => (to, { method = 'GET', headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const sent = { ...headers, 'sec-fetch-site': 'none', 'sec-fetch-mode': 'cors', ...(method === 'GET' ? {} : { origin }) };
    const req = http.request(to, { method, headers: sent }, async (res) => {
      const chunks = [];
      for await (const c of res) chunks.push(c);
      resolve(new Response(Buffer.concat(chunks), { status: res.statusCode }));
    });
    req.on('error', reject);
    req.end(body);
  });

/** Runs `fn` as if inside that extension. */
async function inExtension(origin, fn) {
  const { fetch } = globalThis;
  globalThis.fetch = chromeFetch(origin);
  globalThis.location = { protocol: 'chrome-extension:', origin };
  try {
    return await fn();
  } finally {
    globalThis.fetch = fetch;
    delete globalThis.location;
  }
}

before(async () => {
  const program = new URL('../bin/gg-login.mjs', import.meta.url).pathname;
  // the command the extension shows, as the user runs it
  const command = await inExtension(APPROVED, () => createClient({ url }).startCommand());
  approval = command.split(' ').at(-1);
  child = spawn(process.execPath, [program, '--port', port, '--allow', approval], {
    env: { HOME: dir, PATH: '/usr/bin:/bin', GG_LOGIN_HOME: path.join(dir, 'home'), TMPDIR: dir },
    stdio: 'ignore',
    detached: true, // no terminal, so it never asks in the one running the tests
  });
  const gg = createClient({ url, local: true, home: path.join(dir, 'home') });
  for (let i = 0; i < 400 && !(await gg.health()); i++) await sleep(50);
});
after(() => {
  child.kill();
  rmSync(dir, { recursive: true, force: true });
});

test('an approved extension is recognized, although Chrome leaves Origin off its GETs', () =>
  inExtension(APPROVED, async () => {
    const health = await createClient({ url }).health();
    assert.equal(health.allowed, true);
    assert.ok(health.clis);
    assert.match(approval, /^chrome-extension:\/\/[a-p]{32}#[0-9a-f]{32}$/);
    assert.equal((await createClient({ url }).code()).toLowerCase(), approval.split('#')[1].slice(0, 6));
  }));

test('an extension nobody approved is refused, and gg-login knows which one asked', () =>
  inExtension(OTHER, async () => {
    const gg = createClient({ url });
    const first = await gg.health();
    assert.equal(first.allowed, false);
    assert.equal(first.clis, undefined);
    await sleep(100);
    assert.equal((await gg.health()).denied, true); // no terminal to ask in, so it was turned down by name
  }));

test('an extension cannot pass as a program on this computer', () =>
  inExtension(OTHER, async () => {
    const headers = { 'x-gg-login-client': '1' };
    assert.equal((await fetch(`${url}/health`, { headers })).status, 401);
    assert.equal((await fetch(`${url}/files?workspace=none1234`, { headers })).status, 401);
  }));

test('a program on this computer still needs no approval', async () => {
  assert.equal((await createClient({ url, local: true, home: path.join(dir, 'home') }).health()).allowed, true);
});

test('an extension that writes the approved address on its requests is still refused', () =>
  inExtension(APPROVED, async () => {
    const health = await (await fetch(`${url}/health`, { method: 'POST' })).json();
    assert.equal(health.allowed, false);
    assert.equal((await fetch(`${url}/files?workspace=none1234`, { method: 'POST' })).status, 403);
  }));

test('web pages still use GET, which older versions of gg-login understand', async () => {
  const { fetch } = globalThis;
  const methods = [];
  // a gg-login from before 0.8.0 knows no sessions
  globalThis.fetch = async (to, init) =>
    to.endsWith('/session') ? new Response('{}', { status: 404 }) : (methods.push(init.method ?? 'GET'), fetch(to, init));
  globalThis.location = { protocol: 'https:', origin: 'https://app.example.com' };
  try {
    const gg = createClient({ url });
    await gg.health();
    await gg.files('none1234');
  } finally {
    globalThis.fetch = fetch;
    delete globalThis.location;
  }
  assert.deepEqual(methods, ['GET', 'GET']);
});
