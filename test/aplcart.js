const zlib = require('node:zlib');
const test = require('ava');
const { Key } = require('webdriverio');
const {
  sessionLastLines, tfw, keys, typeText, click, clickAt, drag, moveTo, readClipboard,
} = require('./_utils');
const { tauriOnly } = require('./_target');

// The APLcart palette in the running app. tests-node/aplcart.js covers its table, its search and
// what an entry gives.
tfw.init({ src: 'se', interpreter: true });

const timeout = 10000;
const mac = process.platform === 'darwin';
const SOURCE = 'https://raw.githubusercontent.com/abrudz/aplcart/master/table.tsv';
const DOCS = 'https://docs.dyalog.com/20.0/language-reference-guide/primitive-functions/tally/';

// A link as tio.run makes them.
const tio = (code, input = '') => {
  const state = Buffer.concat(['apl-dyalog', '', code, '', input].flatMap((x, i) => [
    ...(i ? [Buffer.from([255])] : []), Buffer.from(x),
  ]));
  return `https://tio.run/##${zlib.deflateRawSync(state).toString('base64')
    .replace(/\+/g, '@').replace(/=/g, '')}`;
};
const HEADER = 'SYNTAX\tDESCRIPTION\tCLASS\tTYPE\tGROUP\tCATEGORY\tKEYWORDS\tTIO\tDOCS';
const row = (expression, description, example = '', help = '') => (
  [expression, description, '', '', '', '', '', example, help].join('\t'));
const table = (...rows) => `${[HEADER, ...rows].join('\n')}\n`;
const TABLE = table(
  row('≢Y', 'tally <b>marked</b>', tio('⎕← ≢ 1 2 3'), DOCS),
  row("Xs(≠⊆⊢)Yv⊣'Yv'", 'split text at a separator', tio('Twice←{\n  ⍵ ⍵\n}\n⎕← Twice 4')),
  row(']NS.Xref', 'cross references', '', tio("⎕CY'salt' ⋄ enableSALT", ']NS.Xref -??')),
  row('⌽Y', 'reverse'),
);

// GitHub is replaced by a stand-in, which has the table given or, for null, cannot be reached.
const useTable = (c, text) => c.execute((url, body) => {
  const { fetch } = window;
  window.fetched = 0;
  window.fetch = (x, ...options) => {
    if (x !== url) return fetch.call(window, x, ...options);
    window.fetched += 1;
    return body === null ? Promise.reject(new TypeError('offline'))
      : Promise.resolve(new Response(body));
  };
}, SOURCE, text);

const wait = (c, f, timeoutMsg, ...args) => c.waitUntil(
  () => c.execute(f, ...args),
  { timeout, timeoutMsg },
);
const atPrompt = (c) => wait(c, () => D.ide.canRunOutputCommand(), 'the Session did not get to its prompt');
const isOpen = (c) => c.execute(() => I.aplcart.offsetHeight > 0);
const opened = (c) => wait(
  c,
  () => I.aplcart.offsetHeight > 0 && document.activeElement === I.aplcart_q
    && !!I.aplcart_rows.querySelector('tr:not([hidden])'),
  'the palette did not open',
);
const closed = (c) => wait(c, () => !I.aplcart.offsetHeight, 'the palette did not close');
const press = (c) => keys(c, mac ? Key.Command : Key.Control, Key.Shift, ' ');
const EXPRESSION = 'td:nth-child(2)';
const DESCRIPTION = 'td:last-child';
const expressions = (c) => c.execute((part) => [...I.aplcart_rows.rows].filter((x) => !x.hidden)
  .map((x) => x.querySelector(part).textContent), EXPRESSION);
const shows = (c, n, message) => c.waitUntil(async () => (await expressions(c)).length === n, {
  timeout, timeoutMsg: message,
});
const selected = (c) => c.execute((part) => {
  const [entry, ...others] = I.aplcart_rows.querySelectorAll('[aria-selected]');
  return entry && !others.length ? entry.querySelector(part).textContent : null;
}, EXPRESSION);
const waitSelected = (c, expression) => c.waitUntil(
  async () => (await selected(c)) === expression,
  { timeout, timeoutMsg: `${expression} is not selected` },
);
const placeOf = (c) => c.execute(() => {
  const r = I.aplcart.getBoundingClientRect();
  return [r.left, r.top, r.width, r.height].map(Math.round);
});
const query = (c) => c.execute(() => I.aplcart_q.value);
const sessionFocused = (c) => wait(
  c,
  () => D.ide.wins[0].dom.contains(document.activeElement),
  'the Session did not get the keyboard',
);

// Opens the palette with the table given, once the stand-in's table is shown.
const open = async (c, text = TABLE) => {
  await atPrompt(c);
  await useTable(c, text);
  await press(c);
  await opened(c);
  const n = text.trim().split('\n').length - 1;
  await shows(c, n, 'the palette does not show the table');
};

// The centre of a part of the entry with the given expression: one of its texts or an icon.
const partOf = async (c, expression, selector) => {
  const at = await c.execute((text, part, first) => {
    const entry = [...I.aplcart_rows.rows].find((x) => x.querySelector(first).textContent === text);
    const e = entry && entry.querySelector(part);
    if (!e) return null;
    const range = document.createRange(); // the text, which is narrower than its column
    range.selectNodeContents(e);
    const r = (e.textContent ? range : e).getBoundingClientRect();
    return {
      x: r.x + r.width / 2, y: r.y + r.height / 2, left: r.left, right: r.right,
    };
  }, expression, selector, EXPRESSION);
  if (!at) throw new Error(`the palette has no ${selector} for ${expression}`);
  return at;
};
const clickPart = async (c, expression, selector = EXPRESSION) => {
  const { x, y } = await partOf(c, expression, selector);
  await clickAt(c, x, y);
};
const inputLine = async (c) => (await c.execute(sessionLastLines, 1))[0];
const execute = (c, line) => c.execute((x) => D.ide.exec([`      ${x}`], 0), line);
const editor = async (c, name) => {
  await execute(c, `)ED ${name}`);
  await wait(c, (x) => Object.values(D.ide.wins).some((w) => w.name === x && w.hasFocus()), `${name} did not open`, name);
};
const warned = (c, text) => wait(
  c,
  (x) => [...document.querySelectorAll('.toast-warning')].some((e) => e.textContent.includes(x)),
  `no message says: ${text}`,
  text,
);

test('the shortcut opens the palette and closes it, and the Session gets the keyboard back', async (t) => {
  const c = t.context.app.client;
  await open(c);
  t.true(await isOpen(c));
  await press(c);
  await closed(c);
  await sessionFocused(c);
  t.pass();
});

test('the shortcut opens the palette from a pane that is not an editor', async (t) => {
  const c = t.context.app.client;
  await atPrompt(c);
  await useTable(c, TABLE);
  await c.execute(() => { D.prf.wse(1); });
  await wait(c, () => !!document.querySelector('#wse a'), 'the Workspace Explorer did not open');
  await click(c, await c.$('#wse a'));
  await wait(c, () => !D.ide.wins[0].hasFocus(), 'the Session still has the keyboard');
  await press(c);
  await opened(c);
  t.pass();
});

test('Escape closes the palette and not the editor below it', async (t) => {
  const c = t.context.app.client;
  await atPrompt(c);
  await editor(c, 'below');
  await open(c);
  await keys(c, Key.Escape);
  await closed(c);
  await wait(c, () => Object.values(D.ide.wins).some((w) => w.name === 'below' && w.hasFocus()), 'the editor did not get the keyboard back');
  t.pass();
});

test('a click outside the palette closes it', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await clickAt(c, 60, await c.execute(() => I.ide.getBoundingClientRect().bottom - 60));
  await closed(c);
  t.pass();
});

test('a search shows the entries that match, and is selected when the palette opens again', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await typeText(c, 'separator');
  await shows(c, 1, 'the search did not change the list');
  t.deepEqual(await expressions(c), ["Xs(≠⊆⊢)Yv⊣'Yv'"]);
  await keys(c, Key.Escape);
  await closed(c);
  await press(c);
  await opened(c);
  await typeText(c, 'reverse');
  await wait(c, () => I.aplcart_q.value === 'reverse', 'the new search did not replace the old one');
  t.deepEqual(await expressions(c), ['⌽Y']);
});

test('a regular expression that is not complete keeps the entries', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await typeText(c, '/tally|rev/');
  await shows(c, 2, 'the regular expression did not change the list');
  await c.execute(() => {
    I.aplcart_q.value = '/(tally/';
    I.aplcart_q.dispatchEvent(new Event('input'));
  });
  t.deepEqual(await expressions(c), ['≢Y', '⌽Y']);
});

test('the prefix key and the language bar type into the search bar', async (t) => {
  const c = t.context.app.client;
  await open(c);
  const prefix = await c.execute(() => D.prf.prefixKey());
  await typeText(c, prefix);
  await wait(c, (x) => I.aplcart_q.value === x, 'the prefix key was not typed', prefix);
  await typeText(c, 'r');
  await wait(c, () => I.aplcart_q.value === '⍴', 'the prefix key gave no APL character');
  const at = await c.execute(() => {
    const r = [...I.lb_inner.querySelectorAll('b')].find((b) => b.textContent === '⌽').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await clickAt(c, at.x, at.y);
  await wait(c, () => I.aplcart_q.value === '⍴⌽', 'the language bar did not type into the search bar');
  t.true(await isOpen(c));
});

test('the arrow keys and Enter choose an entry', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await keys(c, Key.ArrowDown);
  await keys(c, Key.ArrowDown);
  await keys(c, Key.ArrowDown);
  await keys(c, Key.ArrowUp);
  await keys(c, Key.Enter);
  await closed(c);
  t.is(await inputLine(c), '      ]NS.Xref');
});

test('a click inserts the expression at the caret of the Session', async (t) => {
  const c = t.context.app.client;
  await atPrompt(c);
  await sessionFocused(c);
  await typeText(c, 'r←()');
  await wait(c, () => D.ide.wins[0].me.getValue().endsWith('r←()'), 'the line was not typed');
  await keys(c, Key.ArrowLeft);
  await open(c);
  await clickPart(c, '⌽Y');
  await closed(c);
  t.is(await inputLine(c), '      r←(⌽Y)');
  await sessionFocused(c);
});

test('a click inserts the expression in the editor used last', async (t) => {
  const c = t.context.app.client;
  await atPrompt(c);
  await editor(c, 'target');
  await keys(c, Key.End);
  await open(c);
  await clickPart(c, '⌽Y');
  await closed(c);
  const text = await c.execute(() => D.ide.focusedWin.me.getValue());
  t.is(text.trim(), 'target⌽Y');
  t.is((await inputLine(c)).trim(), '');
});

test('without "With identifiers", a click inserts the rest of the expression', async (t) => {
  const c = t.context.app.client;
  await open(c);
  t.true(await c.execute(() => I.aplcart_ids.checked));
  await click(c, await c.$('#aplcart_ids'));
  await wait(c, () => !D.prf.aplcartIdentifiers(), 'the choice was not kept');
  await clickPart(c, "Xs(≠⊆⊢)Yv⊣'Yv'");
  await closed(c);
  t.is(await inputLine(c), "      (≠⊆⊢)⊣'Yv'");
});

test('with Copy, a click copies the expression', async (t) => {
  const c = t.context.app.client;
  if (c.zf) await c.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(c);
  await click(c, await c.$('#aplcart_copy'));
  await wait(c, () => D.prf.aplcartAction() === 'copy', 'the choice was not kept');
  await clickPart(c, "Xs(≠⊆⊢)Yv⊣'Yv'");
  await closed(c);
  const read = () => (c.zf ? c.execute(() => navigator.clipboard.readText()) : readClipboard());
  t.is(await read(), "Xs(≠⊆⊢)Yv⊣'Yv'");
  t.is((await inputLine(c)).trim(), '');
});

test('text that is selected with the mouse is not inserted', async (t) => {
  const c = t.context.app.client;
  await open(c);
  const { left, right, y } = await partOf(c, "Xs(≠⊆⊢)Yv⊣'Yv'", EXPRESSION);
  await drag(c, { x: left + 1, y }, { x: right - 1, y });
  await wait(c, () => window.getSelection().toString().includes('(≠⊆⊢)'), 'no text was selected');
  t.true(await isOpen(c));
  t.is((await inputLine(c)).trim(), '');
});

test('a click on a description does not insert the expression', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await clickPart(c, '⌽Y', DESCRIPTION);
  await waitSelected(c, '⌽Y');
  t.true(await isOpen(c));
  t.is((await inputLine(c)).trim(), '');
});

test('the run icon puts the example in the Session, where Enter runs it', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await clickPart(c, "Xs(≠⊆⊢)Yv⊣'Yv'", '.aplcart_run');
  await closed(c);
  await sessionFocused(c);
  t.deepEqual(await c.execute(sessionLastLines, 4), [
    '      Twice←{', '        ⍵ ⍵', '      }', '      ⎕← Twice 4',
  ]);
  t.is(await c.execute(() => Object.keys(D.ide.wins[0].dirty).length), 4, 'all lines are modified');
  await keys(c, Key.Enter);
  await wait(c, () => /\n4 4\r?\n\s*$/.test(D.ide.wins[0].me.getValue()), 'the example did not give its result');
});

test('one Undo brings back the input that an example replaced', async (t) => {
  const c = t.context.app.client;
  await atPrompt(c);
  await c.execute(() => { D.ide.wins[0].insert('1+2'); });
  t.is((await inputLine(c)).trim(), '1+2');
  const before = await c.execute(() => D.ide.wins[0].me.getValue());
  await open(c);
  await clickPart(c, "Xs(≠⊆⊢)Yv⊣'Yv'", '.aplcart_run');
  await closed(c);
  t.is(await inputLine(c), '      ⎕← Twice 4');
  await c.execute(() => { D.commands.UND(D.ide.wins[0].me); });
  t.is(await c.execute(() => D.ide.wins[0].me.getValue()), before);
  await keys(c, Key.Enter);
  await wait(c, () => /1\+2\r?\n3\r?\n\s*$/.test(D.ide.wins[0].me.getValue()), 'the old input did not run');
});

test('the help icon opens the documentation and leaves the palette open', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await c.execute(() => {
    window.openedUrls = [];
    D.openExternal = (url) => window.openedUrls.push(url);
  });
  await clickPart(c, '≢Y', '.aplcart_help');
  await wait(c, () => window.openedUrls.length > 0, 'the help icon opened nothing');
  t.deepEqual(await c.execute(() => window.openedUrls), [DOCS]);
  t.true(await isOpen(c));
});

test('the help icon of a user command puts the command for its help in the Session', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await clickPart(c, ']NS.Xref', '.aplcart_help');
  await closed(c);
  t.is(await inputLine(c), '      ]NS.Xref -??');
});

test('while the interpreter is busy, a message says that the Session cannot take an example', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await execute(c, '⎕DL 5');
  await wait(c, () => !D.ide.canRunOutputCommand(), 'the interpreter is not busy');
  await clickPart(c, '≢Y', '.aplcart_run');
  await warned(c, 'not at its prompt');
  t.true(await isOpen(c));
});

// Opens the palette with the keyboard in the Session, while a line runs.
const openBusy = async (c) => {
  await open(c);
  await press(c);
  await closed(c);
  await sessionFocused(c);
  await execute(c, '⎕DL 3');
  await wait(c, () => !D.ide.wins[0].promptType, 'the interpreter is not busy');
  await press(c);
  await opened(c);
};
// Waits for what a window says when it does not take what is typed.
const refused = (c) => wait(c, () => {
  const e = D.ide.focusedWin.dom.querySelector('.monaco-editor-overlaymessage .message');
  return !!e && !!e.textContent;
}, 'the window does not say that it cannot be edited');

test('an entry that is inserted while a line runs is on the next line', async (t) => {
  const c = t.context.app.client;
  await openBusy(c);
  await clickPart(c, '⌽Y');
  await closed(c);
  await sessionFocused(c);
  await refused(c);
  t.is(await c.execute(() => document.querySelectorAll('.toast').length), 0);
  await typeText(c, '+1');
  await c.waitUntil(async () => await inputLine(c) === '      ⌽Y+1', { timeout, timeoutMsg: 'the entry is not on the next line' });
  t.false(await isOpen(c));
});

test('the shortcut that opened the palette while a line runs does not act again', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => { D.prf.aplcartAction('copy'); });
  await openBusy(c);
  await clickPart(c, '⌽Y');
  await closed(c);
  await sessionFocused(c);
  await typeText(c, '1'); // kept too, and typed after the keys before it
  await c.waitUntil(async () => await inputLine(c) === '      1', { timeout, timeoutMsg: 'the key was not kept' });
  t.false(await isOpen(c));
});

test('a tracer says that it cannot be edited, and the palette closes', async (t) => {
  const c = t.context.app.client;
  await atPrompt(c);
  await execute(c, "{}⎕FX'traced' '∘∘∘' ⋄ traced");
  await wait(c, () => Object.values(D.ide.wins).some((w) => w.tc), 'the tracer did not open');
  // The prompt after the error gives the Session the keyboard, at any time until it is handled.
  await wait(c, () => {
    const tracer = Object.values(D.ide.wins).find((w) => w.tc);
    if (D.ide.canRunOutputCommand() && tracer.hasFocus()
      && D.ide.focusedWin === tracer) return true;
    tracer.focus();
    return false;
  }, 'the tracer did not get the keyboard');
  await open(c);
  await clickPart(c, '⌽Y');
  await closed(c);
  await refused(c);
  t.true(await c.execute(() => !!D.ide.focusedWin.tc && D.ide.focusedWin.hasFocus()));
  t.is(await c.execute(() => document.querySelectorAll('.toast').length), 0);
});

test('without a network, the palette has the table that comes with the app', async (t) => {
  const c = t.context.app.client;
  await atPrompt(c);
  await useTable(c, null);
  await press(c);
  await opened(c);
  await wait(c, () => window.fetched === 1, 'the current table was not asked for');
  await typeText(c, 'shape');
  await c.waitUntil(async () => (await expressions(c)).includes('⍴Y'), { timeout, timeoutMsg: 'the shape of an array was not found' });
  t.is(await c.execute(() => document.querySelectorAll('.toast').length), 0);
});

const LONG = table(...Array.from({ length: 1500 }, (_, i) => row(`${i}+Y`, i % 7 ? 'add' : 'add a number to each element of the array, of any shape and depth, and give the sums '.repeat(3))));

test('the scroll bar is that of the whole list at once', async (t) => {
  const c = t.context.app.client;
  await atPrompt(c);
  await useTable(c, LONG);
  await press(c);
  await opened(c);
  await shows(c, 1500, 'not all entries are shown');
  const { first, last } = await c.execute(async () => {
    const search = (x) => { I.aplcart_q.value = x; I.aplcart_q.dispatchEvent(new Event('input')); };
    search('1499');
    search('');
    const height = I.aplcart_list.scrollHeight;
    while (I.aplcart_rows.querySelector('[hidden]')) await new Promise((f) => { setTimeout(f, 20); });
    return { first: height, last: I.aplcart_list.scrollHeight };
  });
  t.true(Math.abs(first - last) < last / 10, `${first} px at first, ${last} px in the end`);
});

test('Home and End move the caret in the search field', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await c.execute(() => { I.aplcart_q.value = 'tally'; I.aplcart_q.setSelectionRange(2, 2); });
  const caret = (at) => wait(c, (x) => I.aplcart_q.selectionStart === x
    && I.aplcart_q.selectionEnd === x, `the caret is not at ${at}`, at);
  await keys(c, Key.End);
  await caret(5);
  await keys(c, Key.Home);
  await caret(0);
  t.pass();
});

test('Ctrl+Home and Ctrl+End go to the ends of the list', async (t) => {
  const c = t.context.app.client;
  await atPrompt(c);
  await useTable(c, LONG);
  await press(c);
  await opened(c);
  await c.waitUntil(async () => (await expressions(c))[0] === '0+Y', { timeout, timeoutMsg: 'the table is not shown' });
  const inView = (last) => wait(c, (end) => {
    const list = I.aplcart_list.getBoundingClientRect();
    const r = (end ? I.aplcart_rows.lastElementChild : I.aplcart_rows.firstElementChild)
      .getBoundingClientRect();
    return r.top >= list.top - 1 && r.bottom <= list.bottom + 1;
  }, 'the entry is not in view', last);
  await keys(c, Key.Control, Key.End);
  await waitSelected(c, '1499+Y');
  await inView(true);
  await keys(c, Key.Control, Key.Home);
  await waitSelected(c, '0+Y');
  await inView(false);
  t.pass();
});

test('a newer table keeps the search', async (t) => {
  const c = t.context.app.client;
  await atPrompt(c);
  await useTable(c, null);
  await press(c);
  await opened(c);
  await typeText(c, 'reverse');
  await wait(c, () => I.aplcart_q.value === 'reverse', 'the search was not typed');
  await keys(c, Key.Escape);
  await closed(c);
  await useTable(c, table(row('⌽⍵', 'reverse of tomorrow'), row('≢⍵', 'tally')));
  await press(c);
  await opened(c);
  await wait(c, () => I.aplcart_list.textContent.includes('reverse of tomorrow'), 'the newer table is not shown');
  t.is(await query(c), 'reverse');
  t.deepEqual(await expressions(c), ['⌽⍵']);
});

test('nothing is asked of GitHub before the palette opens', async (t) => {
  const c = t.context.app.client;
  await atPrompt(c);
  t.deepEqual(await c.execute(() => performance.getEntriesByType('resource')
    .map((x) => x.name).filter((x) => x.includes('githubusercontent'))), []);
});

test('markup in the table is shown as text', async (t) => {
  const c = t.context.app.client;
  await open(c);
  t.is(await c.execute(() => I.aplcart_rows.querySelector('td:last-child').textContent), 'tally <b>marked</b>');
});

test('the palette has the colours of the theme', async (t) => {
  const c = t.context.app.client;
  await open(c);
  const brightness = () => c.execute(() => {
    const sum = (name) => getComputedStyle(I.aplcart)[name].match(/\d+/g).slice(0, 3)
      .reduce((x, y) => x + Number(y), 0);
    return { back: sum('backgroundColor'), text: sum('color') };
  });
  const scheme = async (name) => {
    await c.execute((x) => {
      D.prf.followSystemTheme && D.prf.followSystemTheme(0);
      D.prf.colourScheme(x);
    }, name);
    return brightness();
  };
  const light = await scheme('Dyalog Light');
  t.true(light.back > light.text, 'dark text on a light palette');
  await c.waitUntil(async () => {
    const dark = await scheme('Dyalog Dark');
    return dark.back < dark.text;
  }, { timeout, timeoutMsg: 'the palette did not get light text on a dark ground' });
});

test('the clear button empties the search and leaves the keyboard in the search bar', async (t) => {
  const c = t.context.app.client;
  await open(c);
  const button = () => c.execute(() => I.aplcart_clear.offsetWidth > 0);
  t.false(await button(), 'there is nothing to clear');
  await typeText(c, 'reverse');
  await shows(c, 1, 'the search did not change the list');
  t.true(await button());
  t.true(await c.execute(() => {
    const [field, x] = [I.aplcart_q, I.aplcart_clear].map((e) => e.getBoundingClientRect());
    return x.right <= field.right && field.right - x.right < 2 * x.width;
  }), 'the button is at the right end of the search bar');
  await click(c, await c.$('#aplcart_clear'));
  await shows(c, 4, 'the search was not cleared');
  await typeText(c, 'tally');
  await wait(c, () => I.aplcart_q.value === 'tally', 'the search bar did not have the keyboard');
  t.pass();
});

// Places that move the palette: at the right of the legend, and left of the search field.
const GRIPS = {
  'the legend': () => {
    const r = I.aplcart_legend.getBoundingClientRect();
    return { x: r.right - 10, y: r.top + r.height / 2 };
  },
  'the area around the search field': () => {
    const r = I.aplcart_q.getBoundingClientRect();
    return { x: r.left - 4, y: r.top + r.height / 2 };
  },
};
Object.entries(GRIPS).forEach(([name, at]) => {
  test(`dragging ${name} moves the palette, which opens there again`, async (t) => {
    const c = t.context.app.client;
    await c.execute(() => { D.prf.aplcartPlace([200, 100, 400, 300]); });
    await open(c);
    const [left, top, width, height] = await placeOf(c);
    const { x, y } = await c.execute(at);
    await drag(c, { x, y }, { x: x - 60, y: y + 40 });
    const moved = [left - 60, top + 40, width, height];
    t.deepEqual(await placeOf(c), moved);
    await typeText(c, 'tally');
    await wait(c, () => I.aplcart_q.value === 'tally', 'the search bar lost the keyboard');
    await press(c);
    await closed(c);
    await press(c);
    await opened(c);
    t.deepEqual(await placeOf(c), moved);
  });
});

test('dragging in the search field selects its text', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await typeText(c, 'reverse');
  await shows(c, 1, 'the search did not change the list');
  const before = await placeOf(c);
  const { x, y } = await c.execute(() => {
    const r = I.aplcart_q.getBoundingClientRect();
    return { x: r.left + 2, y: r.top + r.height / 2 };
  });
  await drag(c, { x: x + 200, y }, { x, y });
  await wait(c, () => I.aplcart_q.selectionEnd - I.aplcart_q.selectionStart === 7, 'the text was not selected');
  t.deepEqual(await placeOf(c), before);
});

test('dragging an edge or a corner resizes the palette', async (t) => {
  const c = t.context.app.client;
  await open(c);
  const [left, top, width, height] = await placeOf(c);
  let y = top + Math.round(height / 2);
  await drag(c, { x: left - 3, y }, { x: left + 97, y });
  t.deepEqual(await placeOf(c), [left + 100, top, width - 100, height]);
  y = top + height + 3;
  await drag(c, { x: left + width + 3, y }, { x: left + width - 47, y: y - 30 });
  t.deepEqual(await placeOf(c), [left + 100, top, width - 150, height - 30]);
});

test('the palette stays in the window', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await c.execute(() => { D.prf.aplcartPlace([5000, 5000, 600, 300]); });
  await press(c);
  await closed(c);
  await press(c);
  await opened(c);
  const [left, top, width, height] = await placeOf(c);
  const [right, bottom] = await c.execute(() => [window.innerWidth, window.innerHeight]);
  t.deepEqual([left + width, top + height], [right, bottom]);
});

const legendText = (c) => c.execute(() => [...I.aplcart_legend.children]
  .filter((x) => !x.hidden).map((x) => x.textContent).join('\n'));
const LEGENDS = {
  long: 'X, Y, Z: any type array M, N: numeric array I, J: integer array A, B: Boolean array C, D: character array f, g, h: function ax: bracket axis s: scalar v: vector m: matrix',
  medium: 'X, Y, Z: any array M, N: numeric I, J: integer A, B: Boolean C, D: character f, g, h: function ax: axis s: scalar v: vector m: matrix',
  short: 'X,Y,Z:any M,N:num I,J:int A,B:Bool C,D:char f,g,h:fn ax:axis s:scal v:vec m:mat',
};

test('the legend is the longest one that fits', async (t) => {
  const c = t.context.app.client;
  await open(c);
  // The widths of the legends, so that the test does not depend on the font.
  const need = await c.execute(() => [...I.aplcart_legend.children].map((line) => {
    const hidden = [...I.aplcart_legend.children].map((x) => x.hidden);
    [...I.aplcart_legend.children].forEach((x) => { x.hidden = x !== line; });
    const e = line.lastElementChild;
    const width = e.getBoundingClientRect().right - line.getBoundingClientRect().left
      + parseFloat(getComputedStyle(e).marginRight);
    [...I.aplcart_legend.children].forEach((x, i) => { x.hidden = hidden[i]; });
    return Math.ceil(width + I.aplcart.offsetWidth - line.parentElement.clientWidth + 40);
  }));
  const at = async (width, expected) => {
    await c.execute((w) => { I.aplcart.style.width = `${w}px`; }, width);
    await c.waitUntil(async () => (await legendText(c)) === expected, {
      timeout, timeoutMsg: `${width} px wide, the legend is not: ${expected}`,
    });
  };
  await at(need[2], LEGENDS.short);
  await at(need[1], LEGENDS.medium);
  await at(need[1] - 60, LEGENDS.short);
  await at(need[0], LEGENDS.long);
  await at(need[0] - 60, LEGENDS.medium);
  t.pass();
});

test('the icons grow with the text', async (t) => {
  const c = t.context.app.client;
  await open(c);
  const sizes = () => c.execute(() => ['.aplcart_run', '.aplcart_help'].map((x) => {
    const cell = I.aplcart_rows.querySelector(x);
    return parseFloat(getComputedStyle(cell, '::before').fontSize)
      / parseFloat(getComputedStyle(cell.parentElement).fontSize);
  }));
  const before = await sizes();
  const size = () => c.execute(() => parseFloat(getComputedStyle(I.aplcart_rows).fontSize));
  const text = await size();
  await c.execute(() => { D.prf.zoom(6); });
  await c.waitUntil(async () => (await size()) > 1.3 * text, { timeout, timeoutMsg: 'the text did not grow' });
  (await sizes()).forEach((x, i) => { t.true(Math.abs(x - before[i]) < 0.05, `${before[i]} became ${x}`); });
});

// Moves the pointer to a place above the entries.
const leaveEntries = async (c) => moveTo(c, await c.execute(() => {
  const r = I.aplcart_list.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top - 5 };
}));

test('the parts of an entry have the colours of a toolbar button, also under the mouse', async (t) => {
  const c = t.context.app.client;
  await open(c);
  const look = (selector) => c.execute((x) => {
    const button = document.createElement('button');
    button.className = 'tb_btn';
    document.body.append(button);
    const usual = getComputedStyle(button).color;
    button.remove();
    const style = getComputedStyle(I.aplcart_rows.rows[1].querySelector(x));
    return { usual, colour: style.color, back: style.backgroundColor };
  }, selector);
  for (const selector of ['.aplcart_run', EXPRESSION, DESCRIPTION]) {
    await leaveEntries(c);
    await c.waitUntil(async () => {
      const { colour, usual } = await look(selector);
      return colour === usual;
    }, { timeout, timeoutMsg: `${selector} does not have the colour of a button` });
    const before = await look(selector);
    await moveTo(c, await partOf(c, "Xs(≠⊆⊢)Yv⊣'Yv'", selector));
    await c.waitUntil(async () => (await look(selector)).colour !== before.colour, { timeout, timeoutMsg: `${selector} did not change its colour` });
    t.is((await look(selector)).back, before.back, `${selector} keeps its background`);
  }
});

test('the expression and the description of an entry change colour together', async (t) => {
  const c = t.context.app.client;
  await open(c);
  // Which parts of the entry differ from those of the next one.
  const changed = () => c.execute(() => {
    const colours = (i) => [...I.aplcart_rows.rows[i].cells].map((x) => getComputedStyle(x).color);
    const other = colours(2);
    return colours(1).map((x, i) => x !== other[i]);
  });
  for (const [selector, expected] of [
    [EXPRESSION, [false, true, false, true]],
    [DESCRIPTION, [false, true, false, true]],
  ]) {
    await leaveEntries(c);
    await c.waitUntil(async () => !(await changed()).includes(true), { timeout });
    await moveTo(c, await partOf(c, "Xs(≠⊆⊢)Yv⊣'Yv'", selector));
    await c.waitUntil(async () => (await changed()).includes(true), { timeout });
    t.deepEqual(await changed(), expected, selector);
  }
});

test('the settings are at both ends of one line, and below each other in a narrow palette', async (t) => {
  const c = t.context.app.client;
  const groups = (width) => c.execute((w) => {
    D.prf.aplcartPlace([20, 20, w, 400]);
    I.aplcart.style.width = `${w}px`;
    const box = (e) => e.getBoundingClientRect();
    const [first, second] = [...I.aplcart_foot.children].map(box);
    const all = box(I.aplcart_foot);
    return {
      left: first.left - all.left,
      right: all.right - second.right,
      below: second.top >= first.bottom,
    };
  }, width);
  await open(c);
  const wide = await groups(700);
  const narrow = await groups(330);
  t.false(wide.below);
  t.true(narrow.below);
  for (const x of [wide, narrow]) t.true(x.left < 20 && x.right < 20, JSON.stringify(x));
});

test('the opacity can be set, and is kept', async (t) => {
  const c = t.context.app.client;
  await open(c);
  const of = () => c.execute(() => Number(getComputedStyle(I.aplcart).opacity));
  t.is(await of(), 1);
  const at = await c.execute(() => {
    const r = I.aplcart_opacity.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await clickAt(c, at.x, at.y);
  await c.waitUntil(async () => Math.abs((await of()) - 0.75) < 0.1, { timeout, timeoutMsg: 'the palette is not translucent' });
  const set = await of();
  await drag(c, at, { x: at.x + 3, y: at.y });
  await c.waitUntil(async () => (await of()) > set, { timeout, timeoutMsg: 'the slider does not follow the pointer' });
  const next = await of();
  t.true(next - set < 0.04, `${next} is close to ${set}`);
  await press(c);
  await closed(c);
  await press(c);
  await opened(c);
  t.is(await of(), next);
});

const keepOpen = async (c) => {
  await click(c, await c.$('#aplcart_keep'));
  await wait(c, () => !!D.prf.aplcartKeepOpen(), 'the choice was not kept');
};

test('with Keep open, an entry goes to the Session and the palette stays', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await keepOpen(c);
  await clickPart(c, '⌽Y');
  await sessionFocused(c);
  await clickPart(c, '≢Y');
  await c.waitUntil(async () => (await inputLine(c)) === '      ⌽Y≢Y', { timeout, timeoutMsg: 'the entries were not inserted' });
  t.true(await isOpen(c));
});

test('with Keep open, the Session can be used beside the palette', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await keepOpen(c);
  await clickAt(c, 60, await c.execute(() => I.ide.getBoundingClientRect().bottom - 60));
  await sessionFocused(c);
  await typeText(c, 'x');
  await wait(c, () => D.ide.wins[0].me.getValue().endsWith('x'), 'the line was not typed');
  t.true(await isOpen(c));
  await press(c);
  await wait(c, () => document.activeElement === I.aplcart_q, 'the shortcut did not bring the keyboard to the search bar');
  t.true(await isOpen(c));
  await keys(c, Key.Escape);
  await closed(c);
  await sessionFocused(c);
});

// Docks the palette with its button.
const dock = async (c) => {
  await click(c, await c.$('#aplcart_dock'));
  await wait(c, () => I.ide.contains(I.aplcart) && I.aplcart.offsetHeight > 0
    && document.activeElement === I.aplcart_q, 'the palette was not docked');
};
const boxes = (c) => c.execute(() => {
  const box = (e) => {
    const r = e.getBoundingClientRect();
    return [r.left, r.top, r.right, r.bottom].map(Math.round);
  };
  const panes = {};
  D.ide.gl.root.getItemsByType('component').forEach((x) => {
    const { id } = x.config.componentState || {};
    panes[x.componentName + (id ? 'editor' : '')] = box(x.element[0]);
  });
  return { ide: box(I.ide), ...panes };
});

test('the dock button makes the palette a pane at the top', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await typeText(c, 'reverse');
  await shows(c, 1, 'the search did not change the list');
  await dock(c);
  t.is(await query(c), 'reverse');
  t.is(await c.execute(() => I.aplcart.closest('.lm_stack').querySelector('.lm_title').textContent), '⊆⌈ APLcart');
  const { ide, aplcart, win } = await boxes(c);
  t.deepEqual([aplcart[0], aplcart[2]], [ide[0], ide[2]], 'it is as wide as the window');
  t.true(aplcart[3] < win[1], 'the Session is below it');
});

test('the pane is opaque and stays open, without the settings for that', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await c.execute(() => { D.prf.aplcartOpacity(50); });
  await dock(c);
  const settings = () => c.execute(() => ({
    opacity: getComputedStyle(I.aplcart).opacity,
    shown: ['aplcart_opacity', 'aplcart_keep', 'aplcart_dock'].filter((id) => I[id].offsetHeight > 0),
  }));
  t.deepEqual(await settings(), { opacity: '1', shown: ['aplcart_dock'] });
  await clickPart(c, '≢Y');
  await sessionFocused(c);
  t.is(await inputLine(c), '      ≢Y');
  t.true(await isOpen(c));
  await click(c, await c.$('#aplcart_dock'));
  await wait(c, () => !I.ide.contains(I.aplcart) && I.aplcart.offsetHeight > 0, 'the pane was not undocked');
  t.deepEqual(await settings(), {
    opacity: '0.5', shown: ['aplcart_opacity', 'aplcart_keep', 'aplcart_dock'],
  });
  t.deepEqual(Object.keys(await boxes(c)), ['ide', 'win'], 'the pane is gone');
});

test('Escape in the pane gives the keyboard back, and the shortcut brings it to the pane', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await dock(c);
  await keys(c, Key.Escape);
  await sessionFocused(c);
  t.true(await isOpen(c));
  await press(c);
  await wait(c, () => document.activeElement === I.aplcart_q, 'the search bar did not get the keyboard');
  t.true(await isOpen(c));
});

test('a pane that was closed opens as a pane', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await dock(c);
  const at = await c.execute(() => {
    const r = I.aplcart.closest('.lm_stack').querySelector('.lm_close_tab').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await clickAt(c, at.x, at.y);
  await closed(c);
  await sessionFocused(c);
  t.deepEqual(Object.keys(await boxes(c)), ['ide', 'win']);
  await press(c);
  await opened(c);
  t.true(await c.execute(() => I.ide.contains(I.aplcart)));
});

test('editors, tracers and panels open below the pane', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await dock(c);
  await editor(c, 'below');
  await c.execute(() => { D.prf.wse(1); });
  await wait(c, () => !!document.querySelector('#wse a'), 'the Workspace Explorer did not open');
  await execute(c, "{}⎕FX'traced' '∘∘∘' ⋄ traced");
  await wait(c, () => Object.values(D.ide.wins).some((w) => w.tc), 'the tracer did not open');
  const { ide, aplcart, ...others } = await boxes(c);
  t.deepEqual([aplcart[0], aplcart[2]], [ide[0], ide[2]], 'the pane is as wide as the window');
  t.deepEqual(Object.keys(others).sort(), ['win', 'wineditor', 'wse']);
  Object.entries(others).forEach(([name, box]) => { t.true(aplcart[3] < box[1], `${name} is below the pane`); });
});

test('the list stays at its place when the pane is maximised', async (t) => {
  const c = t.context.app.client;
  await atPrompt(c);
  await useTable(c, LONG);
  await press(c);
  await opened(c);
  await dock(c);
  await shows(c, 1500, 'not all entries are shown');
  await c.execute(() => { I.aplcart_list.scrollTop = 3000; });
  await wait(c, () => new Promise((f) => { requestAnimationFrame(() => requestAnimationFrame(() => f(true))); }), 'no frame');
  const at = await c.execute(() => {
    const r = I.aplcart.closest('.lm_stack').querySelector('.lm_maximise').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await clickAt(c, at.x, at.y);
  await wait(c, () => I.aplcart.offsetHeight > 0.8 * I.ide.offsetHeight, 'the pane was not maximised');
  await wait(c, () => Math.abs(I.aplcart_list.scrollTop - 3000) < 3, 'the list is at another place');
  await clickPart(c, await c.execute((part) => {
    const list = I.aplcart_list.getBoundingClientRect();
    return document.elementFromPoint(list.left + 60, list.top + 90).closest('tr').querySelector(part).textContent;
  }, EXPRESSION));
  await sessionFocused(c);
  t.true(await c.execute(() => D.ide.wins[0].dom.offsetHeight > 0), 'the Session can be seen');
});

tauriOnly(test, 'floating windows')('an example chosen in a floating editor goes to the Session', async (t) => {
  const c = t.context.app.client;
  const main = await c.getWindowHandle();
  await atPrompt(c);
  await c.execute(() => {
    D.prf.floating(1);
    D.send('Edit', {
      win: 0, text: 'floatingFixture', pos: 0, unsaved: {},
    });
  });
  await c.waitUntil(async () => {
    for (const handle of (await c.getWindowHandles()).filter((h) => h !== main)) {
      await c.switchToWindow(handle);
      if (await c.execute(() => typeof D !== 'undefined' && !!D.ide && !!D.ide.floating
        && Object.values(D.ide.wins).some((w) => w.name === 'floatingFixture'))) return true;
    }
    return false;
  }, { timeout, timeoutMsg: 'the floating editor did not open' });
  await wait(c, () => D.ide.canRunOutputCommand(), 'the floating window does not know of the prompt');
  await useTable(c, TABLE);
  await c.execute(() => { D.commands.APC(); });
  await shows(c, 4, 'the palette did not open in the floating window');
  t.true(await c.execute(() => I.aplcart_dock.hidden), 'a floating window has no pane for it');
  await c.execute(() => { I.aplcart_rows.querySelectorAll('.aplcart_run')[1].click(); });
  await closed(c);
  await c.switchToWindow(main);
  await c.waitUntil(async () => (await inputLine(c)) === '      ⎕← Twice 4', {
    timeout, timeoutMsg: 'the Session did not get the example',
  });
  t.pass();
});
