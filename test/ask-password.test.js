import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { askPassword } from '../scripts/ask-password.js';

function fakeTerminal() {
  const input = Object.assign(new PassThrough(), { isTTY: true, raw: [], setRawMode(on) { this.raw.push(on); } });
  const shown = [];
  return { input, output: { write: (text) => shown.push(text) }, shown };
}
const type = async (input, ...keys) => { for (const key of keys) { input.write(key); await new Promise(setImmediate); } };

test('password prompt: stays visible, shows stars, and never shows the password', async () => {
  const { input, output, shown } = fakeTerminal();
  const answer = askPassword('Host password: ', { input, output });
  await type(input, 'h', 'x', '\u007f', '\u001b[A', 'unter 2', '\r');
  assert.equal(await answer, 'hunter 2');
  assert.equal(shown.join(''), 'Host password: **\b \b*******\n');
  assert.deepEqual(input.raw, [true, false], 'the terminal is put back to normal');
});

test('password prompt: a pasted password with a line ending works, and Ctrl+C quits', async () => {
  const first = fakeTerminal();
  const pasted = askPassword('', first);
  await type(first.input, 'pasted-secret\r\n');
  assert.equal(await pasted, 'pasted-secret');
  const second = fakeTerminal();
  let quit = false;
  askPassword('', { ...second, quit: () => { quit = true; } });
  await type(second.input, 'abc', '\u0003');
  assert.equal(quit, true);
});
