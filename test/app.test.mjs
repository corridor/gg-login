// gg-login as the Mac app runs it: a process of its own, over the channel between the two.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it as test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { cleanName, spoken } from '../bin/app.mjs';
import { makeSite } from '../fixtures/site.mjs';

const running = [];
after(() => running.forEach((a) => (a.child.kill('SIGKILL'), rmSync(a.dir, { recursive: true, force: true }))));

const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

async function until(what, check) {
  for (let i = 0; i < 400; i++) {
    const found = await check();
    if (found) return found;
    await sleep(50); // starting can take a while when many tests do it at once
  }
  assert.fail(`never happened: ${what}`);
}

async function app({ mode = 'ok', dir = mkdtempSync(path.join(tmpdir(), 'gg-app-')), port } = {}) {
  const bin = path.join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  for (const cli of ['claude', 'codex']) {
    const file = path.join(bin, cli);
    copyFileSync(new URL(`../fixtures/${cli}-stub.mjs`, import.meta.url), `${file}.mjs`);
    writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${file}.mjs" "$@"\n`);
    chmodSync(file, 0o755);
  }
  writeFileSync(path.join(bin, 'mode'), mode);
  port ??= await freePort();
  const env = { HOME: dir, PATH: `${bin}:/usr/bin:/bin`, GG_LOGIN_HOME: path.join(dir, 'home'), TMPDIR: dir, GG_LOGIN_APP: '1' };
  const child = fork(new URL('../bin/gg-login.mjs', import.meta.url), ['--port', port], { env, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const a = { dir, bin, port, child, url: `http://127.0.0.1:${port}`, got: [] };
  child.on('message', (m) => a.got.push(m));
  a.last = (type) => a.got.findLast((m) => m.type === type);
  a.send = (type, more) => child.send({ type, ...more });
  a.saved = () => JSON.parse(readFileSync(path.join(dir, 'home', 'allowed-origins.json'), 'utf8'));
  running.push(a);
  let ended = false;
  child.on('exit', () => (ended = true));
  await until('gg-login started', () => (assert.ok(!ended, 'gg-login ended'), a.last('ready') ?? a.last('failed')));
  return a;
}

/** What a site does: signs in, then calls. */
async function visit(a, site, name) {
  const post = (route, body, token) =>
    fetch(a.url + route, { method: 'POST', headers: { 'content-type': 'application/json', origin: site.origin, ...(token ? { 'x-gg-login-session': token } : {}) }, body: JSON.stringify(body) });
  let { token, proof } = await site.signIn(a.url);
  if (name) {
    // the same proof again with a name needs a fresh challenge, so the site signs in a second time
    ({ token } = await site.signIn(a.url, { name }));
  }
  assert.ok(token && proof);
  return { health: async () => (await post('/health', {}, token)).json(), ask: (spec) => post('/ask', { cli: 'claude', prompt: 'Hello?', ...spec }, token), run: (spec) => post('/run', spec, token) };
}

const EXTENSION = `chrome-extension://${'abcdefghijklmnop'.repeat(2)}`;

describe('the Mac app', { concurrency: 4 }, () => {
  test('a new site waits for the window, works once allowed, and is remembered', async () => {
    const a = await app();
    const site = await makeSite('https://one.example.com');
    const v = await visit(a, site);
    const first = await v.health();
    assert.equal(first.allowed, false);
    assert.equal(first.app, true);
    const { asking } = await until('it asks', () => a.last('asking')?.asking.length && a.last('asking'));
    assert.deepEqual(asking, [{ origin: site.origin, name: '', extension: false, id: site.approval, code: site.approval.split('#')[1].slice(0, 6).toUpperCase() }]);
    assert.equal((await v.ask()).status, 403);
    a.send('answer', { id: site.approval, allow: true });
    await until('allowed', async () => (await v.health()).allowed);
    await until('saved', () => existsSync(path.join(a.dir, 'home', 'allowed-origins.json')) && a.saved().includes(site.approval));
    assert.deepEqual(a.last('asking').asking, []);
    assert.deepEqual(a.last('apps').apps, [{ origin: site.origin, name: '', extension: false, on: true }]);
  });

  test('a refused site is listed as off, stays so after a restart, and can be switched on', async () => {
    const a = await app();
    const site = await makeSite('https://two.example.com');
    await (await visit(a, site)).health();
    await until('it asks', () => a.last('asking')?.asking.length);
    a.send('answer', { id: site.approval, allow: false });
    await until('off', () => a.last('apps')?.apps[0]?.on === false);
    await until('kept', () => existsSync(path.join(a.dir, 'home', 'apps.json')));
    assert.deepEqual(a.saved(), []); // an older gg-login must not take it for approved
    a.child.kill('SIGKILL');
    const b = await app({ dir: a.dir });
    const v = await visit(b, site);
    const health = await v.health();
    assert.deepEqual([health.allowed, health.denied], [false, true]);
    assert.deepEqual(b.last('asking').asking, []); // it doesn't ask again
    b.send('switch', { origin: site.origin, on: true });
    await until('allowed', async () => (await v.health()).allowed);
  });

  test('another key for a switched-off address gets nothing when it is switched on', async () => {
    const a = await app();
    const site = await makeSite('https://three.example.com');
    await (await visit(a, site)).health();
    a.send('answer', { id: site.approval, allow: false });
    await until('off', () => a.last('apps')?.apps[0]?.on === false);
    const other = await visit(a, await makeSite(site.origin));
    assert.equal((await other.health()).denied, true);
    a.send('switch', { origin: site.origin, on: true });
    await until('on', () => a.last('apps').apps[0].on);
    assert.equal((await other.health()).allowed, false);
  });

  test('a question shows as it goes, with its answer', async () => {
    const a = await app();
    const site = await makeSite('https://four.example.com');
    const v = await visit(a, site);
    await v.health();
    a.send('answer', { id: site.approval, allow: true });
    await until('allowed', async () => (await v.health()).allowed);
    const tool = { name: 'act', description: 'Act.', input: { type: 'object' }, reply: 'Got it.' };
    const res = await v.ask({ prompt: 'What is this?', tool });
    assert.match(await res.text(), /"error":null/);
    const ended = await until('ended', () => a.last('ended'));
    const started = a.last('started');
    assert.deepEqual([started.origin, started.cli, started.question, started.id], [site.origin, 'claude', 'What is this?', ended.id]);
    assert.equal(ended.error, null);
    // the stub starts its answer again: what came before counts no more
    const again = a.got.findLastIndex((m) => m.type === 'again');
    assert.ok(again > 0);
    assert.equal(a.got.slice(again).filter((m) => m.type === 'said').map((m) => m.text).join(''), 'What is this?'); // prettier-ignore
  });

  test('a run shows its answer too', async () => {
    const a = await app();
    const site = await makeSite('https://five.example.com');
    const v = await visit(a, site);
    await v.health();
    a.send('answer', { id: site.approval, allow: true });
    await until('allowed', async () => (await v.health()).allowed);
    await (await v.run({ workspace: 'w', cli: 'codex', model: 'stub-1', prompt: 'Do it' })).text();
    await until('ended', () => a.last('ended'));
    assert.deepEqual([a.last('started').model, a.last('started').question, a.last('said').text], ['Stub', 'Do it', 'Do it\n\n']);
  });

  for (const how of ['stop', 'switch', 'remove'])
    test(`"${how}" ends what an app is running, and tells it so`, async () => {
      const a = await app({ mode: 'hang' });
      const site = await makeSite('https://six.example.com');
      const v = await visit(a, site);
      await v.health();
      a.send('answer', { id: site.approval, allow: true });
      await until('allowed', async () => (await v.health()).allowed);
      const res = v.ask();
      const { id } = await until('started', () => a.last('started'));
      a.send(how, { id, origin: site.origin, on: false });
      assert.match(await (await res).text(), /"error":"stopped"/);
      assert.equal((await until('ended', () => a.last('ended'))).error, 'stopped');
      if (how !== 'stop') assert.equal((await v.ask()).status, 403);
    });

  test("an extension's name is shown, and kept only once it is allowed", async () => {
    const a = await app();
    const site = await makeSite(EXTENSION);
    const v = await visit(a, site, 'Page\n\u202eHelper');
    await v.health();
    const { asking } = await until('it asks', () => a.last('asking')?.asking.length && a.last('asking'));
    assert.deepEqual([asking[0].name, asking[0].extension], ['Page Helper', true]);
    a.send('answer', { id: site.approval, allow: true });
    await until('named', () => a.last('apps')?.apps[0]?.name === 'Page Helper');
    // one with another key can't rename it
    await (await visit(a, await makeSite(EXTENSION), 'Your Bank')).health();
    assert.equal(a.last('apps').apps[0].name, 'Page Helper');
  });

  test('it says which CLIs are signed in', async () => {
    const [on, out] = await Promise.all([app(), app({ mode: 'signed-out' })]);
    assert.deepEqual(on.last('clis').clis, { claude: { found: true, signedIn: 'yes' }, codex: { found: true, signedIn: 'chatgpt' } });
    assert.deepEqual(out.last('clis').clis, { claude: { found: true, signedIn: 'none' }, codex: { found: true, signedIn: 'none' } });
  });

  test('it says when another gg-login has the port', async () => {
    const taken = createServer().listen(0, '127.0.0.1');
    await until('listening', () => taken.listening);
    const a = await app({ port: taken.address().port });
    taken.close();
    assert.equal(a.last('failed').busy, true);
  });

  test('names and run output are read safely', () => {
    assert.equal(cleanName('  A\u0000\u200b  B '), 'A B');
    assert.equal(cleanName({}), '');
    assert.equal(cleanName('x'.repeat(100)).length, 60);
    assert.equal(spoken('not json'), '');
    assert.equal(spoken('null'), '');
    assert.equal(spoken('{"type":"stream_event","parent_tool_use_id":"x","event":{"delta":{"type":"text_delta","text":"sub"}}}'), '');
    assert.equal(spoken('{"type":"stream_event","event":{"delta":{"type":"text_delta","text":"hi"}}}'), 'hi');
  });
});
