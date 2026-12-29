// For content scripts, which can't be modules: list this file before your own in the manifest, then use `ggLogin`.
// Every call goes through the extension's background (see background.mjs). The page itself can't see `ggLogin`.
globalThis.ggLogin = (() => {
  const LOST = { type: 'exit', exit_code: null, error: 'failed', message: 'Lost contact with the extension. Reload the page.' };

  /** One call over a connection of its own, which closing stops. */
  const send = (message, lost, { signal, onEvent } = {}) =>
    new Promise((resolve) => {
      const stopped = { type: 'exit', exit_code: null, error: 'stopped' };
      if (signal?.aborted) return resolve(stopped);
      let port;
      try {
        port = chrome.runtime.connect({ name: 'gg-login' });
      } catch {
        return resolve(lost); // the extension was updated or removed since this page loaded
      }
      const stop = () => end(stopped);
      const end = (result) => {
        signal?.removeEventListener('abort', stop);
        port.disconnect();
        resolve(result);
      };
      signal?.addEventListener('abort', stop);
      port.onDisconnect.addListener(() => end(lost));
      port.onMessage.addListener((msg) => {
        if (msg.event) onEvent?.(msg.event);
        else end(msg.done);
      });
      port.postMessage(message);
    });

  return {
    health: () => send({ call: 'health' }, null),
    ask: (spec, options) => send({ call: 'ask', spec }, LOST, options),
  };
})();
