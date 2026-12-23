import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isExtensionOrigin, normalizeOrigin } from '../bin/origin.mjs';

const ID = 'abcdefghijklmnopabcdefghijklmnop';

test('web origins are normalized as before', () => {
  assert.equal(normalizeOrigin('https://app.example.com/some/path?q=1'), 'https://app.example.com');
  assert.equal(normalizeOrigin('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(normalizeOrigin('ftp://example.com'), null);
  assert.equal(normalizeOrigin('not a url'), null);
});

test('a Chrome extension is approved by its exact 32-letter id', () => {
  assert.equal(normalizeOrigin(`chrome-extension://${ID}`), `chrome-extension://${ID}`);
  assert.equal(normalizeOrigin(`chrome-extension://${ID}/popup.html`), `chrome-extension://${ID}`);
  assert.equal(isExtensionOrigin(`chrome-extension://${ID}`), true);
  assert.equal(isExtensionOrigin('https://app.example.com'), false);
});

test('there is no wildcard for extensions, and ids must be well formed', () => {
  assert.equal(normalizeOrigin('chrome-extension://*'), null);
  assert.equal(normalizeOrigin('chrome-extension://'), null);
  assert.equal(normalizeOrigin('chrome-extension://short'), null);
  assert.equal(normalizeOrigin(`chrome-extension://${ID}z`), null); // 33 characters
  assert.equal(normalizeOrigin(`chrome-extension://${'q'.repeat(32)}`), null); // outside a-p
  assert.equal(normalizeOrigin(`moz-extension://${ID}`), null);
});

function get(port, pathname, origin) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: pathname, headers: origin ? { Origin: origin } : {} },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve(JSON.parse(body)));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

test('the running server approves only the extension it was told about', async (t) => {
  const port = 5900 + Math.floor(Math.random() * 90);
  const other = 'ponmlkjihgfedcbaponmlkjihgfedcba'.slice(0, 32);
  const child = spawn(process.execPath, ['bin/gg-login.mjs', '--port', String(port), '--allow', `chrome-extension://${ID}`], {
    env: { ...process.env, GG_LOGIN_HOME: mkdtempSync(path.join(tmpdir(), 'gg-login-test-')) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill());
  for (let i = 0; i < 50; i++) {
    try {
      await get(port, '/health');
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  assert.equal((await get(port, '/health', `chrome-extension://${ID}`)).allowed, true);
  const refused = await get(port, '/health', `chrome-extension://${other}`);
  assert.equal(refused.allowed, false);
  assert.equal(refused.clis, undefined);
});
