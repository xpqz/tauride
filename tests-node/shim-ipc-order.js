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

test('a message is sent as it was when queued, not as its caller later changed it', async () => {
  const { send, sent, pending } = deferredSend();
  const ordered = core.createOrderedSend(send);
  ordered('w2', { event: 'add', data: { text: 'busy' } });
  const message = { event: 'add', data: { text: 'first', lines: ['a'] } };
  ordered('w2', message);
  message.data.text = 'second';
  message.data.lines.push('b');
  ordered('w2', message);
  for (let i = 0; i < 3; i += 1) {
    await settle();
    pending[i].resolve();
  }
  await settle();
  assert.deepEqual(sent.slice(1).map(([, m]) => m.data), [
    { text: 'first', lines: ['a'] },
    { text: 'second', lines: ['a', 'b'] },
  ]);
});

test('a message that cannot be serialized fails its own send only', async () => {
  const { send, sent } = deferredSend();
  const ordered = core.createOrderedSend(send);
  const cyclic = { event: 'add' };
  cyclic.data = cyclic;
  await assert.rejects(ordered('w2', cyclic), TypeError);
  ordered('w2', { event: 'add', data: 1 });
  await settle();
  assert.deepEqual(sent, [['w2', { event: 'add', data: 1 }]]);
});

test('a queued message keeps the values Tauri\'s IPC converts: maps, byte arrays, buffers, custom', async () => {
  const { send, sent } = deferredSend();
  const ordered = core.createOrderedSend(send);
  ordered('w2', {
    event: 'add',
    data: {
      map: new Map([['entry', 42]]),
      bytes: new Uint8Array([2, 3]),
      buf: new Uint8Array([4]).buffer,
      custom: { __TAURI_TO_IPC_KEY__: () => 7 },
    },
  });
  await settle();
  assert.deepEqual(sent, [['w2', {
    event: 'add',
    data: {
      map: { entry: 42 }, bytes: [2, 3], buf: [4], custom: 7,
    },
  }]]);
});

test('a send made while a message is converted goes after that message', async () => {
  const { send, sent, pending } = deferredSend();
  const ordered = core.createOrderedSend(send);
  ordered('w2', {
    event: 'add',
    data: { __TAURI_TO_IPC_KEY__: () => { ordered('w2', { event: 'add', data: 'inner' }); return 'outer'; } },
  });
  await settle();
  pending[0].resolve();
  await settle();
  assert.deepEqual(sent.map(([, m]) => m.data), ['outer', 'inner']);
});

test('a serializer that throws fails its own send and frees its place', async () => {
  const { send, sent, pending } = deferredSend();
  const ordered = core.createOrderedSend(send);
  const failed = ordered('w2', { event: 'add', data: { __TAURI_TO_IPC_KEY__: () => { throw new Error('no'); } } });
  ordered('w2', { event: 'add', data: 2 });
  await assert.rejects(failed, /no/);
  await settle();
  assert.deepEqual(sent.map(([, m]) => m.data), [2]);
  pending[0].resolve();
});

test('a serializer that throws a falsy value still fails its send', async () => {
  const { send, sent } = deferredSend();
  const ordered = core.createOrderedSend(send);
  // eslint-disable-next-line no-throw-literal -- the case under test
  const failed = ordered('w2', { event: 'add', data: { __TAURI_TO_IPC_KEY__: () => { throw null; } } });
  await assert.rejects(failed, (e) => e === null);
  await settle();
  assert.deepEqual(sent, []);
});
