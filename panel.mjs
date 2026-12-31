// A ready-made "Continue with Claude" button that gets a user connected. The first time it shows what to do, step by step;
// after that one click is enough. For a web page, or an extension's popup, side panel or options page. No dependencies.
import { createClient } from './client.mjs';

const KEY = 'gg-login';
const WANTED = 'gg-login-wanted'; // the button they clicked, until it is connected
// `name` is the service people know, `app` what has to be on the computer.
const CLIS = {
  claude: { name: 'Claude', app: 'Claude Code', install: 'https://code.claude.com/docs' },
  codex: { name: 'ChatGPT', app: 'Codex', install: 'https://developers.openai.com/codex/cli' },
};
const NODE = 'https://nodejs.org';
// The Mac app: no terminal and no Node.js needed.
const MAC_APP = { open: 'gg-login://open', get: 'https://github.com/corridor/gg-login/releases/latest/download/gg-login.dmg' };
// The services' own logos, from Simple Icons. They belong to Anthropic and OpenAI.
const LOGOS = {
  claude: 'm4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z',
  codex: 'M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z',
};

// An extension keeps the choice in chrome.storage (with the "storage" permission), so its background can read it too.
const store = () => globalThis.chrome?.storage?.local;

async function load(key) {
  try {
    if (store()) return (await store().get(key))[key] ?? null;
    return JSON.parse(globalThis.localStorage?.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

async function keep(key, value) {
  try {
    if (store()) await (value ? store().set({ [key]: value }) : store().remove(key));
    else if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {
    /* not kept, still used now */
  }
}

/** What the user picked in the panel: `{ cli, model }`, or null. */
export const savedChoice = () => load(KEY);

/** The CLIs this user can pick, by what gg-login reports. */
const usable = (health) => Object.keys(CLIS).filter((cli) => health.clis?.[cli]?.found && health.clis[cli].models?.length);

/** The saved choice if it is still offered, else the first CLI and its default model; null when there's none. */
export function pick(health, saved) {
  const clis = usable(health);
  const cli = clis.includes(saved?.cli) ? saved.cli : clis[0];
  if (!cli) return null;
  const models = health.clis[cli].models;
  return { cli, model: (models.find((m) => cli === saved?.cli && m.id === saved.model) ?? models[0]).id };
}

const WHY = {
  not_connected: 'Connect Claude or ChatGPT first.',
  not_allowed: 'Allow this in gg-login.',
  too_old: 'This gg-login is too old. Stop it and start it again.',
  cli_missing: 'Install Claude Code or Codex.',
  signed_out: 'Sign in to Claude Code or Codex first.',
  timeout: 'It took too long.',
  stopped: 'Stopped.',
  busy: 'Too many questions at once. Try again in a moment.',
};

/** An Error to throw: `code` for the program, `message` for the user. */
export const askError = (code, message) => Object.assign(new Error(message ?? WHY[code] ?? 'Something went wrong. Try again.'), { code });

/** Asks `question`, a text or `{ prompt, … }`, with the user's `choice`, and resolves with the whole answer. */
export async function answer(client, choice, question, { signal, onText, onEvent } = {}) {
  const spec = typeof question === 'string' ? { prompt: question } : question;
  const model = !spec.cli || spec.cli === choice.cli ? choice.model : undefined; // theirs only goes with their CLI
  let text = '';
  const exit = await client.ask(
    { cli: choice.cli, model, ...spec },
    {
      signal,
      onEvent(event) {
        if (event.type === 'text' || event.type === 'retry') {
          text = event.type === 'text' ? text + event.text : ''; // on a retry it starts again
          onText?.(text);
        }
        onEvent?.(event);
      },
    },
  );
  if (exit.error) throw askError(exit.error, exit.message);
  return text;
}

const STYLE = `
  :host {
    display: block; font: 15px/1.5 var(--gg-font, system-ui, -apple-system, 'Segoe UI', sans-serif); letter-spacing: normal;
    --text: var(--gg-text, light-dark(#1f1f1f, #ececec)); --muted: var(--gg-muted, light-dark(#6b6b6b, #a3a3a3));
    --border: var(--gg-border, light-dark(#dcdcdc, #474747)); --control: var(--gg-control, light-dark(#fff, #1f1f1f));
    --hover: var(--gg-hover, light-dark(#f7f7f7, #2a2a2a)); --main: var(--gg-accent, light-dark(#1f1f1f, #f2f2f2));
    --on-main: var(--gg-on-accent, light-dark(#fff, #1f1f1f)); color: var(--text);
  }
  @supports not (color: light-dark(#000, #fff)) {
    :host { --text: var(--gg-text, #1f1f1f); --muted: var(--gg-muted, #6b6b6b); --border: var(--gg-border, #dcdcdc); --control: var(--gg-control, #fff);
      --hover: var(--gg-hover, #f7f7f7); --main: var(--gg-accent, #1f1f1f); --on-main: var(--gg-on-accent, #fff); }
  }
  * { box-sizing: border-box; margin: 0; }
  .view { display: flex; flex-direction: column; align-items: center; max-width: 400px; margin: 0 auto; text-align: center; animation: in .18s ease-out; }
  @keyframes in { from { opacity: 0; } }
  button, select { font: inherit; color: inherit; cursor: pointer; }
  :focus-visible { outline: 2px solid var(--main); outline-offset: 2px; }

  svg { display: block; width: 20px; height: 20px; flex: none; }
  .claude { fill: #d97757; } .codex { fill: currentColor; }
  .pill { display: flex; align-items: center; justify-content: center; gap: 12px; width: 100%; height: 48px; padding: 0 20px; border: 1px solid var(--border);
    border-radius: 999px; background: var(--control); font-weight: 500; text-decoration: none; transition: background .15s; }
  .pill:hover { background: var(--hover); }
  .pill + .pill { margin-top: 12px; }
  .main { border-color: transparent; background: var(--main); color: var(--on-main); }
  .main:hover { background: var(--main); opacity: .88; }

  .big svg { width: 36px; height: 36px; }
  .waiting svg { animation: breathe 2.4s ease-in-out infinite; }
  @keyframes breathe { 50% { opacity: .45; transform: scale(.92); } }
  h2 { margin-top: 18px; font-size: 19px; line-height: 1.3; font-weight: 600; text-wrap: balance; }
  .say { margin: 8px 0 22px; color: var(--muted); text-wrap: balance; }
  .code { margin: 0 0 22px; font-size: 28px; line-height: 1.2; font-weight: 600; letter-spacing: .16em; margin-right: -.16em; font-variant-numeric: tabular-nums; }
  .small { margin-top: 18px; color: var(--muted); font-size: 13px; text-wrap: balance; }
  .small a { color: inherit; text-underline-offset: 2px; }
  .small a:hover { color: var(--text); }
  .quiet { margin-top: 12px; padding: 4px 10px; border: 0; background: none; color: var(--muted); font-size: 13px; }
  .quiet:hover { color: var(--text); }

  .on { justify-content: flex-start; padding: 0 8px 0 18px; cursor: default; }
  .on:hover { background: var(--control); }
  select { appearance: none; margin-left: auto; max-width: 60%; height: 34px; padding: 0 28px 0 12px; border: 0; border-radius: 999px; color: var(--muted); font-size: 14px; text-align: right; text-overflow: ellipsis;
    background: transparent no-repeat right 11px center / 9px url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 6' fill='none' stroke='%238a8a8a' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m1 1 4 4 4-4'/%3E%3C/svg%3E"); }
  select:hover { background-color: var(--hover); color: var(--text); }
  option { color: #1f1f1f; background: #fff; }
  @media (prefers-reduced-motion: reduce) { .view, .waiting svg { animation: none; } }
`;

const make = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.filter((c) => c != null));
  return el;
};

/** What the user's computer calls its terminal, and how to find it. */
function terminal() {
  const system = globalThis.navigator?.userAgentData?.platform ?? globalThis.navigator?.platform ?? '';
  if (/mac/i.test(system)) return { name: 'Terminal', find: 'Can\u2019t find Terminal? Press \u2318 Space and type its name.' };
  if (/win/i.test(system)) return { name: 'PowerShell', find: 'Can\u2019t find PowerShell? Open Start and type its name.' };
  return { name: 'your terminal', find: '' };
}

const onMac = () => /mac/i.test(globalThis.navigator?.userAgentData?.platform ?? globalThis.navigator?.platform ?? '');

/** Chrome closes an extension's popup once the user clicks elsewhere, such as in the terminal. */
const inPopup = () => Boolean(globalThis.chrome?.extension?.getViews?.({ type: 'popup' }).includes(globalThis.window));

/**
 * Shows the button in `element`, then what the user has to do, and keeps it up to date. `clis` is which ones to offer.
 * @returns {{ client: object, choice: {cli: string, model: string} | null, stop: () => void }}
 */
export function connectPanel(element, { client = createClient(), clis = Object.keys(CLIS), onChange } = {}) {
  const shadow = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(STYLE);
  shadow.adoptedStyleSheets = [sheet];
  const box = make('div', { className: 'view' });
  box.setAttribute('aria-live', 'polite');
  shadow.replaceChildren(box);

  const panel = { client, choice: null, stop, ask };
  async function ask(question, options) {
    if (!panel.choice) throw askError('not_connected');
    return answer(client, panel.choice, question, options);
  }
  let wanted = null; // the CLI they clicked, not connected yet
  let start = '';
  let code = null;
  let copied = false;
  let byTerminal = !onMac(); // on a Mac the app comes first
  let shown = '';
  let stopped = false;
  let timer;
  let looks = 0;

  const text = (className, ...words) => make('p', { className }, ...words);
  const button = (className, textContent, onclick) => make('button', { type: 'button', className, textContent, onclick });
  const link = (href, textContent, className = '') => make('a', { href, textContent, className, target: '_blank', rel: 'noreferrer' });
  const logo = (cli) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', LOGOS[cli]);
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', cli);
    svg.setAttribute('aria-hidden', 'true');
    svg.append(path);
    return svg;
  };
  /** One screen: the logo, which breathes while it waits for the user, one title and one thing to do. */
  const screen = (cli, title, say, waits = true) => [
    make('div', { className: waits ? 'big waiting' : 'big' }, logo(cli)),
    make('h2', { textContent: title }),
    text('say', say),
  ];
  const cancel = () => button('quiet', 'Cancel', () => want(null));

  async function copy() {
    try {
      await navigator.clipboard.writeText(start);
      return true;
    } catch {
      return false;
    }
  }

  /** Sets which one to connect to; null goes back to the buttons. */
  async function want(cli) {
    if (cli && byTerminal) copied = await copy();
    wanted = cli;
    await keep(WANTED, cli);
    if (!cli) await keep(KEY, null);
    if (cli && inPopup() && !(await client.health())?.allowed) {
      chrome.tabs.create({ url: globalThis.location.href });
      return globalThis.window.close();
    }
    look();
  }

  const service = (cli, words = `Continue with ${CLIS[cli].name}`) => {
    const b = button('pill', '', () => want(cli));
    b.append(logo(cli), words);
    return b;
  };

  /** On a Mac: open the app, or get it. */
  function setupApp(cli, title, say = 'Open gg-login on this Mac. It asks you there.') {
    const start = make('a', { href: MAC_APP.open, className: 'pill main', textContent: 'Open gg-login' });
    const terminal = button('quiet', 'Use Terminal instead', async () => {
      byTerminal = true;
      copied = await copy();
      look();
    });
    return [...screen(cli, title, say), start, text('small', 'Don\u2019t have it? ', link(MAC_APP.get, 'Download for Mac')), terminal, cancel()];
  }

  /** What to do in the terminal. */
  function setup(cli, title) {
    if (!byTerminal) return setupApp(cli, title);
    const { name, find } = terminal();
    const again = button('pill main', copied ? 'Copy again' : 'Copy command', async () => {
      copied = await copy();
      again.textContent = copied ? 'Copied' : 'Press Copy again';
      setTimeout(() => (again.textContent = 'Copy again'), 1500);
    });
    again.title = start; // what they are about to paste
    return [
      ...screen(cli, title, `${copied ? 'The command is copied.' : 'Copy the command.'} Open ${name}, paste it, and press Enter. Keep that window open.`),
      again,
      text('small', find, find ? make('br') : null, 'First time? Install ', link(NODE, 'Node.js'), ' and ', link(CLIS[cli].install, CLIS[cli].app), ' first.'),
      cancel(),
    ];
  }

  function connected(health) {
    const { cli, model } = panel.choice;
    const select = make('select', {}, ...health.clis[cli].models.map((m) => make('option', { value: m.id, textContent: m.label ?? m.id })));
    select.ariaLabel = 'Model';
    select.value = model;
    select.onchange = async () => {
      panel.choice = { cli, model: select.value };
      shown = summary(health) + true; // the menu shows it already
      await keep(KEY, panel.choice);
      tell();
    };
    return [make('div', { className: 'pill on' }, logo(cli), 'Connected', select), button('quiet', 'Disconnect', () => want(null))];
  }

  const summary = (health) => JSON.stringify([wanted, byTerminal, health && [health.allowed, health.denied, health.app, health.clis], panel.choice]);
  const tell = () => onChange?.({ connected: Boolean(panel.choice), choice: panel.choice });

  function view(health, saved) {
    const cli = wanted;
    if (panel.choice) return connected(health);
    if (!cli) {
      if (!saved) return clis.map((c) => service(c));
      return [service(saved.cli, `Reconnect ${CLIS[saved.cli].name}`), button('quiet', 'Use something else', () => want(null))];
    }
    const { name, app, install } = CLIS[cli];
    if (!code) return [...screen(cli, `${name} can't connect here`, 'This page needs an https address.', false), cancel()];
    if (!health) return setup(cli, `Connect ${name}`);
    if (health.denied && health.app) return setupApp(cli, 'This is switched off', 'Switch it on in gg-login to use it here.');
    if (health.denied) return setup(cli, 'You said no last time');
    if (!health.allowed && health.app)
      return [...screen(cli, 'Is this your code?', 'If gg-login shows the same one, click Allow there.'), text('code', code), cancel()];
    if (!health.allowed)
      return [...screen(cli, 'Is this your code?', `If ${terminal().name} shows the same one, type y there and press Enter.`), text('code', code), cancel()];
    const get = link(install, `Get ${app}`, 'pill main');
    return [...screen(cli, `Install ${app}`, `${name} works here through ${app}. Install or update it, then sign in.`), get, cancel()];
  }

  function show(health, saved) {
    // only when something changed, so a menu that is open or text that is selected stays as it is
    const now = summary(health) + Boolean(saved);
    if (now === shown) return;
    const first = !shown;
    const had = shadow.activeElement;
    shown = now;
    box.replaceChildren(...view(health, saved));
    if (!first) box.getAnimations?.().forEach((a) => (a.cancel(), a.play()));
    if (had && !first) box.querySelector('button, select, a')?.focus();
    tell();
  }

  async function look() {
    clearTimeout(timer);
    const mine = ++looks;
    start ||= await client.startCommand();
    code ??= await client.code();
    const saved = await savedChoice();
    wanted ??= await load(WANTED);
    // until they click, gg-login isn't asked, so it has no reason to ask them anything
    const health = wanted || saved ? await client.health() : null;
    if (stopped || mine !== looks) return;
    const cli = wanted ?? saved?.cli;
    const ready = health?.allowed && usable(health).includes(cli);
    panel.choice = ready ? pick(health, wanted && wanted !== saved?.cli ? { cli } : saved) : null;
    if (ready && wanted) {
      wanted = null;
      await keep(WANTED, null);
      await keep(KEY, panel.choice);
    } else if (health && !ready && !wanted) wanted = cli; // it runs, but something is left to do
    show(health, saved);
    if (cli) timer = setTimeout(look, panel.choice ? 10_000 : 2000);
  }

  function stop() {
    stopped = true;
    clearTimeout(timer);
  }

  look();
  return panel;
}
