// For an extension's background service worker: asks with what the user picked in the panel, and answers the
// extension's own content scripts (see content.js), so that no web site has to be approved.
import { createClient } from '../client.mjs';
import { pick, savedChoice } from '../panel.mjs';

/** `client.ask()` with the CLI and model the user picked in the panel, unless `spec` names its own. */
export async function ask(spec, options, client = createClient()) {
  if (spec.cli) return client.ask(spec, options);
  const health = await client.health(options?.signal);
  const choice = health?.allowed ? pick(health, await savedChoice()) : null;
  const needs = [choice?.cli === 'claude' && 'ask_claude', spec.web && 'ask_web'].filter(Boolean);
  const old = choice && needs.some((n) => !health.can?.includes(n));
  if (choice && !old) return client.ask({ ...choice, ...spec }, options);
  const [error, message] = old
    ? ['failed', 'This gg-login is too old. Stop it and start it again with the command in the panel.']
    : !health
      ? ['not_running', "gg-login isn't running."]
      : health.allowed
        ? ['cli_missing', 'Install Claude Code or Codex.']
        : ['not_allowed', 'Allow this extension in the gg-login terminal.'];
  return { type: 'exit', exit_code: null, error, message };
}

/** Lets this extension's content scripts use `ggLogin`. Call it once, at the top of the background script. */
export function serveContentScripts({ client = createClient() } = {}) {
  // Only this extension's own scripts reach onConnect; web pages and other extensions don't.
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'gg-login') return;
    const stopped = new AbortController();
    port.onDisconnect.addListener(() => stopped.abort());
    const post = (msg) => stopped.signal.aborted || port.postMessage(msg);
    port.onMessage.addListener(async ({ call, spec }) => {
      if (call === 'health') post({ done: await client.health(stopped.signal) });
      else if (call === 'ask')
        post({ done: await ask(spec, { signal: stopped.signal, onEvent: (event) => post({ event }) }, client) });
    });
  });
}
