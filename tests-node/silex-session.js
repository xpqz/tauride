// npm run test:unit
// Silent execute through ide.js's real message loop (rd) with fake protocol traffic.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = process.env.TAURIDE_TEST_ROOT || path.resolve(__dirname, '..');
const text = fs.readFileSync(path.join(root, 'src/ide.js'), 'utf8');
// eslint-disable-next-line import/no-dynamic-require -- the root comes from the environment
const silexCore = require(path.join(root, 'src/silex.js'));

function session() {
  const added = []; const sent = []; const own = []; const handled = [];
  const timers = new Map(); let nextId = 0; let now = 1000;
  class Clock extends Date { constructor() { super(now); } }
  const ide = {
    floating: false,
    promptType: 1,
    wins: { 0: { add: (x) => added.push(Array.from(x, (v) => ({ ...v }))) } },
    // As the desktop's send (src/cn.js): an Execute is dropped while the interpreter is busy.
    rawSend: (...x) => { ide.promptType && own.push(x); },
    updateInputState() {},
    refreshOutputCommandState() {},
    refreshInlineInspectionState() {},
    handlers: {
      SetPromptType(x) { ide.promptType = x.type; handled.push(['SetPromptType', x.type]); },
      EchoInput(x) { handled.push(['EchoInput', x.input]); },
      HadError() { handled.push(['HadError']); },
      OpenWindow(x) { handled.push(['OpenWindow', x.name]); },
    },
  };
  const D = {
    ide,
    send: (...x) => sent.push(x),
    prf: { floating: () => false, pfkeys: () => [] },
    silexCore,
    remoteIdentification: { version: '21.0.0', arch: 'Unicode/64' },
  };
  const start = text.indexOf('  const mq =');
  const end = text.indexOf('  ide.tracer =', start);
  assert.ok(start >= 0 && end > start);
  vm.runInNewContext(text.slice(start, end), {
    ide,
    D,
    Date: Clock,
    window: {},
    toastr: { error() {} },
    setTimeout: (callback, delay) => {
      nextId += 1;
      timers.set(nextId, { callback, delay });
      return nextId;
    },
    clearTimeout: (id) => timers.delete(id),
  });
  // rd() throttles to one run per 20ms: advance the clock and fire what it scheduled.
  const recv = (name, args) => {
    now += 100; D.recv(name, args);
    while (timers.size) {
      const [id, timer] = timers.entries().next().value;
      timers.delete(id); now += timer.delay; timer.callback();
    }
  };
  return {
    ide, D, added, sent, own, handled, recv,
  };
}

const out = (s) => s.added.flat().map((x) => x.text).join('');
const tagOf = (s) => /'([^']*-RIDE:)'/.exec(s.own[0][1].text)[1];

test('echo, output and busy prompt of a silent query never reach the session window', async () => {
  const s = session();
  const p = s.D.silex('⎕IO');
  assert.equal(s.own.length, 1);
  assert.equal(s.own[0][0], 'Execute');
  const tag = tagOf(s);
  s.recv('EchoInput', { input: s.own[0][1].text });
  s.recv('SetPromptType', { type: 0 });
  s.recv('AppendSessionOutput', { result: `${tag}[0,1]\n`, type: 2 });
  s.recv('SetPromptType', { type: 1 });
  assert.deepEqual(await p, 1);
  assert.equal(s.added.length, 0, `session saw: ${out(s)}`);
  assert.deepEqual(s.handled, [], 'the IDE handlers saw none of the silent traffic');
  assert.equal(s.ide.silex.busy(), false);
});

test('a silent error is swallowed too and rejects the promise', async () => {
  const s = session();
  const p = s.D.silex('1÷0');
  const tag = tagOf(s);
  s.recv('EchoInput', { input: s.own.at(-1)[1].text });
  s.recv('SetPromptType', { type: 0 });
  s.recv('AppendSessionOutput', { result: `${tag}[1,"DOMAIN ERROR","Divide by zero"]\n` });
  s.recv('SetPromptType', { type: 1 });
  await assert.rejects(p, /DOMAIN ERROR/);
  assert.equal(s.added.length, 0);
  assert.deepEqual(s.handled, []);
});

test('ordinary output after a silent query still reaches the session', async () => {
  const s = session();
  const p = s.D.silex('1');
  const tag = tagOf(s);
  s.recv('AppendSessionOutput', { result: `${tag}[0,1]\n` });
  s.recv('SetPromptType', { type: 1 });
  await p;
  s.recv('AppendSessionOutput', { result: 'visible\n', type: 1 });
  assert.equal(out(s), 'visible\n');
});

test('messages other than the silent traffic pass through during a query', async () => {
  const s = session();
  const p = s.D.silex('1');
  const tag = tagOf(s);
  s.recv('OpenWindow', { name: 'foo' });
  s.recv('AppendSessionOutput', { result: `${tag}[0,1]\n` });
  s.recv('SetPromptType', { type: 1 });
  await p;
  assert.deepEqual(s.handled, [['OpenWindow', 'foo']]);
});

test('a user Execute sent during a query is held until it finishes', async () => {
  const s = session();
  const p = s.D.silex('1');
  const tag = tagOf(s);
  s.recv('AppendSessionOutput', { result: s.own.at(-1)[1].text, type: 14 });
  s.recv('SetPromptType', { type: 0 });
  s.D.send('Execute', { trace: 0, text: '      2+2\n' });
  assert.deepEqual(s.sent, [], 'the user line is not sent while the query runs');
  s.recv('AppendSessionOutput', { result: `${tag}[0,1]\n` });
  assert.deepEqual(s.sent, []);
  s.recv('SetPromptType', { type: 1 });
  assert.equal(await p, 1);
  assert.deepEqual(s.sent, [['Execute', { trace: 0, text: '      2+2\n' }]], 'released after the query');
  assert.equal(s.added.length, 0);
  // The user's own run is now visible as usual.
  s.recv('EchoInput', { input: '      2+2\n' });
  s.recv('AppendSessionOutput', { result: '4\n', type: 1 });
  assert.equal(out(s), '4\n');
  assert.deepEqual(s.handled, [['EchoInput', '      2+2\n']]);
});

test('a user Execute while no query runs is sent at once', () => {
  const s = session();
  s.D.send('Execute', { trace: 0, text: '      1\n' });
  assert.deepEqual(s.sent, [['Execute', { trace: 0, text: '      1\n' }]]);
});

test('a query made while a line runs is sent once the IDE knows of its ready prompt (#334)', async () => {
  const s = session();
  s.D.send('Execute', { trace: 0, text: '      ⎕DL 1\n' });
  s.recv('SetPromptType', { type: 0 });
  const p = s.D.silex('1');
  assert.equal(s.own.length, 0);
  s.recv('SetPromptType', { type: 1 });
  assert.equal(s.own.length, 1, 'the query is sent');
  s.recv('SetPromptType', { type: 0 });
  s.recv('AppendSessionOutput', { result: `${tagOf(s)}[0,1]\n` });
  s.recv('SetPromptType', { type: 1 });
  assert.equal(await p, 1);
  assert.equal(s.ide.silex.busy(), false);
});
