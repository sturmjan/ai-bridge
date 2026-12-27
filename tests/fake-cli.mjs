/**
 * Falesne claude / codex / agy pro testy: rozhoduje se podle argumentu.
 * FAKE_PCT = vytizeni session okna, ktere "ucet" hlasi.
 */
import fs from 'node:fs';

const args = process.argv.slice(2);
const pctFile = process.env.FAKE_PCT_FILE;
const pct = () => Number(fs.readFileSync(pctFile, 'utf8'));
const bump = () => fs.writeFileSync(pctFile, String(pct() + Number(process.env.FAKE_STEP || 0)));
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const resetsAt = 4102444800; // rok 2100

const stdin = async () => {
  let s = '';
  for await (const c of process.stdin) s += c;
  return s;
};

if (args[0] === 'app-server') {
  const readline = await import('node:readline');
  for await (const line of readline.createInterface({ input: process.stdin })) {
    const m = JSON.parse(line);
    if (m.id === 1) out({ id: 1, result: {} });
    if (m.id === 2) out({ id: 2, result: { rateLimits: { primary: { usedPercent: pct(), windowDurationMins: 300, resetsAt }, secondary: null } } });
  }
} else if (args[0] === 'exec') {
  const prompt = await stdin();
  bump();
  out({ type: 'thread.started', thread_id: 'thread-1' });
  out({ type: 'item.completed', item: { id: 'item_0', type: 'command_execution', command: 'ls', aggregated_output: 'a', status: 'completed' } });
  out({ type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: 'codex: ' + prompt } });
  out({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 5 } });
} else if (args.includes('--input-format')) {
  const msg = JSON.parse(await stdin());
  out({ event: 'init', conversation_id: 'conv-1', init: {} });
  out({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'tool', tool_info: { name: 'view_file', parameters: {}, output: 'x' } } });
  out({ event: 'result', result: { conversation_id: 'conv-1', status: 'SUCCESS', response: 'gemini: ' + msg.message.content, usage: { input_tokens: 10, output_tokens: 2, thinking_tokens: 1 } } });
} else if (args.includes('--version')) {
  process.stdout.write('1.2.0\n');
} else if (args.includes('/usage')) {
  out({ command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ window: 'weekly', remaining_fraction: 1 - pct() / 100 }] }, { name: 'Other Models', buckets: [{ window: 'weekly', remaining_fraction: 0 }] }] } } });
} else {
  // claude
  const prompt = await stdin();
  const probe = args.includes('Reply with 1.');
  if (!probe && !process.env.FAKE_LATE) bump();
  out({ type: 'system', subtype: 'init', session_id: 'sess-1', model: 'fake-model' });
  out({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: pct() / 100, resetsAt } } } });
  if (process.env.FAKE_HANG && !probe) await new Promise(r => setTimeout(r, 60_000));
  // Spotreba, kterou prubezne hlaseni jeste neukazalo.
  if (!probe && process.env.FAKE_LATE) bump();
  out({ type: 'result', result: 'claude: ' + prompt, session_id: 'sess-1', usage: { input_tokens: 3, output_tokens: 4 } });
}
