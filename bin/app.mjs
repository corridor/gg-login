// The link to the Mac app (mac/), which starts gg-login as a process of its own and shows what happens here in a window.
// They talk over the private channel between the two processes: there is no address another program or a site could reach.

const channel = process.env.GG_LOGIN_APP ? (process.parentPort ?? (process.send ? process : null)) : null;
delete process.env.GG_LOGIN_APP; // not for the CLIs

export const inApp = channel !== null;

/** Tells the app something; nothing without the app. */
export function tell(message) {
  if (!channel) return;
  if (process.parentPort) channel.postMessage(message);
  else channel.send(message, () => {}); // the app may just have gone
}

/** Does what the app asks for: `handlers` has one function for each `type` of message. */
export function listen(handlers) {
  channel?.on('message', (event) => {
    const message = process.parentPort ? event.data : event;
    if (Object.hasOwn(handlers, message?.type)) handlers[message.type](message);
  });
}

const MAX_NAME = 60;
/** An extension's own name for itself, as one short line. Anyone can claim any name, so it never stands alone. */
export const cleanName = (name) =>
  typeof name === 'string' ? name.replace(/[\p{C}\p{Z}]+/gu, ' ').trim().slice(0, MAX_NAME) : ''; // prettier-ignore

/** What the model says in one line of a run's output, or ''. */
export function spoken(line) {
  let d;
  try {
    d = JSON.parse(line);
  } catch {
    return '';
  }
  if (d?.type === 'stream_event' && !d.parent_tool_use_id) {
    if (d.event?.type === 'message_start') return '\n\n';
    if (d.event?.delta?.type === 'text_delta') return String(d.event.delta.text ?? '');
  }
  if (d?.type === 'item.completed' && d.item?.type === 'agent_message') return `${d.item.text ?? ''}\n\n`;
  return '';
}
