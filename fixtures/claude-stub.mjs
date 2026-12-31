#!/usr/bin/env node
// Stands in for Claude Code, as codex-stub.mjs does for Codex.
import { appendFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const here = process.argv[1].replace(/[^/]*$/, '');
const mode = readFileSync(here + 'mode', 'utf8').trim();
const { pid } = process;
const log = (o) => appendFileSync(here + 'log', JSON.stringify({ pid, ...o }) + '\n');
const args = process.argv.slice(2);
const put = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const event = (e) => put({ type: 'stream_event', event: e });
const text = (t) => event({ type: 'content_block_delta', delta: { type: 'text_delta', text: t } });
log({ args, env: Object.keys(process.env) });

if (args[0] === '--version') console.log('0.0.0 (Claude Code stub)');
else if (args[0] === 'auth') {
  console.log(JSON.stringify({ loggedIn: mode !== 'signed-out' }));
  process.exit(mode === 'signed-out' ? 1 : 0);
} else
  createInterface({ input: process.stdin })
    .on('line', (line) => {
      const m = JSON.parse(line);
      // all of an answer arrives at once, the hardest case for stopping in the middle
      process.stdout.cork();
      process.nextTick(() => process.stdout.uncork());
      log({ claude: m });
      if (m.type === 'control_request')
        put({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { models: [{ value: 'haiku', displayName: 'Haiku' }] } } });
      else if (m.type === 'user') {
        if (mode === 'crash') process.exit(3);
        if (mode === 'hang') return;
        if (mode === 'signed-out') return put({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' });
        put({ type: 'system', subtype: 'init', tools: ['mcp__app__act', ...args.find((a) => a.startsWith('--tools=')).slice(8).split(',').filter(Boolean), ...(mode === 'extra-tool' ? ['Bash'] : [])], mcp_servers: [{ name: 'app' }] });
        event({ type: 'message_start' });
        text('half');
        event({ type: 'message_start' });
        text(m.message.content.at(-1).text);
        event({ type: 'message_stop' });
        const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'act', arguments: { lines: ['click 1 2'] } } };
        put({ type: 'control_request', request_id: 'c', request: { subtype: 'mcp_message', server_name: 'app', message: call } });
      } else if (m.type === 'control_response' && m.response.response.mcp_response.result.content[0].text === 'Got it.')
        put({ type: 'result', subtype: 'success', is_error: false, usage: { input_tokens: 4, cache_read_input_tokens: 6, output_tokens: 2 } });
    })
    .on('close', () => process.exit(0));
