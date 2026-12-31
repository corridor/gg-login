// The Claude Code side of `POST /ask`: one question, one answer, no agent.
//
// An open Claude Code is one conversation, so each question gets a process of its own. One is started ahead and waits,
// so a question doesn't pay for the start-up. It has no tools, MCP servers, hooks, skills or settings of yours, saves
// nothing, and works in an empty folder. The caller may allow web search, and name one tool, which gg-login answers itself.
import { realpathSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { limitOf, live, output, problem, runLogIn, start, trusted, untrusted } from './ask.mjs';

// How long a Claude Code waits for a question before it is stopped.
const IDLE_MS = 5 * 60_000;
// The name Claude Code knows the caller's tool under: mcp__app__<tool>.
const SERVER = 'app';
// Where its sign-in is, besides what every CLI gets.
const ENV = ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN'];
const ARGS = [
  '-p', '--input-format=stream-json', '--output-format=stream-json', '--verbose', '--include-partial-messages',
  '--strict-mcp-config', '--setting-sources=', '--disable-slash-commands', '--no-session-persistence',
  '--permission-mode=dontAsk', '--settings={"disableAllHooks":true}',
]; // prettier-ignore

// What a question that may use the web gets.
const WEB = ['WebSearch', 'WebFetch'];

const argsFor = ({ effort, web }) => [
  ...ARGS,
  `--tools=${web ? WEB.join(',') : ''}`,
  `--allowedTools=${[`mcp__${SERVER}`, ...(web ? WEB : [])].join(',')}`,
  ...(effort ? [`--effort=${effort}`] : []),
];

let workdir = '';
/** Set once by gg-login: the empty folder Claude Code works in. */
export function setUp(options) {
  ({ workdir } = options);
}

let spare = null; // the Claude Code that waits for a question

/** Two questions with the same key can use the same waiting Claude Code. */
const keyOf = (bin, spec) => {
  const real = realpathSync(bin);
  return JSON.stringify([real, statSync(real).mtimeMs, argsFor(spec)]);
};

async function launch(bin, spec) {
  await mkdir(workdir, { recursive: true, mode: 0o700 });
  const child = start(bin, argsFor(spec), workdir, ENV);
  const claude = { child, key: keyOf(bin, spec), closed: false, errors: '', heard: () => {}, ended: () => {} };
  live.add(child);
  const gone = () => {
    live.delete(child);
    claude.closed = true;
    claude.ended();
  };
  child.on('error', gone);
  child.on('close', gone);
  child.stdin.on('error', () => {});
  child.stderr.on('data', (c) => (claude.errors = (claude.errors + c).slice(-400)));
  createInterface({ input: child.stdout }).on('line', (line) => {
    try {
      claude.heard(JSON.parse(line));
    } catch {
      /* not a message */
    }
  });
  return claude;
}

/** Has a Claude Code waiting for the next question, for a while. */
async function keepOne(bin, spec) {
  if (!spare || spare.closed || spare.key !== keyOf(bin, spec)) {
    const next = await launch(bin, spec);
    spare?.child.kill('SIGKILL');
    spare = next;
  }
  const mine = spare;
  clearTimeout(mine.timer);
  mine.timer = setTimeout(() => {
    if (spare === mine) spare = null;
    mine.child.kill('SIGKILL');
  }, IDLE_MS);
  mine.timer.unref();
}

/** The one that waits, if it fits this question; otherwise a new one. */
async function take(bin, spec) {
  if (!spare || spare.closed || spare.key !== keyOf(bin, spec)) return launch(bin, spec);
  const claude = spare;
  spare = null;
  clearTimeout(claude.timer);
  return claude;
}

/** Gets Claude Code ready before the first question. Sends nothing to a model. */
export async function warm(bin) {
  if (!trusted(bin)) throw untrusted(bin);
  await keepOne(bin, {});
}

const SIGNED_OUT = /not logged in|\/login|authentication_error|invalid (api key|bearer token)/i;
const failed = (words) =>
  SIGNED_OUT.test(words)
    ? problem('signed_out', 'Claude Code is not signed in. Run "claude" in a terminal and sign in.')
    : problem('failed', words.slice(0, 400) || 'Claude Code gave no answer.');

/** Answers one question. `emit` gets each event; aborting `signal` stops Claude Code too. */
export async function ask(bin, spec, { emit, signal }) {
  if (!trusted(bin)) throw untrusted(bin);
  const claude = await take(bin, spec);
  const send = (msg) => claude.child.stdin.write(JSON.stringify(msg) + '\n');
  const request = (request_id, request) => send({ type: 'control_request', request_id, request });
  const tools = [...(spec.web ? WEB : []), ...(spec.tool ? [`mcp__${SERVER}__${spec.tool.name}`] : [])];

  /** What gg-login says as the server of the caller's tool. */
  const serve = ({ method, params }) => {
    if (method === 'initialize')
      return { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: SERVER, version: '1' } };
    if (method === 'tools/list')
      return { tools: [{ name: spec.tool.name, description: spec.tool.description, inputSchema: spec.tool.input }] };
    if (method === 'tools/call' && params?.name === spec.tool.name) {
      emit({ type: 'call', arguments: params.arguments ?? null });
      return { content: [{ type: 'text', text: spec.tool.reply ?? 'Received. End your turn now.' }] };
    }
    return {};
  };

  let partial = false; // text of a reply that isn't whole yet
  let said = false; // an earlier reply of this answer had text, as before a search
  /** Takes in one message; true once the answer is complete. */
  const handle = (msg) => {
    switch (msg.type) {
      case 'control_request': {
        const { subtype, server_name, message } = msg.request ?? {};
        const ours = spec.tool && subtype === 'mcp_message' && server_name === SERVER;
        const response = ours
          ? { subtype: 'success', response: { mcp_response: { jsonrpc: '2.0', id: message.id ?? 0, result: serve(message) } } }
          : { subtype: 'error', error: 'not supported by gg-login' };
        send({ type: 'control_response', response: { ...response, request_id: msg.request_id } });
        break;
      }
      case 'control_response':
        if (msg.response?.subtype === 'error') throw failed(`Claude Code: ${msg.response.error}`);
        break;
      case 'system':
        if (msg.subtype !== 'init') break;
        if ((msg.tools ?? []).some((t) => !tools.includes(t)) || (msg.mcp_servers ?? []).some((s) => s.name !== SERVER))
          throw problem('unsafe', "Claude Code has tools that gg-login couldn't turn off; the call was stopped. Update Claude Code.");
        break;
      case 'stream_event': {
        const { type, delta } = msg.event ?? {};
        if (type === 'message_start') {
          // it starts this reply again: the text so far belongs to the attempt that failed
          if (partial) emit({ type: 'retry' });
          partial = false;
        } else if (type === 'message_stop') {
          said ||= partial;
          partial = false;
        } else if (delta?.type === 'text_delta' && delta.text) {
          emit({ type: 'text', text: said && !partial ? `\n\n${delta.text}` : delta.text });
          partial = true;
        }
        break;
      }
      case 'result': {
        const u = msg.usage;
        if (msg.is_error || msg.subtype !== 'success') throw failed(String(msg.result ?? msg.errors?.join(' ') ?? msg.subtype));
        if (u)
          emit({
            type: 'usage',
            input_tokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
            output_tokens: u.output_tokens,
          });
        return true;
      }
    }
    return false;
  };

  let timer;
  let stop;
  try {
    await new Promise((resolve, reject) => {
      stop = () => reject(problem('stopped', 'Stopped.'));
      if (signal.aborted) return stop();
      signal.addEventListener('abort', stop);
      timer = setTimeout(() => reject(problem('timeout', `Claude Code took longer than ${limitOf(spec)} s.`)), limitOf(spec) * 1000);
      claude.ended = () => reject(failed(`Claude Code stopped${claude.errors.trim() ? `: ${claude.errors.trim()}` : '.'}`));
      if (claude.closed) return claude.ended();
      claude.heard = (msg) => {
        try {
          if (!handle(msg)) return;
          resolve();
        } catch (err) {
          reject(err);
        }
        // it is over: nothing that came along with this message counts
        claude.heard = () => {};
      };
      request('start', { subtype: 'initialize', systemPrompt: spec.system ?? '', ...(spec.tool ? { sdkMcpServers: [SERVER] } : {}) });
      if (spec.model) request('model', { subtype: 'set_model', model: spec.model });
      const content = (spec.images ?? []).map((i) => ({
        type: 'image',
        source: { type: 'base64', media_type: i.type, data: i.data },
      }));
      content.push({ type: 'text', text: spec.prompt });
      send({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' });
      // the next question's
      keepOne(bin, spec).catch(() => {});
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    claude.heard = () => {};
    claude.ended = () => {};
    claude.child.kill('SIGKILL');
  }
}

// ── signing in ──────────────────────────────────────────────────────────────────────────────────────────────────

/** How Claude Code is signed in: 'yes', 'none', or null when it doesn't say. It exits with 1 when signed out. */
export async function signIn(bin) {
  if (!trusted(bin)) return null;
  const out = await output(bin, ['auth', 'status', '--json'], ENV);
  if (out === null) return 'none';
  try {
    return JSON.parse(out).loggedIn ? 'yes' : 'none';
  } catch {
    return null;
  }
}

let signingIn = null;

/** Signs in to Claude Code, once at a time. */
export function logIn(bin) {
  signingIn ??= runLogIn(bin, ['auth', 'login'], ENV).finally(() => (signingIn = null));
  return signingIn;
}
