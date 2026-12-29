import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, after, it as test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createClient } from '../client.mjs';
import { makeSite } from '../fixtures/site.mjs';

const SITE = await makeSite('https://app.example.com');
const started = [];
after(() => started.forEach((s) => (s.child.kill(), rmSync(s.dir, { recursive: true, force: true }))));

/** A port nothing else uses. */
const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

/** A gg-login of its own, over a Codex that behaves as `mode` says. */
async function ggLogin(mode, { claude = false } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'gg-test-'));
  const bin = path.join(dir, 'bin');
  mkdirSync(bin);
  const codex = path.join(bin, 'codex');
  copyFileSync(new URL('../fixtures/codex-stub.mjs', import.meta.url), codex + '.mjs');
  writeFileSync(codex, `#!/bin/sh\nexec "${process.execPath}" "${codex}.mjs" "$@"\n`);
  chmodSync(codex, 0o755);
  if (claude) {
    const file = path.join(bin, 'claude');
    copyFileSync(new URL('../fixtures/claude-stub.mjs', import.meta.url), file + '.mjs');
    writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${file}.mjs" "$@"\n`);
    chmodSync(file, 0o755);
  }
  const set = (m) => writeFileSync(path.join(bin, 'mode'), m);
  set(mode);
  const p = await freePort();
  const child = spawn(process.execPath, [new URL('../bin/gg-login.mjs', import.meta.url).pathname, '--port', p, '--allow', SITE.approval], {
    env: { HOME: dir, PATH: `${bin}:/usr/bin:/bin`, GG_LOGIN_HOME: path.join(dir, 'home'), TMPDIR: dir, OPENAI_API_KEY: 'sk-secret' },
    stdio: 'ignore',
  });
  const url = `http://127.0.0.1:${p}`;
  const gg = createClient({ url, local: true, home: path.join(dir, 'home') });
  const s = { dir, bin, codex, child, url, gg, set };
  s.log = () => readFileSync(path.join(bin, 'log'), 'utf8').trim().split('\n').map(JSON.parse); // prettier-ignore
  s.got = (method) => s.log().filter((l) => l.got?.method === method).map((l) => l.got.params); // prettier-ignore
  started.push(s);
  // it can take a while when all the tests start one at once
  for (let i = 0; i < 400 && !(s.health = await gg.health()); i++) await sleep(50);
  assert.ok(s.health, 'gg-login started');
  return s;
}

const tool = { name: 'act', description: 'Act.', input: { type: 'object' }, reply: 'Got it.' };
const spec = { cli: 'codex', system: 'Be brief.', prompt: 'Go', effort: 'low', tool, images: [{ type: 'image/jpeg', data: '/9g=' }] };
async function ask(s, more = {}, options = {}) {
  const events = [];
  const exit = await s.gg.ask({ ...spec, ...more }, { onEvent: (e) => events.push(e), ...options });
  return { exit, events };
}

describe('gg-login', { concurrency: 4 }, () => {
test('a call hands over the tool call once and keeps a locked-down Codex open', async () => {
  const s = await ggLogin('ok');
  assert.deepEqual(s.health.can, ['run', 'ask', 'ask_claude', 'ask_web', 'edits', 'read_only']);
  assert.equal(s.health.clis.codex.signed_in, 'chatgpt');
  assert.deepEqual(await s.gg.warm(), { ok: true });
  for (let i = 0; i < 2; i++) {
    const { exit, events } = await ask(s);
    assert.equal(exit.error, null, exit.message);
    assert.deepEqual(events, [
      { type: 'call', arguments: { lines: ['click 1 2'] } },
      { type: 'usage', input_tokens: 10, output_tokens: 2 },
    ]);
  }
  const servers = s.log().filter((l) => l.args?.includes('web_search="disabled"'));
  assert.equal(servers.length, 1, 'one Codex for both calls');
  const line = servers[0].args.join(' ');
  for (const part of ['--disable shell_tool', '--disable apps', 'mcp_servers.notes.enabled=false']) assert.match(line, new RegExp(part));
  assert.ok(!servers[0].env.includes('OPENAI_API_KEY'));
  assert.match(servers[0].cwd, /home\/empty$/);
  const [thread] = s.got('thread/start');
  assert.equal(thread.sandbox, 'read-only');
  assert.equal(thread.approvalPolicy, 'never');
  assert.equal(thread.ephemeral, true);
  assert.equal(thread.baseInstructions, 'Be brief.');
  assert.equal('model' in thread, false);
  assert.deepEqual(thread.dynamicTools.map((t) => t.name), ['act']);
  const [turn] = s.got('turn/start');
  assert.equal(turn.input[0].url, 'data:image/jpeg;base64,/9g=');
  assert.equal(turn.effort, 'low');
  // gg-login ends: so does Codex
  s.child.kill('SIGKILL');
  for (let i = 0; i < 40 && alive(servers[0].pid); i++) await sleep(50);
  assert.ok(!alive(servers[0].pid), 'Codex does not outlive gg-login');
});

const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

test('text and retries are passed on', async () => {
  const { exit, events } = await ask(await ggLogin('text'), { tool: null });
  assert.equal(exit.error, null);
  assert.deepEqual(events.slice(0, 3), [{ type: 'text', text: 'half' }, { type: 'retry' }, { type: 'text', text: 'click 1 2 é' }]);
});

for (const [mode, error, words] of [
  ['shell', 'unsafe', /commandExecution/],
  ['approval', 'unsafe', /requestApproval/],
  ['mcp-on', 'unsafe', /still on/],
  ['mcp-unreadable', 'unsafe', /MCP servers/],
  ['no-lockdown', 'unsafe', /shell_tool/],
  ['signed-out', 'signed_out', /not signed in/],
  ['no-model', 'failed', /http 400: No such model.*"m-1"/],
  ['crash', 'failed', /stopped/],
])
  test(`${mode} ends the call`, async () => {
    const s = await ggLogin(mode);
    const { exit, events } = await ask(s, { model: 'm-1' });
    assert.equal(exit.error, error, exit.message);
    assert.match(exit.message, words);
    assert.deepEqual(events, []);
    if (['mcp-on', 'mcp-unreadable', 'no-lockdown', 'signed-out'].includes(mode))
      assert.deepEqual(s.got('turn/start'), [], 'nothing was sent to a model');
    if (mode === 'approval') assert.ok(s.log().some((l) => l.got?.result?.decision === 'cancel'));
    // and it works again once the cause is gone
    s.set('ok');
    if (!['shell', 'approval', 'no-model', 'no-lockdown'].includes(mode)) assert.equal((await ask(s)).exit.error, null);
  });

test('Claude Code answers too, each call in a process of its own that was started ahead', async () => {
  const s = await ggLogin('ok', { claude: true });
  assert.ok(s.health.can.includes('ask_claude'));
  assert.deepEqual(await s.gg.warm('claude'), { ok: true });
  // up before the next one starts, so the log is in order
  while (!s.log().some((l) => l.args?.includes('--input-format=stream-json'))) await sleep(20);
  for (const prompt of ['one', 'two']) {
    const { exit, events } = await ask(s, { cli: 'claude', model: 'haiku', prompt, effort: null });
    assert.equal(exit.error, null, exit.message);
    assert.deepEqual(events, [
      { type: 'text', text: 'half' },
      { type: 'retry' },
      { type: 'text', text: prompt },
      { type: 'call', arguments: { lines: ['click 1 2'] } },
      { type: 'usage', input_tokens: 10, output_tokens: 2 },
    ]);
  }
  const asked = s.log().filter((l) => l.claude?.type === 'user');
  assert.equal(new Set(asked.map((l) => l.pid)).size, 2, 'nothing is shared between calls');
  assert.equal(asked[0].claude.message.content[0].source.data, '/9g=');
  const started = s.log().filter((l) => l.args?.includes('--input-format=stream-json'));
  assert.equal(started[0].pid, asked[0].pid, 'the first call used the one warm() started');
  for (const flag of ['--tools=', '--strict-mcp-config', '--setting-sources=']) assert.ok(started[0].args.includes(flag), flag);
  assert.ok(!started[0].env.includes('OPENAI_API_KEY'));
});

for (const [mode, error] of [['extra-tool', 'unsafe'], ['signed-out', 'signed_out'], ['crash', 'failed']])
  test(`Claude Code: ${mode} ends the call`, async () => {
    const s = await ggLogin(mode, { claude: true });
    const { exit, events } = await ask(s, { cli: 'claude' });
    assert.equal(exit.error, error, exit.message);
    assert.deepEqual(events, []);
  });

test('the web is off unless a call asks for it', async () => {
  const s = await ggLogin('search', { claude: true });
  assert.equal((await ask(s)).exit.error, 'unsafe');
  assert.equal((await ask(s, { web: true })).exit.error, null);
  assert.deepEqual(s.got('thread/start').map((t) => t.config.web_search), ['disabled', 'live']);
  await s.gg.warm('claude'); // without the web, so not for the first of these
  for (const web of [true, false]) assert.equal((await ask(s, { cli: 'claude', web })).exit.error, null);
  const users = s.log().filter((l) => l.claude?.type === 'user').map((l) => l.pid);
  const toolsOf = (pid) => s.log().find((l) => l.args && l.pid === pid).args.filter((a) => /^--(allowedT|t)ools=/.test(a));
  assert.deepEqual(users.map(toolsOf), [
    ['--tools=WebSearch,WebFetch', '--allowedTools=mcp__app,WebSearch,WebFetch'],
    ['--tools=', '--allowedTools=mcp__app'],
  ]);
});

test('a call ends at its own time limit', async () => {
  const s = await ggLogin('hang', { claude: true });
  const exits = await Promise.all(['claude', 'codex'].map((cli) => ask(s, { cli, timeout_s: 1.5 })));
  for (const { exit } of exits) {
    assert.equal(exit.error, 'timeout');
    assert.match(exit.message, /longer than 1.5 s/);
  }
});

test('stopping a call interrupts Codex and leaves it usable', async () => {
  const s = await ggLogin('hang');
  const stop = new AbortController();
  const waiting = ask(s, {}, { signal: stop.signal });
  while (!s.got('turn/start').length) await sleep(20);
  await sleep(100);
  stop.abort();
  assert.equal((await waiting).exit.error, 'stopped');
  await sleep(200);
  assert.deepEqual(s.got('turn/interrupt'), [{ threadId: 't1', turnId: 'turn-t1' }]);
});

test('a Codex others could replace is not used', async () => {
  const s = await ggLogin('ok');
  chmodSync(s.bin, 0o777);
  const { exit } = await ask(s);
  assert.equal(exit.error, 'unsafe');
  assert.match(exit.message, /could replace/);
});

test('sites: approved ones may ask but not open a sign-in, others get nothing', async () => {
  const s = await ggLogin('ok');
  const post = (route, headers, body) =>
    fetch(s.url + route, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const { origin } = SITE;
  const site = { origin, 'x-gg-login-session': (await SITE.signIn(s.url)).token };
  assert.equal((await post('/ask', site, spec)).status, 200);
  assert.equal((await post('/login', site, { cli: 'codex' })).status, 403);
  const evil = await makeSite('https://evil.example');
  const theirs = { origin: evil.origin, 'x-gg-login-session': (await evil.signIn(s.url)).token };
  for (const route of ['/ask', '/warm', '/login', '/run']) {
    assert.equal((await post(route, theirs, spec)).status, 403, route);
    assert.equal((await post(route, {}, spec)).status, 403, route);
    assert.equal((await post(route, { origin }, spec)).status, 403, `${route}: the approved address alone`);
    assert.equal((await post(route, { ...site, origin: evil.origin }, spec)).status, 401, `${route}: another site's session`);
    assert.equal((await post(route, { 'x-gg-login-client': '1' }, spec)).status, 401, `${route}: a program without the token`);
  }
  assert.deepEqual(await s.gg.login(), { ok: true, signed_in: 'chatgpt' });
  for (const bad of [{ cli: 'other' }, { prompt: '' }, { model: '--x' }, { images: [{ type: 'text/html', data: '' }] }, { web: 'yes' }, { timeout_s: 0 }, { timeout_s: 4000 }, { tool: { ...tool, name: 'a b' } }])
    assert.match((await ask(s, bad)).exit.message, /400/);
});

test('only the key that was approved opens a site', async () => {
  const { url } = await ggLogin('ok');
  const { origin } = SITE;
  const allowed = async (token) =>
    (await (await fetch(`${url}/health`, { headers: { origin, 'x-gg-login-session': token } })).json()).allowed;
  const good = await SITE.signIn(url);
  assert.equal(await allowed(good.token), true);

  // someone who writes the approved address on their requests, with a key of their own
  const faker = await makeSite('https://evil.example');
  assert.equal(await allowed((await faker.signIn(url, { origin })).token), false);
  // or who also shows the approved key, which anyone may know, without being able to sign for it
  assert.equal((await faker.signIn(url, { origin, publicKey: SITE.publicKey })).status, 403);
  // or who passes on what the real site signed for them: for another address, another program, or used before
  assert.equal((await SITE.signIn(url, { signedOrigin: 'https://evil.example' })).status, 403);
  assert.equal((await SITE.signIn(url, { host: '127.0.0.1:1' })).status, 403);
  const again = await fetch(`${url}/session`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(good.proof) });
  assert.equal(again.status, 403);
});

test('the token for programs is only for this user', { skip: process.platform === 'win32' }, async () => {
  const s = await ggLogin('ok');
  assert.equal(statSync(path.join(s.dir, 'home', `local-${new URL(s.url).port}`)).mode & 0o777, 0o600);
});

test('a follow-up gets the edits made since, in the same folder', async () => {
  const s = await ggLogin('ok');
  const run = { workspace: 'w2', cli: 'codex', model: 'stub-1', prompt: 'x'.repeat(150_000) };
  const go = async (more) => (await s.gg.run({ ...run, ...more }, { onLine: () => {} })).error;
  const read = async (p) => (await s.gg.file('w2', p))?.text();
  assert.equal(await go({ files: { 'a.txt': 'MQ==', 'b.txt': 'MQ==', 'd/c.txt': 'MQ==' } }), null);
  assert.equal(await go({ resume: 's1', edits: { files: { 'a.txt': 'Mg==', 'new/e.txt': 'Mw==' }, deleted: ['b.txt', 'no/such.txt'] } }), null);
  assert.deepEqual([await read('a.txt'), await read('new/e.txt'), await read('d/c.txt')], ['2', '3', '1']);
  assert.deepEqual((await s.gg.files('w2')).map((f) => f.path).sort(), ['a.txt', 'd/c.txt', 'new/e.txt']);
  // `files` are for the first turn only
  assert.equal(await go({ resume: 's1', files: { 'a.txt': 'OQ==' } }), null);
  assert.equal(await read('a.txt'), '2');

  // links the CLI left are replaced, never followed
  const folder = path.join(s.dir, 'gg-login', 'w2');
  const away = path.join(s.dir, 'away');
  mkdirSync(away);
  writeFileSync(path.join(away, 'keep.txt'), 'mine');
  symlinkSync(away, path.join(folder, 'link'));
  symlinkSync(path.join(away, 'keep.txt'), path.join(folder, 'one.txt'));
  assert.equal(await go({ resume: 's1', edits: { deleted: ['link/keep.txt'] } }), null);
  assert.equal(await go({ resume: 's1', edits: { files: { 'one.txt': 'Mg==', 'link/x.txt': 'Mg==' } } }), null);
  assert.equal(readFileSync(path.join(away, 'keep.txt'), 'utf8'), 'mine');
  assert.ok(!existsSync(path.join(away, 'x.txt')));
  assert.deepEqual([await read('one.txt'), await read('link/x.txt')], ['2', '2']);

  await go({ resume: 's1', edits: { files: { '../../out.txt': 'Mg==' } } });
  assert.ok(!existsSync(path.join(s.dir, 'out.txt')));
  assert.equal(await go({ resume: 's1', edits: { deleted: [1] } }), 'failed');
});

test('a read-only run can change nothing, in a first turn and in a follow-up', async () => {
  const s = await ggLogin('ok');
  const run = { workspace: 'w3', cli: 'codex', model: 'stub-1', prompt: 'hello', read_only: true };
  assert.equal((await s.gg.run(run)).error, null);
  assert.equal((await s.gg.run({ ...run, resume: 's1' })).error, null);
  const [first, next] = s.log().filter((l) => l.args?.[0] === 'exec').map((l) => l.args);
  assert.deepEqual(first.slice(-3), ['--sandbox', 'read-only', '-']);
  assert.deepEqual(next.slice(-3), ['-c', 'sandbox_mode="read-only"', '-']);
  assert.equal((await s.gg.run({ ...run, web: true })).error, 'failed');
});

test('runs work as before', async () => {
  const s = await ggLogin('ok');
  const lines = [];
  const run = { workspace: 'w1', cli: 'codex', model: 'stub-1', prompt: 'hello', files: { 'a/b.txt': 'aGk=' } };
  const exit = await s.gg.run(run, { onLine: (l) => lines.push(JSON.parse(l)) });
  assert.deepEqual(exit, { type: 'exit', exit_code: 0, error: null, version: 'codex-cli 0.0.0-stub' });
  assert.equal(lines[0].item.text, 'hello');
  assert.deepEqual(await s.gg.files('w1'), [{ path: 'a/b.txt', size: 2 }]);
  assert.equal(await (await s.gg.file('w1', 'a/b.txt')).text(), 'hi');
  assert.equal((await s.gg.run({ ...run, cli: 'claude' })).error, 'cli_missing');
  const args = s.log().find((l) => l.args?.[0] === 'exec').args;
  assert.deepEqual(args, ['exec', '--json', '--skip-git-repo-check', '--ignore-user-config', '-c', 'approval_policy="never"', '-m', 'stub-1', '--sandbox', 'workspace-write', '-']); // prettier-ignore
  assert.deepEqual(s.health.clis.codex.models.map((m) => m.id), ['stub-1']); // prettier-ignore
});
});
