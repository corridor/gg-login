#!/usr/bin/env node
// Stands in for the Codex CLI. Its mode is read from the file beside it, since gg-login trims the environment.
import { appendFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const here = process.argv[1].replace(/[^/]*$/, '');
const mode = readFileSync(here + 'mode', 'utf8').trim();
const log = (o) => appendFileSync(here + 'log', JSON.stringify(o) + '\n');
const args = process.argv.slice(2);
const put = (o) => process.stdout.write(JSON.stringify(o) + '\n');
log({ args, env: Object.keys(process.env), cwd: process.cwd(), pid: process.pid });

if (args[0] === '--version') console.log('codex-cli 0.0.0-stub');
else if (args[0] === 'features') console.log(mode === 'no-lockdown' ? 'apps stable true' : 'shell_tool stable true\napps stable true');
else if (args[0] === 'login' && args[1] === 'status') {
  console.error(mode === 'signed-out' ? 'Not logged in' : 'Logged in using ChatGPT');
  process.exit(mode === 'signed-out' ? 1 : 0);
} else if (args[0] === 'login') process.exit(0);
else if (args.includes('mcp')) console.log(mode === 'mcp-unreadable' ? 'oops' : '[{"name":"notes"}]');
else if (args[0] === 'exec') {
  let prompt = '';
  for await (const c of process.stdin) prompt += c;
  put({ type: 'item.completed', item: { type: 'agent_message', text: prompt } });
} else if (args[0] === 'app-server') {
  let n = 0;
  createInterface({ input: process.stdin })
    .on('line', (line) => {
      const m = JSON.parse(line);
      // all of an answer arrives at once, the hardest case for stopping in the middle
      process.stdout.cork();
      process.nextTick(() => process.stdout.uncork());
      log({ got: m });
      const answer = (result) => put({ id: m.id, result });
      const threadId = m.params?.threadId;
      const send = (method, params) => put({ method, params: { threadId, ...params } });
      if (m.method === 'initialize') answer({});
      else if (m.method === 'model/list') answer({ data: [{ model: 'stub-1', displayName: 'Stub', isDefault: true }] });
      else if (m.method === 'mcpServerStatus/list') answer({ data: [{ name: 'notes', tools: mode === 'mcp-on' ? { read: {} } : {} }] });
      else if (m.method === 'account/read') answer({ account: mode === 'signed-out' ? null : { type: 'chatgpt' } });
      else if (m.method === 'thread/start') answer({ thread: { id: `t${++n}` } });
      else if (m.method === 'turn/start') {
        answer({ turn: { id: `turn-${threadId}` } });
        send('turn/started', { turn: { id: `turn-${threadId}` } });
        if (mode === 'hang') return;
        if (mode === 'search') send('item/started', { item: { type: 'webSearch' } });
        if (mode === 'crash') process.exit(3);
        if (mode === 'shell') {
          send('item/started', { item: { type: 'commandExecution' } });
          return send('item/agentMessage/delta', { delta: 'too late' });
        }
        if (mode === 'approval') return put({ id: 900, method: 'item/commandExecution/requestApproval', params: { threadId } });
        if (mode === 'no-model')
          return send('turn/completed', { turn: { status: 'failed', error: { message: 'http 400: {"error":{"code":"model_not_found","message":"No such model"}}' } } });
        if (mode === 'text') {
          send('item/agentMessage/delta', { delta: 'half' });
          send('error', { willRetry: true, error: { message: 'again' } });
          send('item/agentMessage/delta', { delta: 'click 1 2 é' });
        } else
          for (const id of [800, 801])
            put({ id, method: 'item/tool/call', params: { threadId, callId: 'c1', tool: 'act', arguments: { lines: ['click 1 2'] } } });
        send('thread/tokenUsage/updated', { tokenUsage: { last: { inputTokens: 10, outputTokens: 2 } } });
        send('turn/completed', { turn: { status: 'completed' } });
      }
    })
    .on('close', () => process.exit(0));
}
