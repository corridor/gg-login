// For content scripts, which can't be modules: list this file before your own in the manifest, then use `ggLogin`.
// Every call goes through the extension's background (see background.mjs). The page itself can't see `ggLogin`.
globalThis.ggLogin = (() => {
  const failure = ({ code, message }) => Object.assign(new Error(message), { code });
  const LOST = { code: 'failed', message: 'Lost contact with the extension. Reload the page.' };

  /** One call over a connection of its own, which closing stops. */
  const send = (message, { signal, onText, onEvent } = {}) =>
    new Promise((resolve, reject) => {
      const stopped = failure({ code: 'stopped', message: 'Stopped.' });
      if (signal?.aborted) return reject(stopped);
      let port;
      try {
        port = chrome.runtime.connect({ name: 'gg-login' });
      } catch {
        return reject(failure(LOST)); // the extension was updated or removed since this page loaded
      }
      const end = (settle, value) => {
        signal?.removeEventListener('abort', stop);
        port.disconnect();
        settle(value);
      };
      const stop = () => end(reject, stopped);
      signal?.addEventListener('abort', stop);
      port.onDisconnect.addListener(() => end(reject, failure(LOST)));
      port.onMessage.addListener((msg) => {
        if ('text' in msg) onText?.(msg.text);
        else if (msg.event) onEvent?.(msg.event);
        else if (msg.failed) end(reject, failure(msg.failed));
        else end(resolve, msg.done);
      });
      port.postMessage(message);
    });

  return {
    health: () => send({ call: 'health' }).catch(() => null),
    ask: (question, { connect, ...options } = {}) => send({ call: 'ask', question, connect }, options),
  };
})();
