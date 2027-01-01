// npm run test:unit
// The Getting Started pane: src/gst.js over the pane's real markup in index.html, the
// command that shows it (src/km.js, src/ipc.js, the default menu) and the docking code in
// src/ide.js. The DOM is a stand-in over cheerio; test/getting-started.js covers the pane
// in the running app.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
// eslint-disable-next-line import/no-extraneous-dependencies -- cheerio is a dev dependency
const cheerio = require('cheerio');
const { loadFrontend, root } = require('./support/frontend');
const { createJQuery } = require('./support/dom');
// eslint-disable-next-line import/no-dynamic-require -- the root comes from the environment
const ideCore = require(path.join(root, 'src/ide_core.js'));

const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));
const tick = () => new Promise((resolve) => { setImmediate(resolve); });

const FALLBACK = 'matrix←2 3⍴⍳6';
const ARRAY_NOTATION = 'matrix←[1 2 3 ⋄ 4 5 6]';
const PLACEHOLDER = '      ]LINK.Create # /path/to/folder';

// The elements of index.html, one object per node, with the part of the DOM the pane uses.
function page() {
  const doc = cheerio.load(read('index.html'));
  const elements = new Map();
  const wrap = (node) => {
    if (!node) return null;
    if (!elements.has(node)) {
      const $node = doc(node);
      elements.set(node, {
        node,
        id: $node.attr('id'),
        hidden: $node.attr('hidden') !== undefined,
        checked: false,
        href: $node.attr('href'),
        get textContent() { return $node.text(); },
        set textContent(text) { $node.text(text); },
        getAttribute: (name) => $node.attr(name) ?? null,
        matches: (selector) => $node.is(selector),
        closest: (selector) => wrap($node.closest(selector)[0]),
      });
    }
    return elements.get(node);
  };
  const all = (selector) => doc(selector).toArray().map(wrap);
  const I = {};
  all('[id]').forEach((e) => { I[e.id] = e; });
  // Runs the onclick handlers from the element up, as a click bubbles. Returns whether the
  // browser's default action was prevented.
  const click = (element) => {
    assert.ok(element, 'the clicked element exists');
    let prevented = false;
    const event = { target: element, preventDefault() { prevented = true; } };
    for (let { node } = element; node; node = node.parent) {
      const current = elements.get(node);
      if (current && current.onclick && current.onclick(event) === false) prevented = true;
    }
    return prevented;
  };
  return { I, all, click };
}

// silex: the silent execute, a function of the expression, or null where there is none.
function setup({ silex = null, version, prefs = {} } = {}) {
  const dom = page();
  const { I, all } = dom;
  const inserted = []; const executed = []; const warnings = []; const queries = [];
  const frontend = loadFrontend({
    files: ['src/prf_core.js', 'src/prf.js'],
    extra: { I, toastr: { warning: (...args) => warnings.push(args) } },
  });
  const { D, context, store } = frontend;
  Object.assign(store, prefs);
  const ide = {
    ready: true,
    focused: 0,
    canRunOutputCommand: () => ide.ready,
    exec: (...args) => executed.push(args),
    wins: {
      0: {
        replaceInput: (text) => inserted.push(text),
        focus: () => { ide.focused += 1; },
        exec: (...args) => executed.push(args),
      },
    },
    setVersion() {},
    updTitle() {},
    updateInputState() {},
    updPW() {},
  };
  D.ide = ide;
  D.send = (...args) => executed.push(args);
  D.InitHelp = () => {};
  D.silex = silex && ((expr) => { queries.push(expr); return silex(expr); });
  const identify = (v) => ideCore.sessionHandlers({
    ide, D, eachWin() {}, monaco: {}, setTimeout() {}, clearTimeout() {},
  }).Identify({ version: v, arch: 'Unicode/64', apiVersion: 0 });
  if (version) identify(version);
  vm.runInContext(read('src/gst.js'), context, { filename: 'src/gst.js' });
  const open = () => { ide.gst = new D.GST(); return ide.gst; };
  const expression = (text) => all('#gst button').find((b) => b.textContent === text);
  return {
    ...frontend, ...dom, ide, open, identify, expression, inserted, executed, warnings, queries,
  };
}

test('the pane is hidden in the page until it is opened', () => {
  const s = setup();
  assert.ok(s.I.gst, 'the page has the pane');
  assert.equal(!!s.I.gst.hidden, true);
  s.open();
  assert.equal(!!s.I.gst.hidden, false);
  assert.equal(s.ide.gst.dom, s.I.gst);
});

test('the pane offers the expressions of the TryAPL introduction', () => {
  const s = setup(); s.open();
  [
    '2 + 2', '4 2 3 + 8 5 7',
    '⍳10', '+/⍳100000', '×/⍳10',
    'Avg←{(+⌿⍵)÷≢⍵}', 'Avg 1 6 3 4',
    'throws←?10000⍴6', '+/1=throws', '+/(⍳6)∘.=throws',
    "'Hello, World!'", "{⍺,≢⍵}⌸'Mississippi'",
  ].forEach((text) => assert.ok(s.expression(text), text));
});

const words = (e) => e.textContent.replace(/\s+/g, ' ').trim();

test('the pane starts with what APL is, then the Session', () => {
  const s = setup(); s.open();
  const [apl, session] = s.all('#gst > p').map(words);
  assert.match(apl, /^APL is an array-oriented programming language .* how to express it to a computer\.$/);
  assert.match(session, /^The Session, /);
});

test('the section on files adds what is defined in the Session, then edits and runs a function', () => {
  const s = setup({ version: '21.0' }); s.open();
  assert.deepEqual(s.all('#gst h2').map(words), ['Keep your work in files', 'Learn more']);
  const rows = s.all('#gst .gst_group > div').map(words);
  assert.deepEqual(rows.slice(rows.findIndex((x) => /^matrix/.test(x))), [
    `${ARRAY_NOTATION}An array of two rows`,
    'Turn←{⌽⍉⍵}A function to turn it',
    'Turn matrixTest it',
    ']LINK.Add matrix TurnSave both',
    "⎕ED'Foo'Create/edit Foo",
    'FooRun it',
  ]);
});

test('the steps in the editor stand between the expression that opens it and the one that runs the function', () => {
  const s = setup(); s.open();
  const text = words(s.I.gst);
  const order = [
    'This opens an editor on a new one:',
    "⎕ED'Foo'",
    'Add a line such as 2+2 below its name, then press Esc to save it and close the editor.',
    'FooRun it',
    'To continue your work later',
  ].map((x) => text.indexOf(x));
  assert.ok(order.every((x, i) => x > (i ? order[i - 1] : 0)), `${order}`);
});

test('the link step shows a placeholder for the path', () => {
  const s = setup(); s.open();
  const [row] = s.all('#gst .gst_group > div').map(words).filter((x) => /LINK\.Create/.test(x));
  assert.equal(row, ']LINK.Create # <path>Link a new folder; edit the path first if you like');
});

test('the section on files ends with the command that links the same folder again', () => {
  const s = setup(); s.open();
  assert.deepEqual(
    s.all('#gst > p + h2').map((h) => h.textContent),
    ['Learn more'],
    'a paragraph comes right before it',
  );
  assert.equal(
    words(s.all('#gst > p').pop()),
    'To continue your work later, start by doing ]LINK.Create # <path> again.',
  );
});

test('the pane says where the Session is from where the pane is docked', () => {
  const s = setup(); s.open();
  const where = (pane, session) => {
    const rect = ([left, top, right, bottom]) => () => ({
      left, top, right, bottom, width: right - left, height: bottom - top,
    });
    s.I.gst.getBoundingClientRect = rect(pane);
    s.ide.wins[0].dom = { getBoundingClientRect: rect(session) };
    s.ide.gst.locate();
    return /^The Session, (.*), is where you type/.exec(words(s.all('#gst > p')[1]))[1];
  };
  const fallback = 'the big blank text area';
  const hidden = [0, 0, 0, 0];
  assert.equal(where([0, 95, 360, 700], [366, 70, 1280, 700]), 'to the right');
  assert.equal(where([920, 95, 1280, 700], [0, 70, 914, 700]), 'to the left');
  assert.equal(where([0, 95, 1280, 300], [0, 330, 1280, 700]), 'below');
  assert.equal(where([0, 425, 1280, 700], [0, 70, 1280, 394]), 'above');
  assert.equal(where([0, 95, 1280, 700], hidden), fallback, 'the pane is maximised, or in front of the Session');
  assert.equal(where(hidden, [0, 95, 1280, 700]), fallback, 'the pane is behind another tab');
  assert.equal(where([0, 95, 360, 700], [366, 70, 1280, 700]), 'to the right');
});

test('each entry under Learn more is a linked title and a short description', () => {
  const s = setup(); s.open();
  const entries = s.all('#gst li').map(words);
  entries.forEach((x) => assert.match(x, /^[^:]+: [^:]{1,45}$/));
  assert.deepEqual(entries.map((x) => x.split(':')[0]), s.all('#gst li > a').map(words));
  assert.deepEqual(s.all('#gst li > a').map((a) => a.href), [
    'https://www.dyalog.com/learn/dyalog-quick-start/',
    'https://course.dyalog.com/',
    'https://mastering.dyalog.com/',
    'https://aplcart.info/',
    'https://forums.dyalog.com/',
  ]);
});

test('the way to bring the pane back is right below the checkbox', () => {
  const s = setup(); s.open();
  assert.equal(s.all('#gst label + p').map((p) => p.textContent).join(), 'Help > Getting Started brings this pane back.');
});

test('a clicked expression goes on the input line and is not executed', () => {
  const s = setup(); s.open();
  s.click(s.expression('2 + 2'));
  assert.deepEqual(s.inserted, ['      2 + 2']);
  assert.equal(s.ide.focused, 1, 'the Session has the focus, ready for Enter');
  assert.deepEqual(s.executed, []);
  assert.deepEqual(s.warnings, []);
});

test('every expression button inserts the text it shows', async () => {
  const s = setup(); s.open();
  const buttons = s.all('#gst button').filter((b) => !/LINK\.Create/.test(b.textContent));
  assert.ok(buttons.length > 12);
  buttons.forEach((b) => s.click(b));
  assert.deepEqual(s.inserted, buttons.map((b) => `      ${b.textContent}`));
});

test('a click on the text between the expressions inserts nothing', () => {
  const s = setup(); s.open();
  s.click(s.I.gst);
  s.click(s.all('#gst p')[0]);
  assert.deepEqual(s.inserted, []);
  assert.deepEqual(s.warnings, []);
});

test('an expression clicked while the Session is not at its prompt is not inserted', () => {
  const s = setup(); s.open();
  s.ide.ready = false;
  s.click(s.expression('2 + 2'));
  assert.deepEqual(s.inserted, []);
  assert.equal(s.ide.focused, 0);
  assert.equal(s.warnings.length, 1);
  assert.match(s.warnings[0][0], /not at its prompt/);
});

const linkButton = (s) => s.all('#gst button').find((b) => /LINK\.Create/.test(b.textContent));

test('the link step names a folder where the interpreter keeps the files of its user', async () => {
  const s = setup({ silex: async () => '/home/ann' }); s.open();
  s.click(linkButton(s));
  await tick();
  assert.equal(s.queries.length, 1);
  assert.match(s.queries[0], /'Win'≡.*:⊃⌽4070⌶⍬ ⋄ .*'HOME'/, 'as the interpreter itself does on Windows');
  assert.deepEqual(s.inserted, ['      ]LINK.Create # /home/ann/firstDyalogProj']);
  assert.equal(s.ide.focused, 1);
  assert.deepEqual(s.executed, []);
});

test('the link step quotes a path with a space and keeps the separator of its platform', async () => {
  const link = async (parent) => {
    const s = setup({ silex: async () => parent }); s.open();
    s.click(linkButton(s));
    await tick();
    return s.inserted[0];
  };
  const documents = 'C:\\Users\\ann\\Documents\\Dyalog APL-64 21.0 Unicode Files';
  assert.equal(await link('/home/ann lee'), '      ]LINK.Create # "/home/ann lee/firstDyalogProj"');
  assert.equal(await link(documents), `      ]LINK.Create # "${documents}\\firstDyalogProj"`);
  assert.equal(await link(`${documents}\\`), `      ]LINK.Create # "${documents}\\firstDyalogProj"`, 'no doubled separator');
  assert.equal(await link('\\\\server\\ann'), '      ]LINK.Create # \\\\server\\ann\\firstDyalogProj');
  assert.equal(await link('/'), '      ]LINK.Create # /firstDyalogProj', 'no doubled separator');
});

test('the link step offers a path to edit when the interpreter gives none', async () => {
  const link = async (silex) => {
    const s = setup({ silex }); s.open();
    s.click(linkButton(s));
    await tick();
    assert.deepEqual(s.warnings, []);
    return s.inserted;
  };
  assert.deepEqual(await link(null), [PLACEHOLDER], 'no silent execute');
  assert.deepEqual(await link(async () => { throw new Error('silex: needs 18.0'); }), [PLACEHOLDER], 'the query fails');
  assert.deepEqual(await link(async () => ''), [PLACEHOLDER], 'the variable is not set');
  assert.deepEqual(await link(async () => undefined), [PLACEHOLDER], 'no result');
});

test('the link step asks nothing away from the prompt, and inserts nothing if the prompt has gone', async () => {
  const busy = setup({ silex: async () => '/home/ann' }); busy.open();
  busy.ide.ready = false;
  busy.click(linkButton(busy));
  await tick();
  assert.deepEqual(busy.queries, []);
  assert.deepEqual(busy.inserted, []);
  assert.equal(busy.warnings.length, 1);

  let reply;
  const late = setup({ silex: () => new Promise((resolve) => { reply = resolve; }) }); late.open();
  late.click(linkButton(late));
  late.ide.ready = false;
  reply('/home/ann');
  await tick();
  assert.deepEqual(late.inserted, []);
  assert.equal(late.warnings.length, 1);
});

test('the matrix step uses array notation from version 20', () => {
  const shown = (s) => [FALLBACK, ARRAY_NOTATION].filter((text) => s.expression(text));
  const unknown = setup(); unknown.open();
  assert.deepEqual(shown(unknown), [FALLBACK], 'the version is not known yet');
  [['18.2', FALLBACK], ['19.0', FALLBACK], ['20.0', ARRAY_NOTATION], ['21.0.54424', ARRAY_NOTATION]]
    .forEach(([version, text]) => {
      const before = setup({ version }); before.open();
      assert.deepEqual(shown(before), [text], `${version}, identified before the pane opens`);
      const after = setup(); after.open(); after.identify(version);
      assert.deepEqual(shown(after), [text], `${version}, identified after the pane opens`);
      after.click(after.expression(text));
      assert.deepEqual(after.inserted, [`      ${text}`]);
    });
});

test('the matrix step follows a later interpreter of another version', () => {
  const s = setup({ version: '21.0' }); s.open();
  s.identify('19.0');
  assert.ok(s.expression(FALLBACK));
  s.identify('20.0');
  assert.ok(s.expression(ARRAY_NOTATION));
});

test('an interpreter is identified while the pane is closed', () => {
  const s = setup();
  assert.doesNotThrow(() => s.identify('21.0'));
});

test('the pane opens at startup in a new profile, at every start', () => {
  const files = ['src/prf_core.js', 'src/prf.js'];
  const first = loadFrontend({ files });
  assert.equal(first.D.prf.gettingStarted(), 1);
  const second = loadFrontend({ files, stored: first.store });
  assert.equal(second.D.prf.gettingStarted(), 1);
  second.D.prf.gettingStarted(0);
  const third = loadFrontend({ files, stored: second.store });
  assert.equal(third.D.prf.gettingStarted(), 0, 'unless it is turned off');
});

test('the pane stays closed at startup in a profile from an earlier version', () => {
  const load = (stored) => loadFrontend({ files: ['src/prf_core.js', 'src/prf.js'], stored }).D.prf.gettingStarted();
  assert.equal(load({ colourSchemeFollowSystem: '1' }), 0, 'one with no choices made');
  assert.equal(load({ sqp: '0' }), 0, 'one from before the system theme was followed');
  assert.equal(load({ sqp: '0', gettingStarted: '1' }), 1, 'unless it is turned on');
});

test('the checkbox holds the opposite of the startup preference', () => {
  const s = setup(); s.open();
  const box = s.I.gst_hide;
  assert.equal(box.checked, false);
  box.checked = true; box.onchange({ target: box });
  assert.equal(s.D.prf.gettingStarted(), 0);
  box.checked = false; box.onchange({ target: box });
  assert.equal(s.D.prf.gettingStarted(), 1);
  s.D.prf.gettingStarted(0);
  assert.equal(box.checked, true, 'the preference changed elsewhere');

  const saved = setup({ prefs: { gettingStarted: '0' } }); saved.open();
  assert.equal(saved.I.gst_hide.checked, true, 'reopened from the menu with the preference off');
});

test('links open outside the page', () => {
  const s = setup(); s.open();
  const links = s.all('#gst a');
  assert.ok(links.some((a) => a.href === 'https://www.dyalog.com/learn/dyalog-quick-start/'));
  links.forEach((a) => {
    assert.match(a.href, /^https:\/\//);
    assert.equal(s.click(a), true, 'the page itself does not follow the link');
  });
  assert.deepEqual(plain(s.externalUrls), links.map((a) => a.href));
  assert.deepEqual(s.inserted, []);
});

// The commands and the default menu, over the menu stand-in of tests-node/html-menu.js.
function commands() {
  const dom = createJQuery();
  const $ = Object.assign(dom.$, { extend: Object.assign, err: () => {} });
  const timers = [];
  // electron: false keeps km.js off os-locale; the Tauri shim (window.__RIDE__) stays.
  const frontend = loadFrontend({
    electron: false,
    files: [
      'src/cmds.js', 'src/prf_core.js', 'src/menu_dsl.js', 'src/prf.js', 'src/prf_menu.js',
      'src/kbds.js', 'src/prf_shc_core.js', 'src/prf_shc.js', 'src/km.js', 'src/menu.js',
    ],
    extra: {
      $, document: dom.document, J: {}, setTimeout: (fn) => timers.push(fn),
    },
  });
  timers.forEach((fn) => fn());
  return { ...frontend, dom };
}

test('Help > Getting Started is checked while the pane is open, toggles it and opens no web page', () => {
  const { D, dom, externalUrls } = commands();
  let open = false;
  const install = () => D.installMenu(D.parseMenuDSL(D.prf.menu.getDefault()));
  // As in src/ide.js, the menu is rebuilt when the pane opens or closes.
  D.ide = {
    focusedWin: {},
    gettingStartedOpen: () => open,
    showGettingStarted: () => { open = true; install(); },
    hideGettingStarted: () => { open = false; install(); },
  };
  const help = () => dom.doc('.menu > .m-sub').toArray()
    .find((el) => dom.doc(el).find('> .m-opener').text() === 'Help');
  const item = () => dom.doc(help()).find('a').toArray()
    .find((el) => dom.doc(el).children('span').first().text() === 'Getting Started');
  const checked = () => dom.doc(item()).hasClass('m-checked');
  const choose = () => {
    dom.click(dom.doc(help()).find('> .m-opener')[0]);
    dom.click(item());
  };
  install();
  assert.equal(checked(), false);
  choose();
  assert.deepEqual([open, checked()], [true, true]);
  choose();
  assert.deepEqual([open, checked()], [false, false]);
  assert.equal(D.prf.gettingStarted(), 1, 'the startup preference is not the check mark');
  assert.deepEqual(plain(externalUrls), []);
});

test('a shortcut can be given to the command that toggles the pane', () => {
  const { D } = commands();
  assert.deepEqual(plain(D.cmds.find(([code]) => code === 'GST')), ['GST', 'Toggle Getting Started', []]);
});

test('the command in a floating window toggles the pane in its session window', () => {
  const { D } = commands();
  const emitted = [];
  D.ide = { floating: true, ipc: { emit: (...args) => emitted.push(args) } };
  D.commands.GST();
  assert.deepEqual(emitted, [['GST']]);

  const handlers = {}; let run = 0;
  const main = {
    commands: { GST: () => { run += 1; } },
    ide: {},
    ipc: {
      config: {},
      serve: (f) => f(),
      server: {
        start() {}, emit() {}, on: (name, f) => { handlers[name] = f; }, broadcast() {},
      },
    },
  };
  vm.runInNewContext(read('src/ipc.js'), { D: main, setTimeout, clearTimeout });
  main.IPC_Server();
  handlers.GST();
  assert.equal(run, 1);
});

// The docking code of src/ide.js over a stand-in for GoldenLayout: one row holding the
// Session's stack, which has what the panels leave of the window's width.
function docking({ prefs = {}, floating = false, windowWidth = 1280 } = {}) {
  const text = read('src/ide.js');
  const part = (from, to) => {
    const start = text.indexOf(from);
    const end = text.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `src/ide.js has the code from ${from.trim()}`);
    return text.slice(start, end);
  };
  const log = []; const timers = [];
  const { D } = loadFrontend({ files: ['src/prf_core.js', 'src/prf.js'] });
  Object.keys(prefs).forEach((k) => D.prf[k](prefs[k]));
  const gl = { _maximisedItem: null };
  const stack = (name) => ({
    name,
    contentItems: [],
    toggleMaximise() {
      gl._maximisedItem = gl._maximisedItem === this ? null : this;
      log.push(['toggleMaximise', name]);
    },
    setActiveContentItem(item) { this.active = item; },
  });
  const row = {
    type: 'row',
    contentItems: [stack('session')],
    addChild(config, index) {
      const s = stack(config.componentName);
      const item = { parent: s };
      const component = { container: { parent: item } };
      component.container.close = () => {
        log.push(['close', s.name]);
        row.contentItems.splice(row.contentItems.indexOf(s), 1);
      };
      s.contentItems.push(item); s.component = component;
      row.contentItems.splice(index, 0, s);
      log.push(['add', config.componentName, config.title, index]);
    },
  };
  gl.root = {
    contentItems: [row],
    getComponentsByName: (name) => row.contentItems
      .filter((s) => s.name === name).map((s) => s.component),
    getItemsByFilter: () => [],
  };
  const ide = {
    floating,
    wins: {
      0: {
        container: {
          get width() {
            return row.contentItems.filter((s) => s.name !== 'session')
              .reduce((width, s) => width - ide[`${s.name.toUpperCase()}width`], windowWidth);
          },
        },
      },
    },
    wse: { refresh() {} },
    focusMRUWin: () => log.push(['focusMRUWin']),
    refreshStats() {},
    getMRUWin() {},
    // Stands in for the layout of the panels, which test/panel-widths.js covers.
    fitPanels() {
      ['wse', 'threads', 'sistack', 'gst'].forEach((name) => { ide[`${name.toUpperCase()}width`] = ide[`${name}w`]; });
    },
    toggleMaximise: (item) => item.toggleMaximise(),
  };
  const menu = []; // whether the pane was open at each rebuild of the menu
  D.ide = ide;
  vm.runInNewContext([
    part('  ide.restoreBeforeClose =', '  gl.registerComponent('),
    part('  const joinPanels =', '  // Restore editor focus only while'),
  ].join('\n'), {
    D,
    ide,
    gl,
    updMenu: () => menu.push(ide.gettingStartedOpen()),
    toggleStats() {},
    notePanels() {},
    DEBUG: ['threads', 'sistack', 'tokens'],
    OUTPUT: ['log', 'status'],
    endsInDebug: () => false,
    restoreFocus() {},
    document: { hidden: false, addEventListener() {} },
    $: { debounce: (ms, f) => f },
    setInterval() {},
    clearInterval() {},
    restoreMRUFocus() {},
    setTimeout: (f, ms) => timers.push([f, ms]),
  });
  return {
    D,
    ide,
    gl,
    log,
    menu,
    start: () => timers.splice(0).forEach(([f]) => f()),
    stacks: () => row.contentItems.map((s) => s.name),
    stack: (name) => row.contentItems.find((s) => s.name === name),
  };
}

test('the pane opens left of the Session at startup and leaves it the focus', () => {
  const s = docking();
  assert.deepEqual(s.stacks(), ['session']);
  s.start();
  assert.deepEqual(s.stacks(), ['gst', 'session']);
  assert.deepEqual(s.log, [['add', 'gst', 'Getting Started', 0], ['focusMRUWin']]);
  assert.equal(s.ide.GSTwidth, 360);
  assert.equal(s.ide.gstw, 360);
});

test('the pane takes no more than half of the width the Session has', () => {
  const width = (windowWidth) => {
    const s = docking({ windowWidth }); s.ide.showGettingStarted();
    assert.equal(s.ide.gstw, s.ide.GSTwidth);
    return s.ide.GSTwidth;
  };
  assert.deepEqual([1280, 720, 700, 291].map(width), [360, 360, 350, 145]);
});

test('the pane opens at startup only if its expressions fit in half of the Session', () => {
  const start = (windowWidth, prefs) => {
    const s = docking({ windowWidth, prefs }); s.start();
    return s;
  };
  assert.equal(start(540).ide.GSTwidth, 270);
  assert.deepEqual(start(539).stacks(), ['session']);
  assert.equal(start(800, { wse: 1 }).ide.GSTwidth, 300);
  const narrow = start(800, { wse: 1, sistack: 1 });
  assert.deepEqual(narrow.stacks(), ['wse', 'session', 'sistack']);
  assert.equal(narrow.D.prf.gettingStarted(), 1, 'it opens at a later start in a wider window');
  narrow.ide.showGettingStarted();
  assert.equal(narrow.ide.GSTwidth, 150, 'it opens at any width when it is asked for');
});

test('the other panels keep their widths and sides', () => {
  const s = docking({ prefs: { wse: 1, sistack: 1 } });
  s.start();
  assert.equal(s.stacks().indexOf('sistack'), 3);
  assert.ok(s.stacks().indexOf('wse') < s.stacks().indexOf('session'));
  assert.equal(s.ide.WSEwidth, 200);
  assert.equal(s.ide.SISTACKwidth, 300);
});

test('the pane does not open at startup with the preference off or in a floating window', () => {
  const off = docking({ prefs: { gettingStarted: 0 } });
  off.start();
  assert.deepEqual(off.stacks(), ['session']);
  const floating = docking({ floating: true });
  floating.start();
  assert.deepEqual(floating.stacks(), ['session']);
});

test('ticking the checkbox leaves the open pane open', () => {
  const s = docking(); s.start();
  s.D.prf.gettingStarted(0);
  assert.deepEqual(s.stacks(), ['gst', 'session']);
});

test('showing the pane opens it once, whatever the preference', () => {
  const s = docking({ prefs: { gettingStarted: 0 } });
  s.ide.showGettingStarted();
  s.ide.showGettingStarted();
  assert.deepEqual(s.stacks(), ['gst', 'session']);
  assert.equal(s.D.prf.gettingStarted(), 0);
});

test('showing the pane restores a maximised stack that would cover it', () => {
  const s = docking({ prefs: { gettingStarted: 0 } });
  s.gl._maximisedItem = s.stack('session');
  s.ide.showGettingStarted();
  assert.equal(s.gl._maximisedItem, null);
  assert.deepEqual(s.log.slice(0, 2).map((x) => x[0]), ['toggleMaximise', 'add'], 'restored before the pane is added');
});

test('the menu is rebuilt with the new state when the pane opens or closes', () => {
  const s = docking(); s.start();
  assert.deepEqual(s.menu, [true]);
  s.ide.hideGettingStarted();
  assert.deepEqual(s.menu, [true, false]);
  s.ide.showGettingStarted();
  assert.deepEqual(s.menu, [true, false, true]);
});

test('the pane counts as closed while there is no layout, so that the menu can be built', () => {
  const s = docking();
  s.gl.root = null;
  assert.equal(s.ide.gettingStartedOpen(), false);
});

test('closing the pane leaves the preference on and restores it first if it is maximised', () => {
  const s = docking(); s.start();
  s.gl._maximisedItem = s.stack('gst');
  s.log.length = 0;
  s.ide.hideGettingStarted();
  assert.deepEqual(s.stacks(), ['session']);
  assert.equal(s.gl._maximisedItem, null);
  assert.deepEqual(s.log, [['toggleMaximise', 'gst'], ['close', 'gst']]);
  assert.equal(s.D.prf.gettingStarted(), 1);
});
