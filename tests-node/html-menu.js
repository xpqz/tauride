// The HTML menu bar (src/menu.js) is what Windows, Linux and browser-only Ride use.
// These tests load the real menu modules; only the DOM is a stand-in (tests-node/support/dom.js).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { loadFrontend, root } = require('./support/frontend');
const { createJQuery } = require('./support/dom');

// Arrays created inside the vm context have another Array prototype.
const plain = (x) => JSON.parse(JSON.stringify(x));
const modules = ['src/cmds.js', 'src/prf_core.js', 'src/menu_dsl.js', 'src/prf.js', 'src/prf_menu.js'];

function setup({
  platform = 'win', electron = true, tauri = true, local = true,
} = {}) {
  const dom = createJQuery();
  const errors = [];
  const $ = Object.assign(dom.$, { extend: Object.assign, err: (message) => errors.push(message) });
  const frontend = loadFrontend({
    platform, electron, tauri, local, files: modules, extra: { $, document: dom.document },
  });
  const { D, context } = frontend;
  D.commands = D.commands || {};
  vm.runInContext(fs.readFileSync(path.join(root, 'src/menu.js'), 'utf8'), context, { filename: 'src/menu.js' });
  const api = {
    ...frontend,
    dom,
    errors,
    D,
    defaultMenu: () => D.parseMenuDSL(D.prf.menu()),
    install(definition = api.defaultMenu()) { D.installMenu(definition); },
    top: () => dom.doc('.menu > .m-sub').toArray().map((el) => dom.doc(el).find('> .m-opener').text()),
    labels: (scope) => dom.doc(scope).find('> .m-box > a, > .m-box > .m-sub > a').toArray()
      .map((el) => dom.doc(el).children('span').first().text()),
    menu: (title) => dom.doc('.menu > .m-sub').toArray().find((el) => dom.doc(el).find('> .m-opener').text() === title),
    item: (title, label) => dom.doc(api.menu(title)).find('a').toArray()
      .find((el) => dom.doc(el).children('span').first().text() === label),
    shortcut: (cmd) => dom.doc(`.m-shc[data-cmd=${cmd}]`).first().text(),
    focusedLabel: () => dom.doc(dom.focused()).children('span').first().text(),
    openMenu: (title) => dom.click(dom.doc(api.menu(title)).find('> .m-opener')[0]),
    // Items are hidden until their menu is open, so a user opens it first.
    choose(title, label) { api.openMenu(title); dom.click(api.item(title, label)); },
    // Titles of the open top-level menus.
    opened: () => dom.doc('.menu > .m-open').toArray().map((el) => dom.doc(el).find('> .m-opener').text()),
  };
  return api;
}

// A definition parsed from the DSL, installed into a fresh menu bar.
function define(api, text) { api.install(api.D.parseMenuDSL(text)); }

test('the default menu has the platform-appropriate top-level menus', () => {
  const titles = (options, tweak) => {
    const api = setup(options);
    if (tweak) tweak(api.D);
    return plain(api.defaultMenu().map((x) => x['']));
  };
  const common = ['&Edit', '&View', '&Window', '&Action', '&Threads', '&Integration', '&Help'];
  assert.deepEqual(titles({ platform: 'win' }), ['&File', ...common]);
  assert.deepEqual(titles({ platform: 'linux' }), ['&File', ...common]);
  assert.deepEqual(titles({ platform: 'mac' }), ['Dyalog', '&File', ...common]);
  assert.deepEqual(
    titles({ platform: 'linux', electron: false, tauri: false }),
    ['&Edit', '&View', '&Window', '&Action', '&Threads', '&Help'],
    'browser-only Ride has no File or Integration menu',
  );
  assert.ok(
    !titles({ platform: 'win' }, (D) => { D.get_configuration_na = true; }).includes('&Threads'),
    'Threads needs an interpreter that supports it',
  );
});

test('File menu items follow the platform and whether the interpreter is local', () => {
  const file = (options) => plain(setup(options).defaultMenu().find((x) => x[''] === '&File').items.map((x) => x['']));
  assert.deepEqual(
    file({ platform: 'win' }),
    ['&Open...', '&Open Notebook...', '&New Session...', 'New &Item...', '&Link Folder...', '-', '&Quit'],
  );
  assert.deepEqual(
    file({ platform: 'win', local: false }),
    ['&Open Notebook...', '&New Session...', 'New &Item...', '-', '&Quit'],
  );
  assert.deepEqual(
    file({ platform: 'mac' }),
    ['&Open...', '&Open Notebook...', '&New Session...', 'New &Item...', '&Link Folder...'],
    'macOS Quit lives in the application menu',
  );
  assert.ok(setup({ platform: 'win' }).defaultMenu().find((x) => x[''] === '&Help').items
    .some((x) => x[''] === '&About'), 'non-macOS Help carries About');
  assert.ok(!setup({ platform: 'mac' }).defaultMenu().find((x) => x[''] === '&Help').items
    .some((x) => x[''] === '&About'));
});

test('menu conditions combine platform variables with !, && and ||', () => {
  const api = setup({ platform: 'win', electron: true, local: true });
  const shown = (condition) => api.D.parseMenuDSL(`&M\n  Item {${condition}}`)[0].items.length === 1;
  assert.equal(shown('win'), true);
  assert.equal(shown('mac'), false);
  assert.equal(shown('!mac'), true);
  assert.equal(shown('mac||win'), true);
  assert.equal(shown('mac&&win'), false);
  assert.equal(shown('!browser'), true);
  assert.equal(shown('win&&local'), true);
  assert.equal(shown('(mac||win)&&!browser'), true);
  assert.equal(shown('!(mac||win)'), false);
  assert.equal(shown('true'), true);
  api.D.mac = true; api.D.win = false;
  assert.equal(shown('mac'), true);
  assert.equal(shown('win'), false);
  const browser = setup({
    platform: 'linux', electron: false, tauri: false, local: false,
  });
  assert.equal(browser.D.parseMenuDSL('&M\n  Item {browser}')[0].items.length, 1);
  assert.equal(browser.D.parseMenuDSL('&M\n  Item {!browser}')[0].items.length, 0);
  assert.equal(browser.D.parseMenuDSL('&M\n  Item {tauri}')[0].items.length, 0);
  assert.equal(browser.D.parseMenuDSL('&M\n  Item {local}')[0].items.length, 0);
});

test('Windows and Linux build the HTML bar, with access keys, separators and submenus', () => {
  ['win', 'linux'].forEach((platform) => {
    const api = setup({ platform });
    api.install();
    assert.deepEqual(api.top(), ['File', 'Edit', 'View', 'Window', 'Action', 'Threads', 'Integration', 'Help']);
    assert.equal(api.dom.doc('.menu > .m-sub > .m-opener').toArray()
      .every((el) => api.dom.doc(el).hasClass('m-top')), true);
    assert.equal(api.dom.doc(api.menu('File')).find('.m-opener u').first().text(), 'F', 'access key underlined');
    assert.deepEqual(
      api.labels(api.menu('File')),
      ['Open...', 'Open Notebook...', 'New Session...', 'New Item...', 'Link Folder...', 'Quit'],
    );
    assert.equal(api.dom.doc(api.menu('File')).find('> .m-box > hr').length, 1);
    const action = api.menu('Action');
    const inline = api.dom.doc(action).find('.m-sub').first();
    assert.equal(inline.find('> .m-opener').text(), 'Inline Tracing');
    assert.equal(inline.find('> .m-box > a').length, 9 + 1, 'nested submenu holds its own items');
    assert.equal(api.dom.doc('.menu').length, 1);
  });
});

test('an ampersand escapes the access key marker', () => {
  const api = setup();
  define(api, 'M&&M\n  &Open\n  Fish && Chips');
  assert.deepEqual(api.top(), ['M&M']);
  assert.equal(api.dom.doc('.m-opener u').length, 0, 'the doubled ampersand marks nothing');
  assert.deepEqual(api.labels(api.menu('M&M')), ['Open', 'Fish & Chips']);
  assert.equal(api.dom.doc('.m-box u').first().text(), 'O');
});

test('installing again replaces the bar instead of duplicating it', () => {
  const api = setup();
  api.install(); api.install();
  assert.equal(api.dom.doc('.menu').length, 1);
  assert.equal(api.top().length, 8);
});

test('accelerator labels are the unrewritten non-macOS defaults', () => {
  ['win', 'linux'].forEach((platform) => {
    const api = setup({ platform });
    api.install();
    assert.equal(api.shortcut('OWS'), 'Ctrl+O');
    assert.equal(api.shortcut('QIT'), 'Ctrl+Q');
    assert.equal(api.shortcut('UND'), 'Ctrl+Z');
    assert.equal(api.shortcut('RDO'), 'Ctrl+Y');
    assert.equal(api.shortcut('SA'), 'Ctrl+A');
    assert.equal(api.shortcut('SC'), 'Ctrl+F');
    assert.equal(api.shortcut('ZMI'), 'Ctrl+=', 'the first of several shortcuts is shown');
    assert.equal(api.shortcut('ED'), 'Shift+Enter');
    assert.equal(api.shortcut('WI'), 'Ctrl+PauseBreak');
    assert.equal(api.shortcut('FX'), '', 'commands that are macOS-only have no label');
    assert.equal(api.shortcut('CNC'), '');
    assert.ok(!/Cmd|Option|\+\+|⌘|⌥/.test(api.dom.doc('.m-shc').text()));
  });
});

test('shortcut labels follow changes to the Shortcuts preference', () => {
  const api = setup({ platform: 'win' });
  api.install();
  assert.equal(api.shortcut('UND'), 'Ctrl+Z');
  api.D.prf.keys({ UND: ['Ctrl+Alt+U'], QIT: [] });
  assert.equal(api.shortcut('UND'), 'Ctrl+Alt+U');
  assert.equal(api.shortcut('QIT'), '', 'a command with its shortcut removed shows none');
  assert.equal(api.shortcut('OWS'), 'Ctrl+O', 'other commands keep their defaults');
  api.D.prf.keys({});
  assert.equal(api.shortcut('UND'), 'Ctrl+Z');
});

test('enabled state of inline tracing items follows the session and refreshes on demand', () => {
  const api = setup({ platform: 'linux' });
  let inspectable = false;
  api.D.ide = { canInspectInline: () => inspectable, focusedWin: {} };
  api.install();
  const item = () => api.dom.doc(api.item('Action', 'Left Argument'));
  assert.equal(item().attr('aria-disabled'), 'true');
  assert.equal(item().css('opacity'), '0.5');
  inspectable = true;
  assert.equal(item().attr('aria-disabled'), 'true', 'state is stable until refreshed');
  api.D.refreshInlineTracingMenu();
  assert.equal(item().attr('aria-disabled'), 'false');
  assert.equal(item().css('opacity') || '', '');
  inspectable = false;
  api.D.refreshMenuItems();
  assert.equal(item().attr('aria-disabled'), 'true');
  assert.equal(api.dom.doc(api.item('Edit', 'Undo')).attr('aria-disabled'), undefined, 'always-enabled items carry no state');
});

test('output command items are disabled until the session can run them', () => {
  const api = setup({ platform: 'win' });
  let ready = false;
  api.D.ide = { canRunOutputCommand: () => ready, focusedWin: {} };
  api.install();
  const first = api.dom.doc(api.menu('View')).find('a').toArray().find((el) => /Current Settings/.test(api.dom.doc(el).text()));
  assert.ok(first, 'output settings live in the View menu');
  assert.equal(api.dom.doc(first).attr('aria-disabled'), 'true');
  ready = true;
  api.D.refreshOutputCommandMenu();
  assert.equal(api.dom.doc(first).attr('aria-disabled'), 'false');
});

test('checkbox items mirror their preference in both directions', () => {
  const api = setup({ platform: 'linux' });
  const calls = [];
  api.D.commands.LN = () => calls.push('LN');
  api.D.ide = { focusedWin: {} };
  api.install();
  const box = () => api.dom.doc(api.item('View', 'Line Numbers'));
  api.D.prf.lineNums(0);
  assert.equal(box().hasClass('m-checked'), false);
  api.D.prf.lineNums(1);
  assert.equal(box().hasClass('m-checked'), true, 'a preference change updates the open bar');
  api.D.prf.lineNums(0);
  assert.equal(box().hasClass('m-checked'), false);
  api.choose('View', 'Line Numbers');
  assert.deepEqual(calls, ['LN'], 'clicking runs the command, which owns toggling the preference');
});

test('radio groups keep exactly one checked item', () => {
  const api = setup();
  const picked = [];
  api.install([{
    '': 'Mode',
    items: [
      {
        '': 'One', group: 'g', checked: true, action: () => picked.push('one'),
      },
      { '': 'Two', group: 'g', action: () => picked.push('two') },
      {
        '': 'Other', group: 'h', checked: true, action: () => picked.push('other'),
      },
    ],
  }]);
  const checked = () => api.dom.doc('.m-checked').toArray().map((el) => api.dom.doc(el).text());
  assert.deepEqual(checked(), ['One', 'Other']);
  api.choose('Mode', 'Two');
  assert.deepEqual(checked(), ['Two', 'Other'], 'only the group changes');
  assert.deepEqual(picked, ['two']);
});

test('clicking an item runs its command against the focused window and closes the menu', () => {
  const api = setup({ platform: 'win' });
  const ran = [];
  const me = { id: 'focused editor' };
  api.D.commands.CAW = (editor) => ran.push(['CAW', editor]);
  api.D.ide = { focusedWin: { me } };
  api.install();
  api.dom.doc('body').append('<input id=editor>');
  api.dom.$('#editor').focus();
  api.openMenu('Window');
  assert.deepEqual(api.opened(), ['Window']);
  api.dom.click(api.item('Window', 'Close All Windows'));
  assert.deepEqual(ran, [['CAW', me]]);
  assert.deepEqual(api.dom.doc('.m-open').length, 0);
  assert.equal(api.dom.focused().attribs.id, 'editor', 'focus returns to where it was');
});

test('commands without a handler fall back to the IDE, then report an unknown command', () => {
  const api = setup({ platform: 'win' });
  const ran = [];
  api.D.ide = { focusedWin: {}, CNC: () => ran.push('ide.CNC') };
  api.install();
  api.choose('File', 'New Session...');
  assert.deepEqual(ran, ['ide.CNC']);
  define(api, 'M\n  Mystery =NOSUCH');
  api.choose('M', 'Mystery');
  assert.deepEqual(api.errors, ['Unknown command: NOSUCH']);
});

test('URL items open externally and disabled inline tracing items do nothing when clicked', () => {
  const api = setup({ platform: 'linux' });
  let inspectable = false; const inspected = [];
  api.D.commands.ITL = () => inspected.push('ITL');
  api.D.ide = { canInspectInline: () => inspectable, focusedWin: {} };
  api.install();
  api.choose('Help', 'Dyalog Website');
  assert.deepEqual(plain(api.externalUrls), ['https://dyalog.com/']);
  assert.equal(api.dom.doc('.m-open').length, 0);
  api.choose('Action', 'Left Argument');
  assert.deepEqual(inspected, []);
  inspectable = true;
  api.D.refreshMenuItems();
  api.choose('Action', 'Left Argument');
  assert.deepEqual(inspected, ['ITL']);
});

test('keyboard navigation moves within, between and into menus', () => {
  const api = setup({ platform: 'win' });
  api.D.ide = { focusedWin: {}, canInspectInline: () => true };
  api.install();
  api.openMenu('File');
  assert.deepEqual(api.opened(), ['File']);
  assert.equal(api.focusedLabel(), 'Open...', 'opening a menu focuses its first item');
  api.dom.press('ArrowDown');
  assert.equal(api.focusedLabel(), 'Open Notebook...');
  api.dom.press('ArrowDown'); api.dom.press('ArrowDown');
  api.dom.press('ArrowDown'); api.dom.press('ArrowDown');
  assert.equal(api.focusedLabel(), 'Quit', 'separators are skipped');
  api.dom.press('ArrowDown');
  assert.equal(api.focusedLabel(), 'Open...', 'Down wraps from the last item to the first');
  api.dom.press('ArrowUp');
  assert.equal(api.focusedLabel(), 'Quit', 'Up wraps from the first item to the last');
  api.dom.press('ArrowRight');
  assert.deepEqual(api.opened(), ['Edit'], 'Right moves to the next top-level menu');
  assert.equal(api.focusedLabel(), 'Reformat');
  api.dom.press('ArrowLeft');
  assert.deepEqual(api.opened(), ['File']);
  api.dom.press('ArrowLeft');
  assert.deepEqual(api.opened(), ['Help'], 'Left wraps to the last menu');
  api.dom.press('ArrowRight');
  assert.deepEqual(api.opened(), ['File'], 'Right wraps to the first menu');
});

test('Right opens a submenu and Left returns to its opener', () => {
  const api = setup({ platform: 'linux' });
  api.D.ide = { focusedWin: {}, canInspectInline: () => true };
  api.install();
  api.openMenu('Action');
  api.dom.press('ArrowDown'); // Trace
  api.dom.press('ArrowDown'); // Inline Tracing opener
  assert.equal(api.focusedLabel(), 'Inline Tracing');
  api.dom.press('ArrowRight');
  assert.equal(api.focusedLabel(), 'Next Primitive', 'Right on a submenu opener enters the submenu');
  assert.ok(api.dom.doc('.m-open').length >= 2);
  api.dom.press('ArrowLeft');
  assert.equal(api.focusedLabel(), 'Inline Tracing', 'Left leaves the submenu');
});

test('Escape and F10 close the menu and give focus back', () => {
  ['Escape', 'F10'].forEach((key) => {
    const api = setup({ platform: 'win' });
    api.install();
    api.dom.doc('body').append('<input id=editor>');
    api.dom.$('#editor').focus();
    api.openMenu('Edit');
    assert.equal(api.dom.doc('.m-open').length > 0, true);
    assert.equal(api.dom.press(key), false, `${key} is consumed by the menu`);
    assert.equal(api.dom.doc('.m-open').length, 0);
    assert.equal(api.dom.focused().attribs.id, 'editor');
  });
});

test('pressing the mouse outside the menu closes it', () => {
  const api = setup({ platform: 'win' });
  api.install();
  api.dom.doc('body').append('<div id=elsewhere></div>');
  api.openMenu('File');
  assert.deepEqual(api.opened(), ['File']);
  api.dom.dispatch(api.dom.doc('#elsewhere')[0], 'mousedown');
  assert.equal(api.dom.doc('.m-open').length, 0);
});

test('keys other than the navigation keys are left to the page', () => {
  const api = setup({ platform: 'win' });
  api.install();
  api.openMenu('File');
  assert.equal(api.dom.press('a'), true);
  assert.equal(api.dom.press('Enter'), true);
  assert.deepEqual(api.opened(), ['File']);
});

test('browser-only Ride uses the HTML bar even on macOS', () => {
  const api = setup({ platform: 'mac', electron: false, tauri: false });
  api.install();
  assert.deepEqual(
    api.top(),
    ['Dyalog', 'Edit', 'View', 'Window', 'Action', 'Threads', 'Help'],
    'the {mac} application menu is not tied to the native shell',
  );
  assert.ok(api.dom.doc('.menu').length === 1);
});

test('a saved menu that lists the removed Explain Last Error command still parses without it', () => {
  const api = setup({ platform: 'win', electron: true, local: true });
  const items = api.D.parseMenuDSL('&Agent\n  Explain Last Error…      =AGE\n  Observe Session         =AGO');
  assert.deepEqual([...items[0].items.map((item) => item.cmd)], ['AGO']);
});

test('the removed =AGE command is dropped with its trailing condition but not longer codes', () => {
  const api = setup({ platform: 'win', electron: true, local: true });
  const items = api.D.parseMenuDSL('&Agent\n  Explain Last Error…  =AGE {tauri}\n  Other =AGEX\n  Observe Session =AGO');
  assert.deepEqual([...items[0].items.map((item) => item.cmd)], ['AGEX', 'AGO']);
});
