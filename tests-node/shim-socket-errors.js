// The tests drive the socket's event entry point, which the shim names _event.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const core = require('../tauri/shim_core');

// Loads the shim's net.Socket with net_write answered by `write`.
function socketShim(write) {
  const calls = [];
  const sockets = new Map();
  let seq = 0;
  const Socket = core.createSocketClass({
    EventEmitter,
    buffer: () => Buffer,
    sockets,
    newId: (kind) => { seq += 1; return `main:${kind}${seq}`; },
    invoke: (command, args) => {
      calls.push(command);
      return command === 'net_write' ? write(args) : Promise.resolve();
    },
  });
  return { Socket, calls };
}

const closed = () => Promise.reject(new Error('socket main:s1 is closed'));
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

test('a socket reports one error however many writes fail after its peer closed', async () => {
  const { Socket } = socketShim(closed);
  const s = new Socket();
  const errors = [];
  s.on('error', (e) => errors.push(e));
  const callbacks = [];
  for (let i = 0; i < 5; i += 1) s.write(`message ${i}`, (e) => callbacks.push(e));
  await settle();
  assert.equal(errors.length, 1);
  assert.equal(errors[0].code, 'EPIPE');
  assert.match(errors[0].message, /is closed/);
  assert.equal(callbacks.length, 5, 'every write callback learns of the failure');
  assert.ok(callbacks.every((e) => e && e.code === 'EPIPE'));
});

test('writes after destroy fail through their callback only', async () => {
  const { Socket, calls } = socketShim(closed);
  const s = new Socket();
  const errors = [];
  s.on('error', (e) => errors.push(e));
  s.destroy();
  let failure;
  assert.equal(s.write('late', (e) => { failure = e; }), false);
  await settle();
  assert.deepEqual(errors, []);
  assert.equal(failure.code, 'ERR_STREAM_DESTROYED');
  assert.ok(!calls.includes('net_write'), 'nothing is sent to a destroyed socket');
});

test('writes after close fail through their callback only', async () => {
  const { Socket } = socketShim(closed);
  const s = new Socket();
  const errors = [];
  s.on('error', (e) => errors.push(e));
  s._event({ event: 'close' });
  let failure;
  s.write('late', (e) => { failure = e; });
  await settle();
  assert.deepEqual(errors, []);
  assert.equal(failure.code, 'ERR_STREAM_DESTROYED');
});

test('an error from the connection is not followed by write errors', async () => {
  const { Socket } = socketShim(closed);
  const s = new Socket();
  const errors = [];
  s.on('error', (e) => errors.push(e));
  s._event({ event: 'error', error: { code: 'ECONNRESET', message: 'reset' } });
  s.write('after reset');
  await settle();
  assert.deepEqual(errors.map((e) => e.code), ['ECONNRESET']);
});

test('a successful write calls back with no error', async () => {
  const { Socket } = socketShim(() => Promise.resolve());
  const s = new Socket();
  const results = [];
  s.write('ok', (e) => results.push(e));
  await settle();
  assert.deepEqual(results, [undefined]);
});
