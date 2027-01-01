// npm run test:unit
// <RD> in the Session (src/reformat.js) over fake protocol traffic.
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/reformat');

// format(text) stands for the interpreter: it gives the text of its reply.
const fake = (format, { runRaw = () => Promise.resolve() } = {}) => {
  const sent = [];
  const raw = [];
  const r = core.create({
    send: (name, args) => sent.push([name, args]),
    runRaw: (command) => { raw.push(command); return runRaw(command); },
  });
  const name = () => '__Ride_Reformat__';
  const open = (win = 7) => r.filter('OpenWindow', { name: name(), token: win, debugger: 0 });
  const reply = (win = 7) => {
    const { text } = sent.find((x) => x[0] === 'FormatCode')[1];
    return r.filter('ReplyFormatCode', { win, text: format(text) })
      && r.filter('CloseWindow', { win });
  };
  return {
    r,
    sent,
    raw,
    open,
    reply,
    run: async (lines) => { const p = r.run(lines); open(); reply(); return p; },
  };
};

test('formats lines as the body of a function, indented by six with labels at five', async () => {
  const f = fake(([header]) => [` ${header}`, ' :If a', '     b←1', 'end:', ' :EndIf']);
  assert.deepEqual(
    await f.run(['      :If  a', '      b  ←  1', '      end:', '      :EndIf']),
    ['      :If a', '          b←1', '     end:', '      :EndIf'],
  );
  assert.deepEqual(f.raw, [], 'no command for a function');
  assert.deepEqual(f.sent.map((x) => x[0]), ['Edit', 'FormatCode', 'CloseWindow']);
});

test('formats a class, namespace or interface as a script, indented by six', async () => {
  for (const first of [':Namespace', ':class  c', '  :Interface i', '⍝ note']) {
    const lines = [`      ${first}`, ...(first === '⍝ note' ? ['      :Namespace n'] : []), '      a←1', '      :End'];
    const f = fake((text) => text.map((s) => (s === 'a←1' ? '    a←1' : s)));

    assert.deepEqual(await f.run(lines), lines.map((s) => s.replace('a←1', '    a←1')), first);
    assert.deepEqual(f.raw, [')ED ○__Ride_Reformat__'], first);
    assert.deepEqual(f.sent.map((x) => x[0]), ['FormatCode', 'CloseWindow'], first);
  }
});

test('other keywords are code of a function', () => {
  for (const s of [':Section', ':If 1', ':Namespaces', 'a←1', '', '{']) assert.equal(core.isScript([s]), false, s);
});

test('formats a script as a function if no command can run', async () => {
  const f = fake((text) => text, { runRaw: () => null });
  const lines = ['      :Namespace', '      :EndNamespace'];
  assert.deepEqual(await f.run(lines), lines);
  assert.deepEqual(f.sent.map((x) => x[0]), ['Edit', 'FormatCode', 'CloseWindow']);
});

test('formats a script as a function if the command opens no window', async () => {
  for (const end of [() => Promise.resolve(), () => Promise.reject(new Error('interrupted'))]) {
    const f = fake((text) => text, { runRaw: end });
    const p = f.r.run(['      :Namespace']);

    await new Promise((resolve) => { setImmediate(resolve); });
    f.open(); f.reply();

    assert.deepEqual(await p, ['      :Namespace']);
    assert.deepEqual(f.sent.map((x) => x[0]), ['Edit', 'FormatCode', 'CloseWindow']);
  }
});

test('formatting again changes nothing, also of a comment', async () => {
  // The interpreter leaves comments as they are.
  const format = (text) => text.map((s) => (/^\s*⍝/.test(s) ? s : s.replace(/^\s*/, ' ')));
  const once = await fake(format).run(['⍝ a', '      ⍝ b', '          ⍝ c', 'd←1']);
  assert.deepEqual(once, ['      ⍝ a', '      ⍝ b', '          ⍝ c', '      d←1']);
  assert.deepEqual(await fake(format).run(once), once);
});

test('keeps blank lines, and lines with user and system commands', async () => {
  const lines = ['      ', '', '      ]disp   -x=1.50', '  )LOAD  a 1.0', '      ]??  a', ')ed  b'];
  const f = fake((text) => text.map((s) => s.replace(/ /g, '')));
  assert.deepEqual(await f.run(lines), lines);
});

test('a closing bracket does not make a line a command', async () => {
  const f = fake((text) => text.map((s) => ` ${s.replace(/ /g, '')}`));
  assert.deepEqual(await f.run(['      )  ,  1', '      ]  +  2']), ['      ),1', '      ]+2']);
});

test('keeps the lines if the number of lines differs or no text comes', async () => {
  const lines = ['      a', '      b'];
  assert.deepEqual(await fake(() => ['f', 'a']).run(lines), lines);
  const f = fake();
  const p = f.r.run(lines);
  f.open();
  f.r.filter('CloseWindow', { win: 7 });
  assert.deepEqual(await p, lines);
});

test('keeps the lines if another run is going on, or the interpreter goes', async () => {
  const f = fake((text) => text.map((s) => s.toUpperCase()));
  const first = f.r.run(['      a']);
  assert.deepEqual(await f.r.run(['      b']), ['      b']);
  f.r.cancel();
  assert.deepEqual(await first, ['      a']);
});

test('a run that gets no answer does not block later ones', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const f = fake((text) => text.map((s) => s.toUpperCase()));
  f.r.run(['      a']);
  t.mock.timers.tick(5000);
  assert.deepEqual(await f.run(['      b']), ['      B']);
});

test('takes only the messages of its own window', () => {
  const f = fake();
  assert.equal(f.r.filter('OpenWindow', { name: 'foo', token: 1, debugger: 0 }), false);
  assert.equal(f.r.filter('CloseWindow', { win: 1 }), false);
  f.r.run(['      a']);
  assert.equal(f.r.filter('OpenWindow', { name: 'foo', token: 1, debugger: 0 }), false);
  assert.equal(f.open(), true);
  assert.equal(f.r.filter('CloseWindow', { win: 1 }), false);
  assert.equal(f.r.filter('SetPromptType', { type: 1 }), false);
  assert.equal(f.r.filter('ReplyFormatCode', { win: 1, text: [] }), false);
});

test('claims the messages about its window, and no others', () => {
  const f = fake();
  f.r.run(['      a']);
  assert.equal(f.r.claims(...f.sent[0]), true, 'Edit');
  assert.equal(f.r.claims('OpenWindow', { name: '__Ride_Reformat__', token: 7 }), true);
  assert.equal(f.r.claims('CloseWindow', { win: 7 }), false, 'the window is not known yet');
  f.open();
  for (const [name, args] of f.sent) assert.equal(f.r.claims(name, args), true, name);
  assert.equal(f.r.claims('ReplyFormatCode', { win: 7, text: [] }), true);
  assert.equal(f.r.claims('ReplyFormatCode', { win: 1, text: [] }), false);
  assert.equal(f.r.claims('Edit', { text: 'foo' }), false);
  assert.equal(f.r.claims('SetPromptType', { type: 1 }), false);
  assert.equal(f.r.claims('GetWindowLayout'), false);
});

test('closes a window that opens too late', () => {
  const f = fake();
  assert.equal(f.open(9), true);
  assert.deepEqual(f.sent, [['CloseWindow', { win: 9 }]]);
});

test('the log of the interpreter does not show the command', () => {
  const lines = ['      a\n', '      )ED ○__Ride_Reformat__\n', '      )ED foo\n'].map((text) => ({ text, type: 14 }));
  assert.deepEqual(core.withoutOwn(lines).map((x) => x.text), ['      a\n', '      )ED foo\n']);
});

test('with Ride\'s own formatter, only the indents change', () => {
  const lines = ['      :Namespace', '      a  ←  1', '', '      ]box  on', '      :EndNamespace'];
  const calls = [];
  const indentLines = (x, script) => { calls.push([x, script]); return x.map((s) => `  ${s}`); };
  assert.deepEqual(
    core.indent(lines, indentLines),
    ['        :Namespace', '        a  ←  1', '', '      ]box  on', '        :EndNamespace'],
  );
  assert.deepEqual(calls, [[[':Namespace', 'a  ←  1', '', ']box  on', ':EndNamespace'], true]]);
});
