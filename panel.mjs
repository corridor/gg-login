// A ready-made panel that gets a user connected: it shows the command to run, waits for gg-login, and then lets them
// pick a CLI and a model. For a web page, or an extension's popup, side panel or options page. No dependencies.
import { createClient } from './client.mjs';

const KEY = 'gg-login';
const NAMES = { claude: 'Claude Code', codex: 'Codex' };
const INSTALL = { claude: 'https://code.claude.com/docs', codex: 'https://developers.openai.com/codex/cli' };

// An extension keeps the choice in chrome.storage (with the "storage" permission), so its background can read it too.
const store = () => globalThis.chrome?.storage?.local;

/** What the user picked in the panel: `{ cli, model }`, or null. */
export async function savedChoice() {
  try {
    if (store()) return (await store().get(KEY))[KEY] ?? null;
    return JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
}

async function saveChoice(choice) {
  try {
    if (store()) await store().set({ [KEY]: choice });
    else localStorage.setItem(KEY, JSON.stringify(choice));
  } catch {
    /* not kept, still used now */
  }
}

/** The CLIs this user can pick, by what gg-login reports. */
const usable = (health) => Object.keys(NAMES).filter((cli) => health.clis?.[cli]?.found && health.clis[cli].models?.length);

/** The saved choice if it is still offered, else the first CLI and its default model; null when there's none. */
export function pick(health, saved) {
  const clis = usable(health);
  const cli = clis.includes(saved?.cli) ? saved.cli : clis[0];
  if (!cli) return null;
  const models = health.clis[cli].models;
  return { cli, model: (models.find((m) => cli === saved?.cli && m.id === saved.model) ?? models[0]).id };
}

const STYLE = `
  :host { display: block; font: 14px/1.5 system-ui, sans-serif; color: var(--gg-text, #1f2328); color-scheme: light dark; }
  p { margin: 0; }
  .muted { color: var(--gg-muted, #59636e); font-size: 13px; margin-top: 6px; }
  .title { font-weight: 600; margin-bottom: 6px; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  code { flex: 1 1 200px; min-width: 0; padding: 8px 10px; border-radius: 6px; background: var(--gg-code, #f3f4f6);
    font: 12px/1.5 ui-monospace, Menlo, Consolas, monospace; overflow-wrap: anywhere; user-select: all; }
  button, select { font: inherit; color: inherit; padding: 6px 10px; border-radius: 6px; max-width: 100%;
    border: 1px solid var(--gg-border, #d1d9e0); background: var(--gg-control, #fff); }
  button { cursor: pointer; }
  :focus-visible { outline: 2px solid var(--gg-accent, #0969da); outline-offset: 1px; }
  a { color: var(--gg-accent, #0969da); }
  .on::before { content: ''; display: inline-block; width: 8px; height: 8px; margin-right: 6px; border-radius: 50%; background: #1a7f37; }
  @media (prefers-color-scheme: dark) {
    :host { color: var(--gg-text, #e6edf3); }
    .muted { color: var(--gg-muted, #9198a1); }
    code { background: var(--gg-code, #22272e); }
    button, select { border-color: var(--gg-border, #3d444d); background: var(--gg-control, #22272e); }
    a { color: var(--gg-accent, #4493f8); }
    .on::before { background: #3fb950; }
  }
`;

const make = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
};

/**
 * Shows the panel in `element` and keeps it up to date.
 * @returns {{ client: object, choice: {cli: string, model: string} | null, stop: () => void }}
 */
export function connectPanel(element, { client = createClient(), onChange } = {}) {
  const shadow = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(STYLE);
  shadow.adoptedStyleSheets = [sheet];
  const box = make('div');
  box.setAttribute('aria-live', 'polite');
  shadow.replaceChildren(box);

  const panel = { client, choice: null, stop };
  let shown = '';
  let stopped = false;
  let timer;

  let start = '';
  let code = null;

  function command() {
    const text = start;
    const copy = make('button', { type: 'button', textContent: 'Copy' });
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        copy.textContent = 'Copied';
      } catch {
        copy.textContent = 'Select it and copy';
      }
      setTimeout(() => (copy.textContent = 'Copy'), 2000);
    };
    return make('div', { className: 'row' }, make('code', { textContent: text }), copy);
  }

  const title = (textContent) => make('p', { className: 'title', textContent });
  const note = (...words) => make('p', { className: 'muted' }, ...words);
  const link = (cli) => make('a', { href: INSTALL[cli], target: '_blank', rel: 'noreferrer', textContent: NAMES[cli] });

  function choose(health) {
    const menu = (label, items, value, change) => {
      const select = make('select', {}, ...items.map(([id, name]) => make('option', { value: id, textContent: name })));
      select.setAttribute('aria-label', label);
      select.value = value;
      select.onchange = () => change(select.value);
      return select;
    };
    const set = async (choice) => {
      panel.choice = pick(health, choice);
      await saveChoice(panel.choice);
      shown = '';
      show(health);
    };
    const { cli, model } = panel.choice;
    return make(
      'div',
      { className: 'row' },
      menu('AI', usable(health).map((id) => [id, NAMES[id]]), cli, (id) => set({ cli: id })),
      menu('Model', health.clis[cli].models.map((m) => [m.id, m.label ?? m.id]), model, (id) => set({ cli, model: id })),
    );
  }

  function show(health) {
    // only when something changed, so a menu that is open or text that is selected stays as it is
    const now = JSON.stringify([health && [health.allowed, health.denied, health.clis], panel.choice]);
    if (now === shown) return;
    shown = now;
    if (!code) box.replaceChildren(title("This page can't connect"), note('gg-login only works on pages with an https address.'));
    else if (!health)
      box.replaceChildren(
        title('Start gg-login'),
        command(),
        note('Paste this into a terminal and keep the terminal open. It needs ', make('a', { href: 'https://nodejs.org', target: '_blank', rel: 'noreferrer', textContent: 'Node.js' }), '.'),
      );
    else if (health.denied) box.replaceChildren(title('Not allowed'), note('To allow it, stop gg-login and start it with:'), command());
    else if (!health.allowed) box.replaceChildren(title('Allow it in the terminal'), note('gg-login is asking there. If it shows the code ', make('b', { textContent: code }), ', type y and press Enter.'));
    else if (!panel.choice)
      box.replaceChildren(title('Install an AI'), note('gg-login found none. Install and sign in to ', link('claude'), ' or ', link('codex'), '.'));
    else box.replaceChildren(make('p', { className: 'title on', textContent: 'Connected' }), choose(health));
    onChange?.({ connected: Boolean(panel.choice), choice: panel.choice });
  }

  async function look() {
    start ||= await client.startCommand();
    code ??= await client.code();
    const health = await client.health();
    panel.choice = health?.allowed ? pick(health, await savedChoice()) : null;
    if (stopped) return;
    show(health);
    timer = setTimeout(look, panel.choice ? 10_000 : 2000);
  }

  function stop() {
    stopped = true;
    clearTimeout(timer);
  }

  look();
  return panel;
}
