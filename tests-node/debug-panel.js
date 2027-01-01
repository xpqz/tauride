// npm run test:unit
// The Threads and SI Stack panes (src/dbg.js) over the real list control (src/listview.js):
// the thread table sorted by thread id, HTML-escaped cells, selecting a stack entry or a
// thread sending the matching message, and the toolbar buttons. The page's DOM is replaced
// by small elements that record innerHTML and handlers; nothing here needs a display.
// Also the preferences, menu items and commands that show the panes. test/debug-panes.js
// covers their places in the layout.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontend } = require('./support/frontend');

const escapeHtml = (x) => `${x}`.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function setup() {
  const sent = [];
  const classes = [];
  const stats = [];
  const toolbar = {};
  const stackToolbar = {};
  const element = () => ({
    hidden: true,
    innerHTML: '',
    className: '',
    querySelectorAll: () => [],
    classList: { remove() {}, toggle() {} },
  });
  const I = {
    threads_pane: element(),
    sistack_pane: element(),
    tokens_pane: element(),
    sistack: element(),
    threads: element(),
    tokens: element(),
  };
  const $ = Object.assign((arg) => {
    if (arg === I.tokens_pane) {
      return { find: () => ({ mousedown() {}, on() {}, click() {} }) };
    }
    if (arg === I.threads_pane || arg === I.sistack_pane) {
      const handlers = arg === I.threads_pane ? toolbar : stackToolbar;
      return {
        find: () => ({
          mousedown: (f) => { handlers.mousedown = f; },
          on: (events, f) => { handlers[events] = f; },
          click: (f) => { handlers.click = f; },
        }),
      };
    }
    if (typeof arg === 'string') return { text: (t) => ({ html: () => escapeHtml(t) }) };
    return {
      removeClass: (c) => { classes.push(['remove', c]); },
      addClass: (c) => { classes.push(['add', c]); },
    };
  }, { extend: Object.assign });
  const messages = [];
  const say = (x) => messages.push(x);
  const toastr = { info: say, warning: say, error: say };
  const ResizeObserver = function Observer() { this.observe = () => {}; };
  const { D } = loadFrontend({
    files: ['src/listview.js', 'src/dbg.js'],
    extra: {
      I, $, toastr, ResizeObserver,
    },
  });
  D.send = (name, args) => sent.push([name, JSON.parse(JSON.stringify(args))]);
  D.ide = { refreshStats: () => stats.push(1) };
  const threads = new D.Threads();
  const sistack = new D.SIStack();
  const row = (list, index) => ({
    className: 'stackitem ctl_listview_item',
    dataset: { itemid: String(index) },
    parentNode: list,
  });
  return {
    D, threads, sistack, I, sent, classes, stats, toolbar, stackToolbar, row, messages,
  };
}

const thread = (tid, description = 'd', state = 's', flags = '') => ({
  tid, description, state, flags,
});

test('both lists are shown, empty, with their no-item messages', () => {
  const { I } = setup();
  assert.equal(I.threads_pane.hidden, 0);
  assert.equal(I.sistack_pane.hidden, 0);
  assert.equal(I.sistack.hidden, 0);
  assert.match(I.sistack.innerHTML, /<tr><td>&lt;no stack&gt;<\/td><\/tr>/);
  assert.match(I.threads.innerHTML, /<tr><td>&lt;no threads&gt;<\/td><\/tr>/);
  assert.equal(I.threads.className, 'ctl_listview');
});

test('threads are listed in thread id order with every column escaped', () => {
  const { threads, I } = setup();
  threads.list.render([
    thread(3, 'c', 'Paused', 'x'), thread(-1, '<main>', 'Run', ''), thread(2, 'b&b', 'Wait', ''),
  ]);
  const ids = [...I.threads.innerHTML.matchAll(/class=thread_tid>(-?\d+)</g)].map((m) => +m[1]);
  assert.deepEqual(ids, [-1, 2, 3]);
  assert.match(I.threads.innerHTML, /class=thread_desc>&lt;main&gt;<\/td>/);
  assert.match(I.threads.innerHTML, /class=thread_desc>b&amp;b<\/td>/);
  assert.match(I.threads.innerHTML, /class=thread_state>Paused<\/td><td class=thread_tid>3<\/td><td class=thread_flags>x</);
  assert.equal((I.threads.innerHTML.match(/threaditem ctl_listview_item/g) || []).length, 3);
});

test('rendering an empty array goes back to the no-threads message', () => {
  const { threads, I } = setup();
  threads.list.render([thread(1)]);
  threads.list.render([]);
  assert.match(I.threads.innerHTML, /&lt;no threads&gt;/);
});

test('clicking a thread row switches to that thread by its id, after sorting', () => {
  const {
    threads, I, sent, row, classes,
  } = setup();
  threads.list.render([thread(9, 'nine'), thread(4, 'four'), thread(6, 'six')]);
  I.threads.onclick({ target: row(I.threads, 0) });
  I.threads.onclick({ target: row(I.threads, 2) });
  assert.deepEqual(sent, [['SetThread', { tid: 4 }], ['SetThread', { tid: 9 }]]);
  assert.deepEqual(threads.list.selected, thread(9, 'nine'));
  assert.deepEqual(classes.filter((c) => c[0] === 'add'), [['add', 'selected'], ['add', 'selected']]);
});

test('a click inside a cell selects its row', () => {
  const { threads, I, sent } = setup();
  threads.list.render([thread(7)]);
  const rowEl = {
    className: 'threaditem ctl_listview_item', dataset: { itemid: '0' }, parentNode: I.threads,
  };
  const cell = { className: 'thread_desc', parentNode: rowEl };
  I.threads.onclick({ target: cell });
  assert.deepEqual(sent, [['SetThread', { tid: 7 }]]);
});

test('a click on the list outside any row sends nothing', () => {
  const { threads, I, sent } = setup();
  threads.list.render([thread(7)]);
  I.threads.onclick({ target: { className: '', parentNode: I.threads } });
  assert.deepEqual(sent, []);
});

test('stack entries are shown in order, escaped, and selecting one sets the SI stack', () => {
  const {
    sistack, I, sent, row,
  } = setup();
  sistack.list.render([{ description: '#.f[3] <x>' }, { description: '#.g[1]' }]);
  assert.match(I.sistack.innerHTML, /class=stack_desc> #\.f\[3\] &lt;x&gt;<\/td>/);
  assert.ok(I.sistack.innerHTML.indexOf('#.f[3]') < I.sistack.innerHTML.indexOf('#.g[1]'));
  I.sistack.onclick({ target: row(I.sistack, 1) });
  I.sistack.onclick({ target: row(I.sistack, 0) });
  assert.deepEqual(sent, [
    ['SetSIStack', { stack: '#.g[1]' }], ['SetSIStack', { stack: '#.f[3] <x>' }],
  ]);
});

test('the SI stack keeps the interpreter order (it is not sorted)', () => {
  const { sistack, I } = setup();
  sistack.list.render([{ description: 'z' }, { description: 'a' }]);
  const at = (d) => I.sistack.innerHTML.indexOf(`class=stack_desc> ${d}<`);
  assert.ok(at('z') > 0 && at('z') < at('a'));
});

test('Continue sends the selected thread, RestartThreads sends nothing else, Refresh asks for stats', () => {
  const {
    threads, I, sent, row, stats,
  } = setup();
  threads.list.render([thread(2), thread(5)]);
  I.threads.onclick({ target: row(I.threads, 1) });
  sent.length = 0;
  threads.RM();
  threads.MA();
  threads.TFR();
  assert.deepEqual(sent, [['Continue', { win: 5 }], ['RestartThreads', {}]]);
  assert.equal(stats.length, 1);
});

test('before any selection Continue names thread 0', () => {
  const { threads, sent } = setup();
  threads.RM();
  assert.deepEqual(sent, [['Continue', { win: 0 }]]);
});

test('a toolbar button click runs the command named in its class and is consumed', () => {
  const { threads, toolbar, sent } = setup();
  threads.list.selected = thread(3);
  const button = (name) => ({ matches: (s) => s === '.tb_btn', className: `tb_btn tb_${name}` });
  assert.equal(toolbar.click({ currentTarget: button('RM') }), false);
  assert.equal(toolbar.click({ currentTarget: button('MA') }), false);
  assert.deepEqual(sent, [['Continue', { win: 3 }], ['RestartThreads', {}]]);
  assert.equal(toolbar.click({ currentTarget: { matches: () => false, className: 'other' } }), true);
  assert.equal(toolbar.click({ currentTarget: button('ZZ') }), false, 'an unknown button does nothing');
});

const stacked = (options = {}) => {
  const api = setup();
  const { D, sistack } = api;
  const runs = [];
  const waiting = [];
  sistack.list.render([{ description: '#.f[1]*' }]);
  Object.assign(D, {
    commands: { WI: () => runs.push('WI'), SI: () => { runs.push('SI'); return options.interrupts; } },
    silexCore: { supports: () => options.silent !== false },
    silex: (...x) => { runs.push(x); return Promise.resolve(); },
  });
  Object.assign(D.ide, {
    connected: 1,
    promptType: options.prompt == null ? 1 : options.prompt,
    canRunOutputCommand: () => options.prompt == null && !options.unhandled,
    // options.unhandled: messages of the interpreter wait to be handled.
    whenQuiescent: (f) => { if (options.unhandled) waiting.push(f); else f(); },
    exec: (...x) => runs.push(['exec', ...x]),
    openTracerToQuit: () => runs.push('open tracer'),
    threadId: 2,
    wins: options.wins || {},
    getMRUWin: () => options.recent || false,
  });
  const press = (name) => api.stackToolbar.click({
    currentTarget: { matches: (s) => s === '.tb_btn', className: `tb_btn tb_${name}` },
  });
  const plain = () => JSON.parse(JSON.stringify(runs));
  const handleMessages = () => {
    options.unhandled = false;
    waiting.splice(0).forEach((f) => f());
  };
  return {
    ...api, runs: plain, press, handleMessages,
  };
};

test('Clear stack runs )SIC silently, or in the Session if the interpreter cannot', () => {
  const api = stacked();
  api.press('SIC');
  assert.deepEqual(api.runs(), [[')SIC', { raw: true, atQuad: true }]]);
  const visible = stacked({ silent: false });
  visible.press('SIC');
  assert.deepEqual(visible.runs(), [['exec', ['      )SIC\n'], 0]]);
});

test('Clear stack first interrupts what runs, and ⍞ input, but not ⎕ input, which takes )SIC', () => {
  const clear = [')SIC', { raw: true, atQuad: true }];
  const runs = (prompt) => {
    const api = stacked({ prompt });
    api.press('SIC');
    return api.runs();
  };
  assert.deepEqual([0, 4, 2].map(runs), [['SI', clear], ['SI', clear], [clear]]);
});

test('Clear stack does nothing more at input that cannot be interrupted', () => {
  const api = stacked({ prompt: 4, interrupts: false });
  api.press('SIC');
  assert.deepEqual(api.runs(), ['SI']);
});
test('Clear stack first ends multi-line input with a weak interrupt, as a strong one is ignored there', () => {
  const api = stacked({ prompt: 3 });
  api.press('SIC');
  assert.deepEqual(api.runs(), ['WI', [')SIC', { raw: true, atQuad: true }]]);
});

test('Clear stack interrupts a function that runs while the pane has no stack yet', () => {
  const api = stacked({ prompt: 0 });
  api.sistack.list.render([]);
  api.press('SIC');
  assert.equal(api.runs()[0], 'SI');
});

test('Clear stack clicked again while it waits only interrupts again', () => {
  const api = stacked({ prompt: 0 });
  api.press('SIC');
  api.press('SIC');
  assert.deepEqual(api.runs(), ['SI', [')SIC', { raw: true, atQuad: true }], 'SI']);
});

test('Clear stack says so when an interpreter that cannot run lines silently is busy', () => {
  const api = stacked({ prompt: 0, silent: false });
  api.press('SIC');
  assert.deepEqual(api.runs(), []);
  assert.match(api.messages[0], /busy or waits for input/);
});

test('Clear stack and Quit top function do nothing at the prompt without a stack', () => {
  const empty = stacked();
  empty.sistack.list.render([]);
  ['SIC', 'QT'].forEach(empty.press);
  assert.deepEqual([empty.runs(), empty.sent, empty.messages], [[], [], []]);
});

test('Quit top function focuses and closes the tracer of the current thread, or else the last one used', () => {
  const focused = [];
  const tracer = (id, tid) => ({
    id, tid, tc: 1, focus: () => focused.push(id),
  });
  const wins = {
    0: {}, 4: tracer(4, 1), 5: tracer(5, 2), 6: { id: 6 },
  };
  const api = stacked({ wins, recent: wins[4] });
  api.press('QT');
  delete wins[5];
  api.press('QT');
  assert.deepEqual(api.sent, [['CloseWindow', { win: 5 }], ['CloseWindow', { win: 4 }]]);
  assert.deepEqual(focused, [5, 4]);
});

test('Quit top function opens the tracer first when there is none, if the Session is at its prompt', () => {
  const wins = { 0: {}, 6: { id: 6 } };
  const api = stacked({ wins });
  api.press('QT');
  assert.deepEqual([api.runs(), api.sent, api.messages], [['open tracer'], [], []]);
  const busy = stacked({ wins, prompt: 0 });
  busy.press('QT');
  assert.deepEqual([busy.runs(), busy.sent], [[], []]);
  assert.match(busy.messages[0], /busy or waits for input/);
});

test('Quit top function waits until the messages received are handled, and a second click changes nothing', () => {
  const wins = { 0: {} };
  const api = stacked({ wins, unhandled: true });
  api.press('QT');
  api.press('QT');
  assert.deepEqual([api.runs(), api.sent, api.messages], [[], [], []]);
  api.handleMessages();
  assert.deepEqual([api.runs(), api.sent, api.messages], [['open tracer'], [], []]);
});

test('Quit top function closes a tracer that opens before the messages received are handled', () => {
  const wins = { 0: {} };
  const api = stacked({ wins, unhandled: true });
  api.press('QT');
  wins[7] = {
    id: 7, tid: 2, tc: 1, focus() {},
  };
  api.handleMessages();
  assert.deepEqual([api.runs(), api.sent], [[], [['CloseWindow', { win: 7 }]]]);
});

test('the two interrupts of the SI Stack pane run their commands', () => {
  const api = stacked();
  api.press('WI');
  api.press('SI');
  assert.deepEqual(api.runs(), ['WI', 'SI']);
});

test('toolbar buttons show an armed state while the mouse is down', () => {
  const { toolbar } = setup();
  const prevented = [];
  const classes = new Set(['tb_btn']);
  const target = {
    matches: (s) => s === '.tb_btn',
    className: 'tb_btn',
    classList: { remove: (c) => classes.add(`removed:${c}`) },
  };
  toolbar.mousedown({ currentTarget: target, preventDefault: () => prevented.push('down') });
  assert.equal(target.className, 'tb_btn armed');
  toolbar['mouseout mouseup']({ currentTarget: target, preventDefault: () => prevented.push('up') });
  assert.ok(classes.has('removed:armed'));
  assert.deepEqual(prevented, ['down', 'up']);
});

const tokenPool = ({
  supported = true, ready = true, answer = Promise.resolve([]), identified = true,
} = {}) => {
  const api = setup();
  const { D } = api;
  const runs = [];
  D.silexCore = { supports: (x) => !!x && supported };
  D.remoteIdentification = identified ? {} : undefined;
  D.silex = (...x) => { runs.push(x); return answer; };
  D.ide.canRunOutputCommand = () => ready;
  return { ...api, runs, tokens: new D.Tokens() };
};
const settled = () => new Promise((resolve) => { setImmediate(resolve); });

// The interpreter sends each type as text and each count as a number.
const listed = async (pool) => {
  const api = tokenPool({ answer: Promise.resolve(pool) });
  api.tokens.refresh();
  await settled();
  const html = api.I.tokens.innerHTML;
  const cells = html.matchAll(/token_type[^>]*>([^<]*)<\/td><td [^>]*>(\d+)<span[^>]*>( tokens?)<\/span><span[^>]*>T</g);
  return { ...api, rows: [...cells].map(([, type, count, word]) => [type, count + word]) };
};

test('the token pool lists how many tokens there are of each type', async () => {
  assert.match(tokenPool().I.tokens.innerHTML, /&lt;no tokens&gt;/);
  const { rows, runs } = await listed([['1.1', 10], ['2', 1], ['¯2', 1]]);
  assert.deepEqual(JSON.parse(JSON.stringify(runs)), [['{⎕PP←17 ⋄ (⍕¨⍺),≢⍵}⌸,⎕TPOOL', { background: true }]]);
  assert.deepEqual(rows, [[' 1.1', '10 tokens'], [' 2', '1 token'], ['¯2', '1 token']]);
});

test('a token type and its negative are listed together, in the order in which ⎕TGET takes them', async () => {
  const { rows } = await listed(['¯3', '10', '¯2', '1', '2', '3'].map((type) => [type, 1]));
  assert.deepEqual(rows.map(([type]) => type.trim()), ['1', '2', '¯2', '3', '¯3', '10']);
});

test('token types are written as APL writes them with all digits', async () => {
  const types = [
    '¯1E30', '1E17', '1.2345678901234568E20', '¯1.7976931348623157E308', '¯10000000000000000',
    '99999999999999984', '¯1.1',
  ];
  for (const type of types) assert.equal((await listed([[type, 2]])).rows[0][0].trim(), type);
});

test('a token type has no more digits than it needs, whichever the interpreter sends', async () => {
  const { rows } = await listed([['¯1.1000000000000001', 1], ['2.2999999999999998', 1]]);
  assert.deepEqual(rows.map(([type]) => type.trim()), ['¯1.1', '2.3']);
});

test('only Refresh now says why the token pool cannot be read', async () => {
  const busy = tokenPool({ ready: false });
  busy.tokens.refresh();
  assert.deepEqual([busy.runs, busy.messages], [[], []]);
  busy.tokens.TFR();
  assert.equal(busy.runs.length, 0);
  assert.match(busy.messages[0], /not at its prompt/);
  const failing = () => tokenPool({ answer: Promise.reject(new Error('interrupted')) });
  const poll = failing(); poll.tokens.refresh();
  const asked = failing(); asked.tokens.TFR();
  await settled();
  assert.deepEqual([poll.messages, asked.messages], [[], ['interrupted']]);
});

test('the token pool pane waits until the interpreter has said which version it is', async () => {
  const {
    D, I, runs, tokens,
  } = tokenPool({ identified: false });
  tokens.refresh();
  assert.equal(runs.length, 0);
  assert.match(I.tokens.innerHTML, /&lt;no tokens&gt;/);
  D.remoteIdentification = {};
  tokens.refresh();
  await settled();
  assert.equal(runs.length, 1);
  assert.match(I.tokens.innerHTML, /&lt;no tokens&gt;/);
});

test('the token pool pane says so when the interpreter is too old', () => {
  const { I, runs, tokens } = tokenPool({ supported: false });
  tokens.refresh();
  assert.equal(runs.length, 0);
  assert.match(I.tokens.innerHTML, /needs Dyalog 18\.0/);
});

const FILES = [
  'src/cmds.js', 'src/prf_core.js', 'src/menu_dsl.js', 'src/prf.js', 'src/prf_menu.js',
  'src/kbds.js', 'src/prf_shc_core.js', 'src/prf_shc.js', 'src/km.js',
];
const frontend = (stored) => loadFrontend({
  electron: false, files: FILES, stored, extra: { document: {}, J: {} },
}).D;
const shown = (D) => [D.prf.threads(), D.prf.sistack()];
const item = (D, menu, name) => D.parseMenuDSL(menu).find((x) => x[''].replace(/&/g, '') === 'View')
  .items.find((x) => x[''] === name);

test('neither pane is shown in a new profile', () => {
  assert.deepEqual(shown(frontend({})), [0, 0]);
});

test('a profile that showed the one pane with both lists shows both panes', () => {
  const D = frontend({ dbg: '1', colourSchemeFollowSystem: '1' });
  assert.deepEqual(shown(D), [1, 1]);
  assert.equal(D.prf.dbg(), 0, 'closing the panes is not undone at the next start');
  assert.deepEqual(shown(frontend({ colourSchemeFollowSystem: '1' })), [0, 0]);
});

test('View has an item for each pane, checked while it is shown, in place of Show Debug', () => {
  const D = frontend({});
  const menu = D.prf.menu.getDefault();
  assert.equal(item(D, menu, 'Show Debug'), undefined);
  for (const [name, code, prf] of [['Show Threads', 'THR', 'threads'], ['Show SI Stack', 'SIS', 'sistack'],
    ['Show Token Pool', 'TKP', 'tokens']]) {
    assert.equal(item(D, menu, name).cmd, code);
    assert.equal(!!item(D, menu, name).checkBoxPref(), false);
    item(D, menu, name).action();
    assert.equal(D.prf[prf](), 1);
    assert.equal(!!item(D, menu, name).checkBoxPref(), true);
  }
});

test('a shortcut can be chosen for each pane', () => {
  const codes = frontend({}).cmds.map((x) => x[0]);
  assert.ok(codes.includes('THR'));
  assert.ok(codes.includes('SIS'));
  assert.ok(codes.includes('TKP'));
});

test('Show Debug in a saved menu shows both panes, or hides those that are shown', () => {
  const D = frontend({});
  const debug = () => item(D, '&View\n  Show Debug =DBG\n  Preferences =PRF', 'Show Debug');
  assert.equal(!!debug().checkBoxPref(), false);
  debug().action();
  assert.deepEqual(shown(D), [1, 1]);
  D.prf.threads(0);
  assert.equal(!!debug().checkBoxPref(), true);
  debug().action();
  assert.deepEqual(shown(D), [0, 0]);
});
