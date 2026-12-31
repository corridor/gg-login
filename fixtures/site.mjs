// A site as gg-login sees it: an address, and a key it signs in with.
import { webcrypto } from 'node:crypto';
import { fingerprint } from '../bin/sessions.mjs';

const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' };

export async function makeSite(origin) {
  const { privateKey, publicKey } = await webcrypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify']);
  const raw = Buffer.from(await webcrypto.subtle.exportKey('raw', publicKey));
  /** Signs in, as `client.mjs` does; `lie` replaces parts of what a good client would send or sign. */
  const signIn = async (url, lie = {}) => {
    const post = (body) =>
      fetch(`${url}/session`, { method: 'POST', headers: { 'content-type': 'application/json', origin: lie.origin ?? origin }, body: JSON.stringify(body) });
    const { challenge } = await (await post({})).json();
    const said = Buffer.from(`gg-login\n${lie.signedOrigin ?? lie.origin ?? origin}\n${lie.host ?? new URL(url).host}\n${challenge}`);
    const signature = Buffer.from(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, said)).toString('base64url');
    const proof = { ...(lie.name ? { name: lie.name } : {}), publicKey: lie.publicKey ?? raw.toString('base64url'), challenge: lie.challenge ?? challenge, signature };
    const res = await post(proof);
    return { status: res.status, token: (await res.json()).token, proof };
  };
  return { origin, approval: `${origin}#${fingerprint(raw)}`, publicKey: raw.toString('base64url'), signIn };
}
