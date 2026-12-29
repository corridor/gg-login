// What counts as a "site" gg-login can approve: a web origin, or one specific Chrome extension.

// Chrome (and Edge) extension ids are always 32 letters from a to p.
const EXTENSION_ID = /^[a-p]{32}$/;

/**
 * `https://app.example.com` from anything that parses as an http(s) URL, or `chrome-extension://<id>` from the
 * address of one browser extension; null for anything else. The extension form has to name the extension (a
 * 32-letter id): there is no way to approve "all extensions".
 */
export function normalizeOrigin(s) {
  try {
    const u = new URL(s);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin;
    // URL.origin is "null" for this scheme, so build it.
    if (u.protocol === 'chrome-extension:' && EXTENSION_ID.test(u.hostname)) return `chrome-extension://${u.hostname}`;
    return null;
  } catch {
    return null;
  }
}

/** True for a browser extension, as opposed to a web site. */
export const isExtensionOrigin = (origin) => origin.startsWith('chrome-extension://');

const KEY = /^#([0-9a-f]{32})$/;

/**
 * An approval as it is written, `<origin>#<key>`: the site or extension, and the fingerprint of the key it has to
 * prove it holds. `key` is null when it isn't there; null when the origin is no good either.
 */
export function parseApproval(s) {
  const origin = normalizeOrigin(s);
  return origin && { origin, key: KEY.exec(new URL(s).hash)?.[1] ?? null };
}
