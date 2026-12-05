// The shim's node-ipc layer sends through createOrderedSend.
const assert = require('node:assert/strict');
const test = require('node:test');
const core = require('../tauri/shim_core');

// A send whose invokes resolve only when the test says so.
function deferredSend() {
  const sent = [];
  const pending = [];
  const send = (label, message) => {
    sent.push([label, message]);
    return new Promise((resolve, reject) => { pending.push({ resolve, reject }); });
  };
  return { send, sent, pending };
}
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

test('back-to-back sends to a window keep their order when the first invoke resolves late', async () => {
  const { send, sent, pending } = deferredSend();
  const ordered = core.createOrderedSend(send);
  ordered('w2', 'first');
  ordered('w2', 'second');
  await settle();
  assert.deepEqual(sent, [['w2', 'first']], 'the second waits for the first');
  pending[0].resolve();
  await settle();
  assert.deepEqual(sent, [['w2', 'first'], ['w2', 'second']]);
});

test('sends to different windows do not wait for each other', async () => {
  const { send, sent } = deferredSend();
  const ordered = core.createOrderedSend(send);
  ordered('w2', 'to two');
  ordered('w3', 'to three');
  await settle();
  assert.deepEqual(sent, [['w2', 'to two'], ['w3', 'to three']]);
});

test('a failed send reports its failure and does not hold back the next', async () => {
  const { send, sent, pending } = deferredSend();
  const ordered = core.createOrderedSend(send);
  const first = ordered('w2', 'first');
  ordered('w2', 'second');
  await settle();
  pending[0].reject(new Error('window gone'));
  await assert.rejects(first, /window gone/);
  await settle();
  assert.deepEqual(sent.map(([, m]) => m), ['first', 'second']);
});
