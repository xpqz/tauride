const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = process.env.TAURIDE_TEST_ROOT || path.resolve(__dirname, '..');
// eslint-disable-next-line import/no-dynamic-require -- the root comes from the environment
const ideCore = require(path.resolve(root, 'src', 'ide_core.js'));
const source = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function load(timers = {}) {
  const sent = []; const errors = []; const alerts = []; const server = {}; const client = {};
  const prefs = {
    lineNums: 1, fnLineNums: 1, indent: 4, indentMethods: 2, indentComments: true, prefixKey: '`',
  };
  const D = {
    informal: [],
    prf: new Proxy({}, { get: (_, key) => () => prefs[key] }),
    mop: { then: (fn) => fn() },
    bq: {},
    bqbqc: {},
    send: (...x) => sent.push(x),
    wins: {
      0: {
        dirty: {}, lineEditor: {}, lines: [], promptType: 1,
      },
    },
    ipc: {
      config: {},
      log() {},
      serve: (fn) => fn(),
      connectTo: (_, fn) => fn(),
      server: { on: (key, fn) => { server[key] = fn; }, start() {}, emit() {} },
      of: { ride_master: { on: (key, fn) => { client[key] = fn; }, emit() {} } },
    },
  };
  const languages = new Proxy({
    CompletionItemKind: {},
    CompletionItemInsertTextRule: {},
    registerCompletionItemProvider: () => ({ dispose() {} }),
  }, { get: (obj, key) => obj[key] || (() => {}) });
  const context = vm.createContext({
    D,
    $: { extend: Object.assign, err: (x) => errors.push(x), alert: (x) => alerts.push(x) },
    console,
    toastr: { warning() {} },
    setTimeout: timers.setTimeout || setTimeout,
    clearTimeout: timers.clearTimeout || clearTimeout,
    monaco: { languages, Range: class {}, editor: { EndOfLinePreference: { LF: 0 } } },
  });
  ['src/syntax_info.js', 'src/mon_apl.js', 'src/ed_type.js', 'src/ed.js', 'src/ipc.js'].forEach((file) => vm.runInContext(source(file), context));
  const km = source('src/km.js');
  D.commands = vm.runInContext(`({${km.slice(km.indexOf('    CAM()'), km.indexOf('    CAW()'))}})`, context);
  D.ide = { wins: {}, promptType: 1 };
  const { ReplyClearTraceStopMonitor: clearReply } = ideCore.windowHandlers({
    ide: D.ide, $: context.$,
  });
  const { UnknownCommand: unknown } = ideCore.statusHandlers({
    ide: D.ide, D, I: {}, toggleStats() {}, updMenu() {}, toastr: context.toastr,
  });
  return {
    D, sent, errors, alerts, server, client, clearReply, unknown,
  };
}

function editor(D, stops = [], saved = [], tc = 0) {
  return Object.assign(Object.create(D.Ed.prototype), {
    tc,
    stop: new Set(stops),
    trace: new Set(),
    monitor: new Set(),
    oMarks: { stop: saved, trace: [], monitor: [] },
    updStops() {},
    setStop() {},
    setLineAttributes() { D.send('SetLineAttributes', {}); },
  });
}

const unsavedStops = (D) => (D.ide.unsavedMarks ? D.ide.unsavedMarks.stops : 0);

function setupIPC(api) {
  const { D, server, client } = api;
  const main = D.ide;
  D.IPC_Server();
  D.IDE = function IDE() { this.wins = {}; D.ide = this; };
  D.IPC_Client(7);
  const floating = D.ide;
  D.ide = main;
  D.ipc.of.ride_master.emit = (key, data) => {
    const previous = D.ide;
    D.ide = main;
    server[key] && server[key](data);
    D.ide = previous;
  };
  D.ipc.server.emit = (socket, key, data) => {
    const previous = D.ide;
    D.ide = floating;
    client[key] && client[key](data);
    D.ide = previous;
  };
  D.send = (...x) => api.sent.push(x);
  return floating;
}

test('global clear counts docked unsaved stops and resets the saved baseline', async () => {
  const { D, sent, clearReply } = load();
  const ed = editor(D, [1, 2], [1]);
  D.ide.wins = { 0: {}, 1: ed, 2: editor(D, [4], [], 1) };
  await D.commands.CAM();
  assert.equal(unsavedStops(D), 1);
  assert.equal(sent.at(-1)[0], 'ClearTraceStopMonitor');
  assert.equal(sent.length, 1);
  assert.equal(ed.stop.size, 2);
  assert.equal(ed.oMarks.stop[0], 1);
  clearReply({ stops: 1, traces: 0, monitors: 0 });
  assert.equal(ed.stop.size, 0);
  assert.equal(ed.oMarks.stop.length, 0);
  D.ide.clearingStops = false;
  ed.stop.add(1);
  await D.commands.CAM();
  assert.equal(unsavedStops(D), 1);
  clearReply({ stops: 0, traces: 0, monitors: 0 });
  await D.commands.CAM();
  assert.equal(unsavedStops(D), 0);
});

test('global clear collects multiple floating editors through the real IPC handlers', async () => {
  const api = load(); const { D, sent } = api;
  const floating = setupIPC(api);
  floating.wins = { 1: editor(D, [3], []), 2: editor(D, [2, 5], [2]), 3: editor(D, [], []) };
  D.ide.wins[4] = editor(D, [7], []);
  [1, 2, 3].forEach((id) => {
    const proxy = new D.IPC_WindowProxy(7, {});
    proxy.id = id; D.ide.wins[id] = proxy;
  });
  await D.commands.CAM();
  assert.equal(unsavedStops(D), 3);
  assert.equal(sent.filter((x) => x[0] === 'ClearTraceStopMonitor').length, 1);
  assert.equal(floating.wins[2].stop.size, 2);
  api.clearReply({ stops: 1, traces: 0, monitors: 0 });
  assert.equal(floating.wins[2].stop.size, 0);
  assert.equal(floating.wins[2].oMarks.stop.length, 0);
});

test('global clear counts and removes unsaved traces and monitors, docked and floating', async () => {
  const api = load(); const { D } = api;
  const floating = setupIPC(api);
  const marked = (trace, monitor) => Object.assign(editor(D), {
    trace: new Set(trace), monitor: new Set(monitor),
  });
  const docked = marked([1, 2], [3]);
  docked.oMarks.trace = [1];
  const other = marked([4], [5, 6]);
  floating.wins = { 1: other };
  const proxy = new D.IPC_WindowProxy(7, {});
  proxy.id = 1;
  D.ide.wins = { 0: {}, 1: proxy, 2: docked };
  await D.commands.CAM();
  assert.deepEqual({ ...D.ide.unsavedMarks }, { stops: 0, traces: 2, monitors: 3 });
  api.clearReply({ stops: 0, traces: 1, monitors: 0 });
  assert.match(api.alerts.at(-1), /3 traces\s+0 stops\s+3 monitors/);
  for (const ed of [docked, other]) {
    assert.equal(ed.trace.size + ed.monitor.size, 0);
    assert.equal(ed.oMarks.trace.length, 0);
  }
});

test('a floating editor closing during collection completes the clear without stale replies', async () => {
  const api = load(); const { D, sent } = api;
  setupIPC(api);
  const proxy = new D.IPC_WindowProxy(7, {});
  proxy.id = 1; D.ide.wins[1] = proxy; D.pwins.push(proxy);
  D.ipc.server.emit = () => {};
  const pending = D.commands.CAM();
  assert.equal(sent.length, 0);
  assert.equal(D.commands.CAM(), undefined);
  proxy.close();
  delete D.ide.wins[1];
  await pending;
  assert.equal(sent.at(-1)[0], 'ClearTraceStopMonitor');
  proxy.finishClearStops(1, { stops: 99, traces: 0, monitors: 0 });
  assert.equal(unsavedStops(D), 0);
});

test('an unreachable floating editor reports an error and allows a new clear attempt', async () => {
  let timeout;
  const api = load({ setTimeout: (fn) => { timeout = fn; return 1; }, clearTimeout() {} });
  const { D, sent, errors } = api;
  setupIPC(api);
  const proxy = new D.IPC_WindowProxy(7, {});
  proxy.id = 1; D.ide.wins[1] = proxy;
  D.ipc.server.emit = () => {};
  const docked = editor(D, [3], [3]);
  D.ide.wins[2] = docked;
  const pending = D.commands.CAM();
  timeout();
  await pending;
  assert.equal(D.ide.clearingStops, false);
  assert.equal(sent.length, 0);
  assert.match(errors[0], /editor did not respond/);
  assert.equal(docked.stop.size, 1);
  assert.equal(docked.oMarks.stop[0], 3);
  const retry = D.commands.CAM();
  proxy.finishClearStops(1, { stops: 99, traces: 0, monitors: 0 });
  assert.equal(sent.length, 0);
  proxy.finishClearStops(2, { stops: 1, traces: 0, monitors: 0 });
  await retry;
  assert.equal(unsavedStops(D), 1);
});

test('unsupported interpreter clear preserves editor stops and the saved baseline', async () => {
  const { D, sent, unknown } = load();
  const ed = editor(D, [1, 2], [1]);
  D.ide.wins[1] = ed;
  await D.commands.CAM();
  assert.equal(sent.at(-1)[0], 'ClearTraceStopMonitor');
  unknown({ name: 'ClearTraceStopMonitor' });
  assert.equal(ed.stop.size, 2);
  assert.equal(ed.oMarks.stop[0], 1);
  assert.equal(D.ide.clearingStops, false);
  assert.equal(unsavedStops(D), 0);
});

test('busy interpreter prevents clear both before and during count collection', async () => {
  const { D, sent } = load();
  const ed = editor(D, [1], [1]);
  D.ide.wins[1] = ed;
  D.ide.promptType = 0;
  assert.equal(D.commands.CAM(), undefined);
  assert.equal(D.ide.clearingStops, undefined);
  D.ide.promptType = 1;
  const pending = D.commands.CAM();
  D.ide.promptType = 0;
  await pending;
  assert.equal(D.ide.clearingStops, false);
  assert.equal(sent.length, 0);
  assert.equal(ed.stop.size, 1);
  assert.equal(ed.oMarks.stop[0], 1);
});

test('disconnect during stop collection prevents a delayed clear request', async () => {
  const api = load(); const { D, sent } = api;
  setupIPC(api);
  const proxy = new D.IPC_WindowProxy(7, {});
  proxy.id = 1; D.ide.wins[1] = proxy;
  D.ipc.server.emit = () => {};
  const pending = D.commands.CAM();
  D.ide.clearingStops = false;
  D.ide.connected = 0;
  proxy.finishClearStops(1, 1);
  await pending;
  assert.equal(sent.length, 0);
});

test('save failures preserve generic fallback and carry explained state into floating editors', () => {
  const api = load(); const { D, errors } = api;
  const floating = setupIPC(api);
  const ed = editor(D);
  ed.ide = floating;
  ed.dialogCount = 0;
  ed.isClosing = 1;
  floating.wins[1] = ed;
  const proxy = new D.IPC_WindowProxy(7, {}); proxy.id = 1;
  proxy.saved(1, true);
  assert.equal(errors.length, 0);
  assert.equal(ed.isClosing, 0);
  proxy.saved(1, false);
  assert.equal(errors.length, 1);
  ed.saved(1, true);
  assert.equal(errors.length, 1);
  ed.saved(1);
  assert.equal(errors.length, 2);
  ed.me = { getValue: () => 'f', getModel: () => ({ getEOL: () => '\n' }) }; ed.id = 1;
  ed.updateTitle = () => {}; ed.EP(ed.me);
  proxy.saved(0, false);
  assert.equal(ed.oText, 'f');
  assert.equal(api.sent.at(-1)[0], 'CloseWindow');
});

test('text typed and marks set while a save is under way are not taken as saved', () => {
  const { D, sent } = load();
  const ed = editor(D, [1]);
  let text = 'f\na←1';
  ed.me = { getValue: () => text, getModel: () => ({ getEOL: () => '\n' }) };
  ed.updateTitle = () => {}; ed.FX(ed.me);
  assert.deepEqual([...sent.at(-1)[1].text], ['f', 'a←1']);
  text = 'f\na←12'; ed.stop.add(2);
  ed.saved(0);
  assert.equal(ed.oText, 'f\na←1');
  assert.deepEqual([...ed.oMarks.stop], [1]);
  assert.equal(ed.isSaved(), false);
});

function asking(saved, now = saved) {
  const { D } = load();
  const asked = [];
  D.ideCore = ideCore;
  return Object.assign(editor(D), {
    id: 1,
    name: 'f',
    hasStops: true,
    oText: saved.join('\n'),
    ide: { silexFor: (id, method, expr) => asked.push(expr) },
    asked,
    me: { getModel: () => ({ getEOL: () => '\n', getLinesContent: () => now }) },
    setRO() {},
    setPendent() {},
    focused: false,
    hasFocus() { return this.focused; },
  });
}

test('an editor asks for its marks only if something has run since it last did', () => {
  const ed = asking(['f', 'a←1']);
  ed.askMarks();
  assert.equal(ed.asked.length, 0);
  ed.prompt(0); ed.prompt(1);
  ed.askMarks(); ed.askMarks();
  assert.equal(ed.asked.length, 1);
});

test('an editor with the focus asks for its marks when the interpreter is ready, a tracer does not', () => {
  const ed = Object.assign(asking(['f', 'a←1']), { focused: true });
  ed.prompt(0);
  assert.equal(ed.asked.length, 0);
  ed.prompt(1);
  assert.equal(ed.asked.length, 1);
  ed.tc = 1; ed.prompt(1);
  assert.equal(ed.asked.length, 1);
});

test('a reply about marks is ignored if the user has changed marks since the question', () => {
  const ed = asking(['f', 'a←1']);
  ed.prompt(1); ed.askMarks();
  ed.stop.add(1); ed.oMarks = ed.getMarks(); // as a tracer does
  ed.gotMarks([[[], [], []]]);
  assert.deepEqual([...ed.stop], [1]);
  assert.equal(ed.asked.length, 2, 'it asks again');
});

test('the last reply about marks counts when an editor has asked twice', () => {
  const ed = asking(['f', 'a←1', 'b←2']);
  ed.prompt(1); ed.askMarks();
  ed.prompt(1); ed.askMarks();
  ed.gotMarks([[[1], [], []]]);
  ed.gotMarks([[[1, 2], [], []]]);
  assert.deepEqual([...ed.stop], [1, 2]);
});

test('the marks of a script are at the lines where its functions are', () => {
  const reply = [[[1, 3], [], [0], [8]], [[2], [1], [], [4]], [[1], [], [], []]];
  assert.deepEqual(ideCore.marksFrom(reply, true), [[6, 9, 11], [5], [8]]);
  assert.deepEqual(ideCore.marksFrom([], true), [[], [], []]);
});

test('marks are unknown if Ride cannot tell which function has them', () => {
  assert.deepEqual(ideCore.marksFrom([[[2, 1], [], []]], false), [[1, 2], [], []]);
  assert.equal(ideCore.marksFrom([[[1], [], []], [[], [], []]], false), null, 'two functions differ');
  assert.equal(ideCore.marksFrom([[[1], [], [], [1, 5]]], true), null, 'a script has the text twice');
  assert.equal(ideCore.marksFrom(null, false), null, 'not found');
});

test('an editor finds the lines of the saved text after changes', () => {
  const saved = ['f', 'a', 'b', 'c'];
  const lines = (now) => saved.map((_, l) => asking(saved, now).lineNow(l));
  assert.deepEqual(lines(saved), [0, 1, 2, 3]);
  assert.deepEqual(lines(['f', 'x', 'b', 'c']), [0, 1, 2, 3], 'a changed line stays the same line');
  assert.deepEqual(lines(['f', 'new', 'a', 'b', 'c']), [0, 2, 3, 4]);
  assert.deepEqual(lines(['f', 'b', 'c']), [0, null, 1, 2]);
  assert.deepEqual(lines(['f', 'a', 'b', 'c', 'new']), [0, 1, 2, 3]);
  assert.deepEqual(lines([]), [null, null, null, null]);
});

function model(lines, version = 1) {
  return {
    getVersionId: () => version,
    getLineCount: () => lines.length,
    getLineContent: (i) => lines[i - 1],
  };
}

test('script numbering uses lexical tradfn boundaries, including recursive dfns', () => {
  const { D } = load();
  const lines = [':Namespace N', 'f←{', '  ⍵=0:0', '  ∇ ⍵-1', '}', '∇ r←g', 'r←1', '∇', ':EndNamespace'];
  const ed = { isScript: true, me: { getModel: () => model(lines) } };
  const fmt = D.Ed.prototype.lineNumFmt.call(ed);
  const numbers = (text) => text.map((_, i) => fmt(i + 1).replaceAll('\u00a0', ' ').trimEnd());
  assert.deepEqual(numbers(lines), ['[0]', '[1]', '[2]', '[3]', '[4]', '[5] [0]', '[6] [1]', '[7] [2]', '[8]']);
  const nested = [':Namespace N', '∇ f', 'd←{', ' ∇ ⍵', '}', '⍝ ∇', '∇', '∇ g', '1', '∇', ':EndNamespace'];
  ed.me.getModel = () => model(nested);
  assert.deepEqual(numbers(nested), ['[0]', '[1] [0]', '[2] [1]', '[3] [2]', '[4] [3]', '[5] [4]', '[6] [5]', '[7] [0]', '[8] [1]', '[9] [2]', '[10]']);
});

test('script numbering keeps the numbers of the script and of its functions in columns', () => {
  const { D } = load();
  const body = Array(9).fill('1');
  const lines = [':Namespace N', '∇ f', ...body, '∇', '', '∇ g', '∇', ':EndNamespace'];
  const ed = { isScript: true, me: { getModel: () => model(lines) } };
  const fmt = D.Ed.prototype.lineNumFmt.call(ed);
  assert.equal(fmt(1), '[0]\u00a0\u00a0\u00a0\u00a0\u00a0', 'a line outside the functions');
  assert.equal(fmt(3), '[2]\u00a0\u00a0[1]');
  assert.equal(fmt(12), '[11]\u00a0[10]');
  assert.equal(fmt(14), '[13]\u00a0\u00a0[0]');
});

test('script numbering has one column if the script has no tradfns', () => {
  const { D } = load();
  const ed = { isScript: true, me: { getModel: () => model([':Namespace N', 'f←{⍵}', ':EndNamespace']) } };
  assert.equal(D.Ed.prototype.lineNumFmt.call(ed)(2), '[1]');
});

test('line numbers and those within functions are shown independently of each other', () => {
  const { D } = load();
  const lines = [':Namespace N', '∇ f', '1', '∇', ':EndNamespace'];
  const ed = { isScript: true, me: { getModel: () => model(lines) } };
  const shown = (lineNums, fnLineNums) => {
    D.prf = { lineNums: () => lineNums, fnLineNums: () => fnLineNums };
    const fmt = D.Ed.prototype.lineNumFmt.call(ed);
    return fmt === 'off' ? fmt : lines.map((_, i) => fmt(i + 1));
  };
  assert.deepEqual(shown(0, 1), ['', '[0]', '[1]', '[2]', '']);
  assert.deepEqual(shown(1, 0), ['[0]', '[1]', '[2]', '[3]', '[4]']);
  assert.equal(shown(0, 0), 'off');
  ed.isScript = false;
  assert.equal(shown(0, 1), 'off', 'an object that is not a script has none');
});

test('script numbering refreshes after model edits and replacement with the same version', () => {
  const { D } = load();
  let current = model([':Namespace N', '∇ f', '1', '∇', ':EndNamespace']);
  const ed = { isScript: true, me: { getModel: () => current } };
  const fmt = D.Ed.prototype.lineNumFmt.call(ed);
  assert.equal(fmt(3), '[2]\u00a0[1]');
  current = model([':Namespace N', '⍝ f', '1', '⍝', ':EndNamespace'], 2);
  assert.equal(fmt(3), '[2]');
  current = model([':Namespace N', '∇ f', '1', '∇', ':EndNamespace'], 2);
  assert.equal(fmt(3), '[2]\u00a0[1]');
  assert.equal(D.Ed.prototype.lineNumChars.call(ed), 13);
});

test('embedded newlines retain one editor source line and make the entity read only', () => {
  const { D } = load();
  for (const [text, expected, readonly] of [
    [['f', 'a\nb\nc\r\rd'], 'f\na␤b␤c␍␍d', true],
    [['f', 'a←1'], 'f\na←1', false],
  ]) {
    let rendered;
    const stop = {};
    const ed = {
      id: 1, dom: { classList: { toggle() {} } }, updSize() {}, updateTitle() {}, me: { getModel: () => ({ getEOL: () => '\n', setValue: (value) => { rendered = value; throw stop; } }) },
    };
    assert.throws(() => D.Ed.prototype.open.call(ed, { name: 'f', text, entityType: 1 }), (error) => error === stop);
    assert.equal(rendered, expected);
    assert.equal(ed.isReadOnlyEntity, readonly);
  }
});

const shown = (x, version) => {
  const { D } = load();
  const ed = Object.assign(Object.create(D.Ed.prototype), {
    ide: { connected: 1, version },
    promptType: 1,
    hasEmbeddedBreaks: x.text.some((line) => line.includes('\n')),
    me: { updateOptions: (options) => Object.assign(ed.options, options) },
    options: {},
  });
  ed.isReadOnlyEntity = !!x.readOnly || ed.hasEmbeddedBreaks;
  ed.setWhyReadOnly(x);
  ed.setRO(0);
  return ed.options.readOnlyMessage.value;
};
const matrix = { entityType: 4, readOnly: 1, text: ['1 2 3', '4 5 6'] };
const breaks = { entityType: 16, readOnly: 0, text: ['ab\ncd', 'ef'] };

test('array notation is suggested from Dyalog 20.0', () => {
  for (const version of ['20.0.12345', '21.0.55109', '22.0.1']) {
    assert.equal(shown(matrix, version), 'Display form (try array notation)');
    assert.equal(shown(breaks, version), 'Has line breaks (try array notation)');
  }
});

test('array notation is not suggested for an interpreter without it', () => {
  assert.equal(shown(matrix, '19.0.50027'), 'Uneditable');
  assert.equal(shown(breaks, '19.0.50027'), 'Has line breaks');
});

test('Edit at the start of a line of an array opens the name there without array notation', () => {
  for (const [version, pos] of [['19.0.50027', 0], ['20.0.12345', 4]]) {
    const { D } = load();
    const sent = [];
    D.ide.Edit = (x) => sent.push(x.pos);
    D.util = { ucLength: (x) => x.length };
    const ed = Object.assign(Object.create(D.Ed.prototype), { ide: { version }, oText: 'a 1', addJump() {} });
    ed.setWhyReadOnly({ entityType: 8, readOnly: 1, text: ['a 1'] });
    ed.ED({
      getPosition: () => ({ lineNumber: 1, column: 1 }),
      getModel: () => ({ getLineContent: () => 'a 1' }),
      getValue: () => 'a 1',
    });
    assert.deepEqual(sent, [pos]);
  }
});

test('an editor updates its title before its GoldenLayout container exists (#268)', () => {
  const { D } = load();
  // A floating editor gets its container 100 ms after it is created
  // (pendingEditor in src/ipc.js); open may call updateTitle before then.
  const ed = Object.assign(Object.create(D.Ed.prototype), {
    title: 'test', filename: '', isModified: false, container: undefined, ide: { caption: 'CLEAR WS' },
  });
  assert.doesNotThrow(() => ed.updateTitle());
});
