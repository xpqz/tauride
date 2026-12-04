// npm run test:unit
// The pure part of the notebook pane (src/nb_core.js): parsing an .ipynb
// document into cells and outputs, and recognising a Dyalog notebook.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const nb = require('../src/nb_core');

const fixture = (f) => fs.readFileSync(path.join(__dirname, 'fixtures/nb', f), 'utf8');
const doc = (meta, cells = []) => JSON.stringify({
  nbformat: 4, nbformat_minor: 5, metadata: meta, cells,
});

test('dyalog kernels are runnable', () => {
  assert.equal(nb.parseNotebook(doc({ kernelspec: { name: 'dyalog_apl' } })).runnable, true);
  assert.equal(nb.parseNotebook(doc({ kernelspec: { name: 'dyalog-kernel' } })).runnable, true);
  assert.equal(nb.parseNotebook(doc({ language_info: { name: 'APL' } })).runnable, true);
  const py = nb.parseNotebook(doc({ kernelspec: { name: 'python3' }, language_info: { name: 'python' } }));
  assert.equal(py.runnable, false);
  assert.equal(py.kernel, 'python3');
});

test('rejects non-notebooks', () => {
  assert.throws(() => nb.parseNotebook('{'), /^Error: not a notebook:/);
  assert.throws(() => nb.parseNotebook(JSON.stringify({ nbformat: 3, cells: [] })), /not a notebook:/);
  assert.throws(() => nb.parseNotebook(JSON.stringify({ nbformat: 4 })), /not a notebook:/);
});

test('joins sources and maps outputs', () => {
  const { cells } = nb.parseNotebook(fixture('minimal.ipynb'));
  assert.deepEqual(cells.map((c) => c.type), ['markdown', 'code', 'code']);
  assert.equal(cells[0].source, '# Title\ntext');
  assert.equal(cells[1].outputs[0].kind, 'html');
  assert.equal(cells[1].outputs[0].value, '<pre>1 2 3</pre>');
  assert.equal(cells[2].outputs[0].kind, 'error');
});

test('maps each output type', () => {
  const out = (o) => nb.parseNotebook(doc({}, [{ cell_type: 'code', source: '', outputs: [o] }])).cells[0].outputs;
  assert.deepEqual(out({ output_type: 'stream', name: 'stdout', text: ['a', 'b'] }), [{ kind: 'text', value: 'ab' }]);
  assert.deepEqual(out({ output_type: 'error', traceback: ['x', 'y'] }), [{ kind: 'error', value: 'x\ny' }]);
  assert.deepEqual(out({ output_type: 'display_data', data: { 'image/png': 'QUJD\n', 'text/plain': 'p' } }), [{ kind: 'png', value: 'QUJD' }]);
  assert.deepEqual(out({ output_type: 'execute_result', data: { 'text/plain': ['1 ', '2'] } }), [{ kind: 'text', value: '1 2' }]);
});

test('drops %suspend and ]dinput', () => {
  assert.deepEqual(nb.adaptCell('%suspend on\n]dinput\nf←{\n⍵+1\n}\n\nf 2'), ['f←{', '⍵+1', '}', 'f 2']);
});
test('∇ blocks become one ⎕FX line', () => {
  assert.deepEqual(
    nb.adaptCell("1+1\n∇r←f x\nr←'it''s',x\n∇\nf 2"),
    ['1+1', "{0≠10|⎕DR ⍵:'DEFN ERROR'}⎕FX 'r←f x' 'r←''it''''s'',x'", 'f 2'],
  );
  assert.deepEqual(nb.adaptCell('∇f\n∇'), ["{0≠10|⎕DR ⍵:'DEFN ERROR'}⎕FX ,⊂'f'"]);
});
test('an unterminated ∇ block is sent as typed', () => {
  assert.deepEqual(nb.adaptCell('∇f\n1'), ['∇f', '1']);
});
test('finds commands that replace the workspace', () => {
  assert.equal(nb.destructiveCommand(['  )clear   ⍝ clean', '1']), ')clear');
  assert.equal(nb.destructiveCommand([')XLOAD dfns']), ')XLOAD');
  assert.equal(nb.destructiveCommand(['x←1 ⋄ ⎕OFF']), '⎕OFF');
  assert.equal(nb.destructiveCommand([')copy dfns', "'⎕OFF'"]), null);
});

// The run state machine: one line in flight at a time, driven by RIDE messages.
const drive = () => {
  const io = { calls: [], exec(l) { io.calls.push(['exec', l]); }, send(c, a) { io.calls.push(['send', c, a]); } };
  const ev = [];
  const r = nb.createRunner(io);
  const h = {
    output: (o) => ev.push(o),
    waiting: (p) => ev.push({ waiting: p }),
    done: (d) => ev.push({ done: d }),
  };
  return {
    io, ev, r, h,
  };
};
const prompt = (r, type) => r.recv('SetPromptType', { type });
const out = (r, result, type = 1) => r.recv('AppendSessionOutput', { result, type });

test('runs lines in order and collects each line\'s output', () => {
  const {
    io, ev, r, h,
  } = drive();
  r.run(['1+1', '2+2'], h);
  assert.deepEqual(io.calls, [['exec', '1+1']]);
  r.recv('EchoInput', { input: '      1+1\n' }); prompt(r, 0); out(r, '2\n'); prompt(r, 1);
  assert.deepEqual(io.calls.at(-1), ['exec', '2+2']);
  out(r, '4\n'); prompt(r, 1);
  assert.deepEqual(ev, [{ kind: 'text', value: '2' }, { kind: 'text', value: '4' }, { done: { error: false, interrupted: false } }]);
});
test('continues after an error and cuts back once per tracer', () => {
  const {
    io, ev, r, h,
  } = drive();
  r.run(['f 0', '3'], h);
  out(r, 'DOMAIN ERROR\n'); r.recv('HadError', { error: 11 });
  r.recv('OpenWindow', { debugger: 1, token: 5 });
  r.recv('OpenWindow', { debugger: 1, token: 6 });
  assert.equal(io.calls.length, 1); // nothing is sent at prompt 0
  prompt(r, 1); // the error's own prompt
  assert.deepEqual(io.calls.filter((c) => c[1] === '→').length, 1);
  assert.deepEqual(io.calls.at(-1), ['exec', '→']);
  r.recv('EchoInput', { input: '      →\n' }); prompt(r, 0); out(r, 'cut-back noise\n'); prompt(r, 1);
  assert.deepEqual(io.calls.at(-1), ['exec', '3']);
  out(r, '3\n'); prompt(r, 1);
  assert.deepEqual(ev[0], { kind: 'error', value: 'DOMAIN ERROR' });
  assert.deepEqual(ev.at(-1), { done: { error: true, interrupted: false } });
});
test('incomplete block', () => {
  const {
    io, ev, r, h,
  } = drive();
  r.run(['f←{'], h); prompt(r, 3);
  assert.deepEqual(io.calls.at(-1), ['send', 'ExitMultilineInput', {}]);
  prompt(r, 1);
  assert.match(ev[0].value, /incomplete code block/);
});
test('continuation lines at prompt 3', () => {
  const { io, r, h } = drive();
  r.run(['f←{', '⍵', '}'], h); prompt(r, 3);
  assert.deepEqual(io.calls.at(-1), ['exec', '⍵']);
});
test('waiting for ⍞ input', () => {
  const { ev, r, h } = drive();
  r.run(['⍞'], h); prompt(r, 4);
  assert.deepEqual(ev, [{ waiting: 4 }]);
});
test('ShowHTML goes to the cell', () => {
  const { ev, r, h } = drive();
  r.run(['x'], h); r.recv('ShowHTML', { title: 't', html: '<b>x</b>' }); prompt(r, 1);
  assert.deepEqual(ev[0], { kind: 'html', value: '<b>x</b>' });
});
test('interrupt: weak then strong, stops after the current line', () => {
  const {
    io, ev, r, h,
  } = drive();
  r.run(['⎕DL 9', '1'], h); r.interrupt(); r.interrupt();
  assert.deepEqual(io.calls.slice(1), [['send', 'WeakInterrupt', {}], ['send', 'StrongInterrupt', {}]]);
  prompt(r, 1);
  assert.equal(io.calls.length, 3);
  assert.deepEqual(ev.at(-1), { done: { error: false, interrupted: true } });
});
test('abort', () => {
  const {
    io, ev, r, h,
  } = drive();
  r.run(['1', '2'], h); r.abort(); prompt(r, 1);
  assert.equal(io.calls.length, 1); assert.deepEqual(ev, []); assert.equal(r.busy(), false);
});
test('ignores traffic when idle', () => {
  const { io, r } = drive(); prompt(r, 1); r.recv('OpenWindow', { debugger: 1 });
  assert.deepEqual(io.calls, []);
});
test('UpdateWindow of a tracer also schedules one cut-back', () => {
  const { io, r, h } = drive();
  r.run(['f 0', '3'], h);
  r.recv('HadError', { error: 11 });
  r.recv('UpdateWindow', { debugger: 1, token: 5 });
  r.recv('UpdateWindow', { debugger: 1, token: 5 });
  prompt(r, 1);
  assert.equal(io.calls.filter((c) => c[1] === '→').length, 1);
  assert.deepEqual(io.calls.at(-1), ['exec', '→']);
});
test('after an interrupt a continuation prompt sends no further block line', () => {
  const {
    io, ev, r, h,
  } = drive();
  r.run(['f←{', '⍵', '}'], h);
  r.interrupt();
  prompt(r, 3);
  assert.deepEqual(io.calls.at(-1), ['send', 'ExitMultilineInput', {}]);
  assert.equal(io.calls.filter((c) => c[0] === 'exec').length, 1);
  prompt(r, 1);
  assert.equal(ev.at(-1).done.interrupted, true);
  assert.equal(io.calls.filter((c) => c[0] === 'exec').length, 1);
});
test('a line\'s outputs keep their arrival order', () => {
  const { ev, r, h } = drive();
  r.run(['x'], h);
  out(r, 'a\n'); out(r, 'b\n'); r.recv('ShowHTML', { html: '<i>' }); out(r, 'c\n'); prompt(r, 1);
  assert.deepEqual(ev.slice(0, 3), [{ kind: 'text', value: 'a\nb' }, { kind: 'html', value: '<i>' }, { kind: 'text', value: 'c' }]);
  const d = drive();
  d.r.run(['x'], d.h);
  d.r.recv('ShowHTML', { html: '<i>' }); out(d.r, 'c\n'); prompt(d.r, 1);
  assert.deepEqual(d.ev.slice(0, 2), [{ kind: 'html', value: '<i>' }, { kind: 'text', value: 'c' }]);
});
test('run throws while running', () => {
  const { r, h } = drive();
  r.run(['1'], h);
  assert.equal(r.busy(), true);
  assert.throws(() => r.run(['2'], h));
});
test('blank continuation prompt and echoes are not output', () => {
  const { ev, r, h } = drive();
  r.run(['{', '}'], h); out(r, '      {\n', 14); out(r, '      ', 1); prompt(r, 3);
  out(r, '      }\n', 11); out(r, ' {} \n', 2); prompt(r, 1);
  assert.deepEqual(ev, [{ kind: 'text', value: ' {} ' }, { done: { error: false, interrupted: false } }]);
});

test('replays traffic recorded from Dyalog', () => {
  const { cases } = JSON.parse(fixture('ride-traffic.json'));
  assert.ok(cases.length > 0);
  cases.forEach((c) => {
    const {
      io, ev, r, h,
    } = drive();
    let used = 0;
    r.run(c.lines, h);
    c.script.forEach(([kind, a, b]) => {
      if (kind === 'recv' || kind === 'interrupt') {
        assert.equal(io.calls.length, used, `${c.name}: a send was made before ${a || kind}`);
        if (kind === 'recv') r.recv(a, b); else r.interrupt();
      }
      if (kind === 'expect') {
        const call = io.calls[used];
        used += 1;
        assert.ok(call, `${c.name}: expected ${a} ${b}, got no call`);
        assert.equal(call[0], a, `${c.name}: call kind`);
        assert.equal(call[1], b, `${c.name}: call`);
      }
    });
    assert.equal(io.calls.length, used, `${c.name}: unconsumed calls`);
    assert.deepEqual(ev, c.events, c.name);
  });
});

test('splitMyst separates admonition fences from Markdown', () => {
  const parts = nb.splitMyst('before\n\n```{note} A title\nbody line\n```\n\nafter');
  assert.deepEqual(parts, [
    { kind: 'md', text: 'before\n' },
    {
      kind: 'admonition', type: 'note', title: 'A title', text: 'body line',
    },
    { kind: 'md', text: '\nafter' },
  ]);
  assert.deepEqual(nb.splitMyst('```{tip}\nt\n```')[0], {
    kind: 'admonition', type: 'tip', title: '', text: 't',
  });
  assert.equal(nb.splitMyst('```{warning}\nw\n```')[0].type, 'warning');
});

test('splitMyst leaves unterminated fences and plain text as Markdown', () => {
  const open = '```{note}\nnever closed';
  assert.deepEqual(nb.splitMyst(open), [{ kind: 'md', text: open }]);
  assert.deepEqual(nb.splitMyst('plain'), [{ kind: 'md', text: 'plain' }]);
  assert.deepEqual(nb.splitMyst(''), []);
});

test('splitMyst reads colon fences, titles and options', () => {
  assert.deepEqual(
    nb.splitMyst(':::{note} Other resources\n:class: resources\n\nDyalog docs : [Error guards](https://x)\n:::'),
    [{
      kind: 'admonition', type: 'note', title: 'Other resources', text: 'Dyalog docs : [Error guards](https://x)',
    }],
  );
  assert.deepEqual(
    nb.splitMyst('a\n\n:::{warning}\nw\n:::\nb'),
    [
      { kind: 'md', text: 'a\n' },
      {
        kind: 'admonition', type: 'warning', title: '', text: 'w',
      },
      { kind: 'md', text: 'b' },
    ],
  );
  assert.deepEqual(nb.splitMyst('::::{tip}\nx\n:::\ny\n::::'), [{
    kind: 'admonition', type: 'tip', title: '', text: 'x\n:::\ny',
  }]);
  assert.deepEqual(nb.splitMyst(':::{note}\nnever closed'), [{ kind: 'md', text: ':::{note}\nnever closed' }]);
});

test('splitMyst turns image directives into image parts', () => {
  assert.deepEqual(
    nb.splitMyst(':::{image} ./IMG/atop.svg\n:alt: The Atop rule, R = f(X g Y)\n:width: 170px\n:class: fig-float-right\n:::'),
    [{
      kind: 'image', src: './IMG/atop.svg', alt: 'The Atop rule, R = f(X g Y)', width: '170px',
    }],
  );
  const noWidth = nb.splitMyst(':::{image} ./IMG/ride2.png\n:alt: Opening the edit window\n:align: center\n:::');
  assert.equal(noWidth.length, 1);
  assert.equal(noWidth[0].kind, 'image');
  assert.equal(noWidth[0].alt, 'Opening the edit window');
  assert.equal(noWidth[0].width, undefined);
  assert.equal(nb.splitMyst(':::{image} a.png\n:width: 70%\n:::')[0].width, '70%');
  assert.equal(nb.splitMyst(':::{image} a.png\n:width: 100px;background:red\n:::')[0].width, undefined);
  assert.equal(nb.splitMyst('```{image} a.png\n```')[0].alt, '');
});

test('splitMyst unwraps div and keeps unknown directives as code', () => {
  assert.deepEqual(
    nb.splitMyst(':::{div}\n:class: data-panel\n\n|a|b|\n|-|-|\n|1|2|\n:::'),
    [{ kind: 'md', text: '|a|b|\n|-|-|\n|1|2|' }],
  );
  const f = ':::{iframe} https://example.com\n:::';
  assert.deepEqual(nb.splitMyst(f), [{ kind: 'code', text: f }]);
  const g = 'x\n```{code-cell} apl\n1+1\n```\ny';
  assert.deepEqual(nb.splitMyst(g), [
    { kind: 'md', text: 'x' }, { kind: 'code', text: '```{code-cell} apl\n1+1\n```' }, { kind: 'md', text: 'y' },
  ]);
});

test('resolveImageSrc maps relative paths under the notebook directory', () => {
  const base = 'ridefile://localhost';
  assert.equal(nb.resolveImageSrc('img/a b.png', '/n/c', base), 'ridefile://localhost/n/c/img/a%20b.png');
  assert.equal(nb.resolveImageSrc('../x.png', '/n/c', base), 'ridefile://localhost/n/x.png');
  assert.equal(nb.resolveImageSrc('./y.png', '/n/c', base), 'ridefile://localhost/n/c/y.png');
  assert.equal(nb.resolveImageSrc('z.png', 'C:\\n\\c', 'http://ridefile.localhost'), 'http://ridefile.localhost/C:/n/c/z.png');
});

test('resolveImageSrc leaves absolute and unknown-location sources alone', () => {
  const base = 'ridefile://localhost';
  assert.equal(nb.resolveImageSrc('https://e/x.png', '/n/c', base), null);
  assert.equal(nb.resolveImageSrc('data:image/png;base64,AA', '/n/c', base), null);
  assert.equal(nb.resolveImageSrc('//e/x.png', '/n/c', base), null);
  assert.equal(nb.resolveImageSrc('/abs/x.png', '/n/c', base), null);
  assert.equal(nb.resolveImageSrc('a.png', null, null), null);
  assert.equal(nb.resolveImageSrc('a.png', '/n/c', null), null);
  assert.equal(nb.resolveImageSrc('a.png', null, base), null);
});

test('sanitizeOptions forbids image maps and prefixes named properties', () => {
  assert.ok(nb.sanitizeOptions.FORBID_TAGS.includes('map'));
  assert.ok(nb.sanitizeOptions.FORBID_TAGS.includes('area'));
  assert.equal(nb.sanitizeOptions.SANITIZE_NAMED_PROPS, true);
});

test('destructiveInCell sees ⎕OFF inside a ∇ block and ignores quoted text', () => {
  assert.equal(nb.destructiveInCell('∇ bye\n⎕OFF\n∇\nbye'), '⎕OFF');
  assert.equal(nb.destructiveInCell('1\r\n)clear\n2'), ')clear');
  assert.equal(nb.destructiveInCell("'⎕OFF'\n1+1"), null);
  assert.equal(nb.destructiveCommand(nb.adaptCell('∇ bye\n⎕OFF\n∇\nbye')), null);
});

test('a tracer window without an error schedules no cut-back', () => {
  ['OpenWindow', 'UpdateWindow'].forEach((m) => {
    const { io, r, h } = drive();
    r.run(['foo', '3'], h);
    r.recv(m, { debugger: 1, token: 5 });
    prompt(r, 1);
    assert.equal(io.calls.filter((c) => c[1] === '→').length, 0, m);
    assert.deepEqual(io.calls.at(-1), ['exec', '3']);
  });
});
test('a tracer window after an interrupt schedules a cut-back', () => {
  const { io, r, h } = drive();
  r.run(['foo', '3'], h);
  r.interrupt();
  r.recv('OpenWindow', { debugger: 1, token: 5 });
  prompt(r, 1);
  assert.deepEqual(io.calls.at(-1), ['exec', '→']);
});

test('sanitizeOptions forbids page-altering tags but not inline style', () => {
  const f = nb.sanitizeOptions.FORBID_TAGS;
  ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'link', 'meta', 'base']
    .forEach((t) => assert.ok(f.includes(t), t));
  assert.ok(!f.includes('span'));
  assert.equal(nb.sanitizeOptions.FORBID_ATTR, undefined);
});

test('canRun', () => {
  const s = { connected: 1, promptType: 1, pending: [] };
  assert.equal(nb.canRun(s), null);
  assert.equal(nb.canRun({ ...s, connected: 0 }), 'not connected');
  assert.equal(nb.canRun({ ...s, promptType: 0 }), 'the interpreter is busy');
  assert.equal(nb.canRun({ ...s, promptType: 2 }), 'the session is waiting for input');
  assert.equal(nb.canRun({ ...s, promptType: 4 }), 'the session is waiting for input');
  assert.equal(nb.canRun({ ...s, promptType: 3 }), 'the session has unfinished multi-line input');
  assert.equal(nb.canRun({ ...s, pending: ['x'] }), 'the session has queued input');
});

const sequence = (indices) => {
  const log = [];
  const dones = [];
  const c = nb.runCells(indices, (i, done) => { log.push(i); dones.push(done); });
  return { log, dones, c };
};
test('runCells steps in order, each after the previous is done', () => {
  const { log, dones } = sequence([2, 3, 5]);
  assert.deepEqual(log, [2]);
  dones[0]({ interrupted: false });
  assert.deepEqual(log, [2, 3]);
  dones[1]({ interrupted: false });
  dones[2]({ interrupted: false });
  assert.deepEqual(log, [2, 3, 5]);
});
test('runCells stops after an interrupted cell', () => {
  const { log, dones } = sequence([2, 3, 5]);
  dones[0]({ interrupted: false });
  dones[1]({ interrupted: true });
  assert.deepEqual(log, [2, 3]);
});
test('runCells cancel prevents further steps', () => {
  const { log, dones, c } = sequence([2, 3, 5]);
  c.cancel();
  dones[0]({ interrupted: false });
  assert.deepEqual(log, [2]);
});
test('runCells ignores a second done for the same step', () => {
  const { log, dones } = sequence([2, 3, 5]);
  dones[0]({ interrupted: false });
  dones[0]({ interrupted: false });
  assert.deepEqual(log, [2, 3]);
});

test('loadLines clears the workspace only when there is no directory', () => {
  assert.deepEqual(nb.loadLines(null), [')clear']);
});
test('loadLines sets the working directory after clearing', () => {
  assert.deepEqual(nb.loadLines('/Users/x/nb'), [')clear', "1 ⎕SE.Dyalog.Utils.CD '/Users/x/nb'"]);
});
test('loadLines doubles single quotes in the path', () => {
  assert.deepEqual(nb.loadLines("/tmp/it's"), [')clear', "1 ⎕SE.Dyalog.Utils.CD '/tmp/it''s'"]);
});
test('loadLines passes Windows paths through unchanged', () => {
  assert.deepEqual(nb.loadLines('C:\\Users\\x'), [')clear', "1 ⎕SE.Dyalog.Utils.CD 'C:\\Users\\x'"]);
});

test('prepareSession clears silently, then sets the directory silently', async () => {
  const calls = [];
  const silex = (expr, opts) => { calls.push([expr, opts || {}]); return Promise.resolve(); };
  await nb.prepareSession(silex, "/tmp/it's");
  assert.deepEqual(calls, [[')clear', { raw: true }], ["1 ⎕SE.Dyalog.Utils.CD '/tmp/it''s'", {}]]);
});

test('prepareSession without a directory only clears', async () => {
  const calls = [];
  const silex = (expr, opts) => { calls.push([expr, opts || {}]); return Promise.resolve(); };
  await nb.prepareSession(silex, null);
  assert.deepEqual(calls, [[')clear', { raw: true }]]);
});

test('prepareSession stops at the first failure', async () => {
  const calls = [];
  const silex = (expr) => { calls.push(expr); return Promise.reject(new Error('silex: DOMAIN ERROR')); };
  await assert.rejects(nb.prepareSession(silex, '/x'), /DOMAIN ERROR/);
  assert.equal(calls.length, 1);
});
