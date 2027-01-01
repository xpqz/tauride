/* eslint-disable class-methods-use-this -- the test doubles are small classes */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
// eslint-disable-next-line import/no-extraneous-dependencies -- cheerio is a dev dependency
const cheerio = require('cheerio');

const root = process.env.TAURIDE_TEST_ROOT || path.resolve(__dirname, '..');
// eslint-disable-next-line import/no-dynamic-require -- the root comes from the environment
const ideCore = require(path.resolve(root, 'src', 'ide_core.js'));
const source = fs.readFileSync(path.join(root, 'src/ide.js'), 'utf8');
const page = cheerio.load(fs.readFileSync(path.join(root, 'index.html'), 'utf8'));
const icons = page('#sb_busy_icon').children().toArray().map((e) => page(e));

// The names of the icons that the status bar shows.
const shownIcons = ({ sb_busy_icon: box }) => (box.hidden ? [] : box.children)
  .filter((e) => !e.hidden).map((e) => e.dataset.name);

function load() {
  const I = {
    cn: {},
    ide: { hidden: true, classList: { add() {} } },
    sb: { hidden: false },
    sb_busy: { hidden: true, classList: { toggle() {} } },
    sb_input_state: { textContent: '' },
    sb_busy_icon: {
      hidden: page('#sb_busy_icon').is('[hidden]'),
      children: icons.map((e) => ({ hidden: e.is('[hidden]'), dataset: { name: e.attr('data-name') } })),
    },
  };
  for (const name of ['ml', 'io', 'trap', 'dq', 'cc', 'gc']) I[`sb_${name}`] = {};
  const pref = Object.assign(() => 0, { toggle() {} });
  const D = { prf: new Proxy({}, { get: () => pref }), InitHelp() {}, send() {} };
  const context = vm.createContext({
    D,
    I,
    clearTimeout() {},
    setTimeout() {},
    toggleStats() {},
    updMenu() {},
    eachWin: (f) => f(D.ide.wins[0]),
  });
  vm.runInContext(source, context);
  const ide = Object.assign(Object.create(D.IDE.prototype), {
    lbarRecreate() {},
    setVersion() {},
    updTitle() {},
    updPW() {},
    getStats() {},
    quiescent: () => true,
  });
  // Use the constructor's actual state initialization without mounting GoldenLayout.
  const start = source.indexOf('  const ide = this;');
  const end = source.indexOf('  if (!ide.floating)', start);
  vm.runInContext(`(function(opts = {}) {${source.slice(start, end)}})`, context).call(ide);
  const se = {
    promptType: 0, prompt(t) { this.promptType = t; }, focus() {}, die() {},
  };
  ide.wins = { 0: se };
  context.ide = ide;
  const session = ideCore.sessionHandlers({
    ide, D, eachWin: context.eachWin, setTimeout() {}, clearTimeout() {},
  });
  const handlers = {
    Identify: session.Identify,
    SetPromptType: session.SetPromptType,
    HadError: session.HadError,
    UnknownCommand: ideCore.statusHandlers({
      ide, D, I, toggleStats() {}, updMenu() {}, toastr: { warning() {} },
    }).UnknownCommand,
  };
  return {
    ide, se, I, handlers,
  };
}

const identity = { arch: 'U/64', apiVersion: 1, version: '20.0' };

test('input availability distinguishes identification, all prompt modes, and unknown states', () => {
  const {
    ide, se, I, handlers,
  } = load();
  assert.equal(typeof ide.updateInputState, 'function', 'IDE must render input availability');
  ide.updateInputState();
  assert.equal(I.sb_input_state.textContent, 'Interpreter unavailable');
  assert.deepEqual(shownIcons(I), ['circle-exclamation']);
  handlers.Identify(identity);
  assert.equal(I.sb_input_state.textContent, 'Interpreter unavailable');
  assert.deepEqual(shownIcons(I), ['circle-exclamation']);
  for (const [type, text, icon] of [
    [0, 'Busy', 'clock'],
    [1, 'Ready', 'circle-check'],
    [2, 'Enter expression', 'circle-quad'],
    [3, 'Multiline input', 'circle-ellipsis-vertical'],
    [4, 'Enter text', 'circle-quote-quad'],
    [5, 'Awaiting input', 'circle-question'],
    [99, 'Input status unknown', 'circle'],
  ]) {
    handlers.SetPromptType({ type });
    assert.equal(I.sb_input_state.textContent, text);
    assert.equal(I.sb_busy.hidden, false);
    assert.deepEqual(shownIcons(I), [icon]);
    assert.equal(se.promptType, type);
  }
});

test('recoverable errors and unsupported status subscription preserve input state; disconnect overrides late messages', () => {
  const { ide, I, handlers } = load();
  handlers.Identify(identity);
  handlers.SetPromptType({ type: 4 });
  assert.equal(I.sb_input_state.textContent, 'Enter text');
  I.sb.hidden = true;
  handlers.SetPromptType({ type: 2 });
  handlers.HadError();
  handlers.UnknownCommand({ name: 'Subscribe' });
  assert.equal(I.sb_input_state.textContent, 'Enter expression');
  assert.equal(I.sb_busy.hidden, false);
  I.sb.hidden = false;
  assert.equal(I.sb_input_state.textContent, 'Enter expression');
  ide.die();
  assert.equal(I.sb_input_state.textContent, 'Disconnected');
  for (const type of [0, 1, 4]) handlers.SetPromptType({ type });
  handlers.Identify(identity);
  assert.equal(I.sb_input_state.textContent, 'Disconnected');
  assert.deepEqual(shownIcons(I), ['circle-xmark']);
});

// Font Awesome replaces a name that it does not have with a placeholder.
test('every input state icon has a drawing of its own or a glyph in the bundled Font Awesome', () => {
  const bundle = fs.readFileSync(path.join(root, 'lib/fontawesome-all.min.js'), 'utf8');
  assert.deepEqual(icons.map((e) => e.attr('data-name')).sort(), [
    'circle', 'circle-check', 'circle-ellipsis-vertical', 'circle-exclamation', 'circle-quad',
    'circle-question', 'circle-quote-quad', 'circle-xmark', 'clock',
  ]);
  for (const icon of icons) {
    const [, glyph] = /\bfa-([a-z-]+)/.exec(icon.find('.fas').attr('class')) || [];
    const drawn = glyph ? new RegExp(`[{,]"?${glyph}"?:\\[`).test(bundle) : icon.find('svg path').length > 0;
    assert.ok(drawn, icon.attr('data-name'));
  }
});

test('floating editors do not present an unsynchronized session input state', () => {
  const { ide, I } = load();
  I.sb_busy.hidden = false;
  I.sb_input_state.textContent = 'Ready';
  ide.floating = true;
  assert.equal(typeof ide.updateInputState, 'function');
  ide.updateInputState();
  assert.equal(I.sb_busy.hidden, true);
});

test('browser socket closure calls die on its captured IDE', async () => {
  const init = fs.readFileSync(path.join(root, 'src/init.js'), 'utf8');
  const start = init.indexOf('      let ws;');
  const end = init.indexOf('\n    }\n    // Tauri', start);
  const sockets = [];
  const D = {
    IDE: function IDE() {
      this.deaths = 0;
      this.die = () => { this.deaths += 1; };
      D.ide = this;
    },
    loadHtmlFrame: () => Promise.resolve(),
    messageLog: { add() {} },
    aplcart: { load: () => Promise.resolve() },
  };
  class WebSocket {
    constructor() { sockets.push(this); this.readyState = 0; }

    send() {}
  }
  const context = vm.createContext({
    D,
    WebSocket,
    I: { splash: {} },
    loc: { protocol: 'http:', host: 'localhost' },
    document: { fonts: [], styleSheets: [] },
    setTimeout() {},
  });
  const connect = vm.runInContext(`(() => {${init.slice(start, end)}})`, context);
  connect();
  const first = D.ide;
  connect();
  const second = D.ide;
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(typeof sockets[0].onclose, 'function', 'browser disconnect must retire its session');
  sockets[0].onclose();
  assert.equal(first.deaths, 1);
  assert.equal(second.deaths, 0);
  sockets[1].onclose();
  assert.equal(second.deaths, 1);
});
