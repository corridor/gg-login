// Draws one screen from the state main.js sends. Everything from outside goes in as text, never as HTML.
const main = document.querySelector('main');
const CLIS = {
  claude: { name: 'Claude', app: 'Claude Code', maker: 'Anthropic' },
  codex: { name: 'ChatGPT', app: 'Codex', maker: 'OpenAI' },
};
// What gg-login lets any allowed app do (README, "How it keeps users safe").
const CAN = [
  'Ask Claude and ChatGPT questions',
  'Search the web',
  'Let the AI read files on this Mac',
  'Create and edit files in a temporary folder',
  'Use tools you added to Claude Code or Codex',
  'See the email address of your Claude account',
];
const WHY = { stopped: 'Stopped', timeout: 'Took too long', signed_out: 'Signed out', cli_missing: 'Not installed' };

let state = null;
let view = { name: 'home' };
let drawn = '';

const make = (tag, props = {}, ...children) => {
  const { data, aria, role, ...rest } = props;
  const el = Object.assign(document.createElement(tag), rest);
  if (role) el.setAttribute('role', role);
  for (const [k, v] of Object.entries(aria ?? {})) el.setAttribute(`aria-${k}`, v);
  el.append(...children.filter((c) => c != null && c !== false));
  return el;
};
const text = (tag, className, words) => make(tag, { className, textContent: words });
const button = (className, words, onclick, props = {}) => make('button', { type: 'button', className, textContent: words, onclick, ...props });
const act = (type, more) => gg.do(type, more);

function go(name, more = {}) {
  view = { name, ...more };
  act('open', { id: name === 'activity' ? more.id : null });
  draw();
  scrollTo(0, 0);
}

const site = (origin) => origin.replace(/^https?:\/\//, '');
/** What to call an app, and what to say under it. An extension names itself, so that is never shown as a fact alone. */
function titles({ origin, name, extension }) {
  if (origin === 'local') return ['A program on this Mac', ''];
  if (extension) return [name || 'Browser extension', name ? 'Browser extension' : origin.slice(19)];
  return [site(origin), 'Website'];
}
const appOf = (origin) => state.apps.find((a) => a.origin === origin) ?? { origin, name: '', extension: origin.startsWith('chrome-extension://') };
const time = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const ready = (cli) => state.clis?.[cli].found && state.clis[cli].signedIn !== 'none';

function back() {
  const b = button('back', '', () => go('home'), { aria: { label: 'Back' } });
  b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
  return b;
}

const message = (title, words, ...rest) => [make('div', { className: 'middle' }, text('h1', '', title), text('p', 'lead', words)), ...rest];

const screens = {
  starting: () => message('Starting…', ''),
  busy: () =>
    message(
      'gg-login is already running',
      'It was started somewhere else, such as in Terminal. Stop it there, then try again.',
      make('div', { className: 'buttons' }, button('button main', 'Try again', () => act('restart'))),
    ),
  failed: () => message('gg-login stopped', 'Something went wrong.', make('div', { className: 'buttons' }, button('button main', 'Start again', () => act('restart')))),

  asking() {
    const app = state.asking[0];
    const [title] = titles(app);
    // a window that comes up under a click shouldn't take that click as a yes
    const mine = view;
    if (!mine.waits) setTimeout(() => ((mine.unlocked = true), draw()), 800);
    mine.waits = true;
    const answer = (allow) => button(allow ? 'button main' : 'button', allow ? 'Allow' : 'Don’t allow', () => ((view = { name: 'home' }), act('answer', { id: app.id, allow })), { disabled: !mine.unlocked });
    return [
      make('div', { className: 'middle center' },
        text('h1', '', `Allow ${title}?`),
        text('p', 'lead', app.extension ? 'This browser extension wants to use your Claude and ChatGPT.' : 'This website wants to use your Claude and ChatGPT.'),
        text('div', 'code', app.code),
        text('p', 'lead', 'Allow it only if the page shows this same code.')),
      make('div', { className: 'buttons' }, answer(false), answer(true)),
    ]; // prettier-ignore
  },

  setup() {
    const rows = Object.entries(CLIS).map(([cli, { name, app, maker }]) => {
      const { found } = state.clis[cli];
      const busy = state.busy[cli];
      const words = state.problem[cli] ?? (busy === 'install' ? `Installing ${app}…` : busy ? 'Finish signing in in your browser' : found ? `Through ${app}` : `Needs ${app}, from ${maker}`);
      return make('div', { className: 'row' },
        make('div', { className: 'what' }, text('div', 'name', name), text('div', state.problem[cli] ? 'small bad' : 'small', words)),
        ready(cli) ? text('span', 'ready', 'Ready') : button('button', busy ? 'Wait…' : found ? 'Sign in' : 'Install', () => act(found ? 'login' : 'install', { cli }), { disabled: Boolean(busy) }));
    }); // prettier-ignore
    return [
      make('div', { className: 'middle' }, text('h1', '', 'Connect your AI'), text('p', 'lead', 'Use the plan you already have. One is enough.'), make('div', { className: 'rows' }, ...rows)),
      make('div', { className: 'buttons' }, button('button main', 'Continue', () => go('home'), { disabled: !Object.keys(CLIS).some(ready) })),
    ];
  },

  home() {
    const have = Object.keys(CLIS).filter(ready).map((c) => CLIS[c].name);
    const apps = state.apps.map((app) => {
      const [title, under] = titles(app);
      return make('div', { className: 'row' },
        make('button', { type: 'button', className: 'what', onclick: () => go('app', { origin: app.origin }) }, text('div', 'name', title), text('div', 'small', under)),
        button('switch', '', () => act('switch', { origin: app.origin, on: !app.on }), { role: 'switch', aria: { checked: app.on, label: `Allow ${title}` } }));
    }); // prettier-ignore
    const activities = state.activities.map((a) =>
      make('button', { type: 'button', className: 'row', onclick: () => go('activity', { id: a.id }) },
        text('span', a.ended ? (a.error && a.error !== 'stopped' ? 'dot bad' : 'dot') : 'dot live', ''),
        text('span', 'what name', titles(appOf(a.origin))[0]),
        text('span', 'small', CLIS[a.cli].name),
        text('span', 'small time', a.ended ? time(a.at) : 'Now'))); // prettier-ignore
    return [
      text('h1', '', 'gg-login is on'),
      make('p', { className: 'lead' }, `Apps you allow can use your ${have.join(' and ')}. `, have.length < 2 && button('link', `Add ${have[0] === 'Claude' ? 'ChatGPT' : 'Claude'}`, () => go('setup'))),
      text('h2', '', 'Apps'),
      ...(apps.length ? apps : [text('p', 'small row', 'None yet. A website or extension asks here the first time it wants to use your AI.')]),
      text('h2', '', 'Activity'),
      ...(activities.length ? activities : [text('p', 'small row', 'Nothing yet. What your apps ask shows up here.')]),
    ];
  },

  app() {
    const app = appOf(view.origin);
    const [title, under] = titles(app);
    return [
      back(),
      text('h1', '', title),
      text('p', 'lead', app.extension ? `${under} ${app.name ? app.origin.slice(19) : ''}` : under),
      text('h2', '', app.on ? 'It can' : 'It’s off. If you switch it on, it can'),
      make('ul', {}, ...CAN.map((c) => text('li', '', c))),
      make('div', { className: 'space' }),
      make('div', { className: 'buttons' }, button('button bad', 'Remove', () => (act('remove', { origin: app.origin }), go('home')))),
    ];
  },

  activity() {
    const a = state.open;
    if (a?.id !== view.id) return [back()];
    const how = a.ended ? (a.error ? (WHY[a.error] ?? 'Didn’t work') : `${time(a.at)}, took ${Math.max(1, Math.round((a.ended - a.at) / 1000))} s`) : 'answering now';
    return [
      back(),
      text('h1', '', titles(appOf(a.origin))[0]),
      text('p', 'lead', [`${CLIS[a.cli].name}${a.model ? ` ${a.model}` : ''}`, how].join(', ')),
      text('h2', '', 'Question'),
      text('p', 'said', a.question.trim()),
      text('h2', '', 'Answer'),
      text('p', 'said', a.answer.trim() || (a.ended ? a.message || 'No text.' : '…')),
      a.ended && a.error && a.answer.trim() && a.message ? text('p', 'said bad', a.message) : null,
      make('div', { className: 'space' }),
      make('div', { className: 'foot' },
        text('p', 'small', 'Kept on this Mac until you quit gg-login.'),
        !a.ended && make('div', { className: 'buttons' }, button('button', 'Stop', () => act('stop', { id: a.id })))),
    ]; // prettier-ignore
  },
};

/** Which screen it has to be: what needs the user comes before what they were looking at. */
function current() {
  if (!state) return 'starting';
  if (state.status !== 'on') return state.status;
  if (state.asking.length) return 'asking';
  if (!state.clis) return 'starting';
  if (view.name === 'setup' || !Object.keys(CLIS).some(ready)) return 'setup';
  if (view.name === 'app' && !state.apps.some((a) => a.origin === view.origin)) return 'home';
  return view.name === 'asking' ? 'home' : view.name;
}

function draw() {
  const name = current();
  if (name === 'asking' && view.asked !== state.asking[0].id) view = { name: 'home', asked: state.asking[0].id };
  if (name === 'setup') view = { name: 'setup' }; // stays until Continue, also once one is ready
  const now = JSON.stringify([name, view, state]);
  if (now === drawn) return; // so selected text and focus stay
  drawn = now;
  const chosen = getSelection();
  if (name === 'activity' && !chosen.isCollapsed && main.dataset.screen === name) return void (drawn = ''); // they are copying
  const focus = [...main.querySelectorAll('button')].indexOf(document.activeElement);
  const same = main.dataset.screen === name;
  const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
  main.dataset.screen = name;
  main.className = name === 'app' || name === 'activity' ? 'inner' : '';
  main.replaceChildren(...screens[name]().filter(Boolean));
  if (same && focus >= 0) main.querySelectorAll('button')[focus]?.focus({ preventScroll: true });
  if (same && name === 'activity' && atEnd && !state.open?.ended) scrollTo(0, document.documentElement.scrollHeight);
}

gg.onState((next) => {
  state = next;
  draw();
});
draw();
act('loaded');
