// How a site or an extension proves who it is. The Origin header alone doesn't: another extension can rewrite it, and
// any program can write it. So each one keeps a private key in its browser, you approve its address together with that
// key, and it signs a fresh challenge to get a session. Programs on this computer show a token only you can read.
import { createHash, randomBytes, timingSafeEqual, webcrypto } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const { subtle } = webcrypto;
const CHALLENGE_MS = 60_000;
const MAX = 1000;

const challenges = new Map(); // challenge → when it ends
const sessions = new Map(); // token → { origin, key, name }

/** Keeps a map from growing without end; whoever loses a session signs in again by itself. */
function put(map, key, value) {
  if (map.size >= MAX) map.delete(map.keys().next().value);
  map.set(key, value);
}

/** What stands for a public key in an approval: `https://app.example.com#<this>`. */
export const fingerprint = (publicKey) => createHash('sha256').update(publicKey).digest('hex').slice(0, 32);

export function challenge() {
  const c = randomBytes(24).toString('base64url');
  put(challenges, c, Date.now() + CHALLENGE_MS);
  return c;
}

/** A session token for the key's owner, or null. What is signed names the site and this gg-login, so it fits no other. */
export async function open({ origin, host, publicKey, challenge: c, signature, name = '' }) {
  const until = challenges.get(c);
  challenges.delete(c); // each works once
  if (!until || until < Date.now() || typeof publicKey !== 'string' || typeof signature !== 'string') return null;
  const raw = Buffer.from(publicKey, 'base64url');
  try {
    const algorithm = { name: 'ECDSA', namedCurve: 'P-256' };
    const key = await subtle.importKey('raw', raw, algorithm, false, ['verify']);
    const said = Buffer.from(`gg-login\n${origin}\n${host}\n${c}`);
    if (!(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(signature, 'base64url'), said))) return null;
  } catch {
    return null;
  }
  const token = randomBytes(24).toString('base64url');
  put(sessions, token, { origin, key: fingerprint(raw), name });
  return token;
}

/** Whose session this is, for a request from that same origin; otherwise null. */
export function sessionOf(token, origin) {
  const session = sessions.get(token);
  return session && session.origin === origin ? session : null;
}

const localToken = randomBytes(32).toString('hex');

/** Writes the token for programs on this computer, in a file only you can read. */
export async function writeLocalToken(home, port) {
  const file = path.join(home, `local-${port}`);
  await mkdir(home, { recursive: true, mode: 0o700 });
  // moved into place whole, so nobody reads half of it
  const part = `${file}.${process.pid}.part`;
  await rm(part, { force: true });
  await writeFile(part, localToken, { mode: 0o600, flag: 'wx' });
  await rename(part, file);
}

export function isLocalToken(given) {
  return typeof given === 'string' && given.length === localToken.length && timingSafeEqual(Buffer.from(given), Buffer.from(localToken));
}
