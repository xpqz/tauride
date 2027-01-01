const test = require('ava');
const { Key } = require('webdriverio');
const {
  tfw, keys, click, setFieldValue, openPreferences,
} = require('./_utils');

// Preferences > Ribbon. tests-node/ribbon.js covers the syntax, and test/ribbon.js what the ribbon
// makes of a description.
tfw.init({ src: 'se', interpreter: true, prefs: { sqp: '0', ribbon: '1' } });

const timeout = 10000;

const open = (c) => openPreferences(c, 'pribbon');
const describe = async (c, ...lines) => setFieldValue(c, await c.$('#pribbon_ta'), lines.join('\n'));
const press = (c, id) => c.execute((x) => { document.getElementById(x).click(); }, id);

// The groups on the ribbon, each with its items.
const ribbon = (c) => c.execute(() => [...I.rbn.querySelectorAll('.rbn_group')].map((g) => [
  g.dataset.name, ...[...g.querySelectorAll('.rbn_item')].map((b) => b.dataset.text),
].join(' ')));
const becomes = (c, expected) => c.waitUntil(
  async () => JSON.stringify(await ribbon(c)) === JSON.stringify(expected),
  { timeout, timeoutMsg: `the ribbon did not become ${expected.join(', ')}` },
);
// What the tab reports, without the name of the button.
const reported = (c) => c.execute(() => [...document.querySelectorAll('#pribbon .prf_fault')]
  .map((e) => e.firstChild.textContent));

test('the Ribbon tab comes after Menu, and shows the description of the ribbon and its number of rows', async (t) => {
  const c = t.context.app.client;
  // A tab that is selected from the drop-down list moves to the others in view.
  await openPreferences(c, 'code');
  const tabs = await c.execute(() => [...document.querySelectorAll('#prf .lm_tab')]
    .map((e) => e.textContent.trim()));
  await open(c);
  const {
    text, saved, rows, label,
  } = await c.execute(() => ({
    text: I.pribbon_ta.value,
    saved: D.prf.ribbonItems(),
    rows: I.pribbon_rows.value,
    label: I.pribbon_rows_lb.textContent,
  }));
  t.is(tabs.indexOf('Ribbon'), tabs.indexOf('Menu') + 1, tabs.join());
  t.is(text, saved);
  t.is(rows, '4');
  t.is(label, 'Max number of rows:');
  t.true(text.includes('\nArith[metic]\n  Plus '), text.slice(0, 200));
});

test('the ribbon follows its description after a pause in typing', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await describe(c, '# Phrases', 'Mine', '  _  {(+⌿⍵)÷≢⍵}  Average');
  await becomes(c, ['Mine {(+⌿⍵)÷≢⍵}']);
  await c.execute(() => {
    const ta = I.pribbon_ta;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  });
  await keys(c, Key.Enter, '  _  abc  _');
  await becomes(c, ['Mine {(+⌿⍵)÷≢⍵} abc']);
  t.deepEqual(await reported(c), []);
  t.is(await c.execute(() => document.activeElement.id), 'pribbon_ta', 'the text keeps the focus');
});

test('the ribbon gets a new number of rows at once', async (t) => {
  const c = t.context.app.client;
  const height = await c.execute(() => I.rbn.offsetHeight);
  await open(c);
  await setFieldValue(c, await c.$('#pribbon_rows'), '2');
  await c.waitUntil(() => c.execute(() => I.rbn.querySelector('.rbn_column').children.length === 2), {
    timeout, timeoutMsg: 'the ribbon did not get two rows',
  });
  t.true(await c.execute(() => I.rbn.offsetHeight) < height);
});

test('Reset brings back the default ribbon', async (t) => {
  const c = t.context.app.client;
  const before = await ribbon(c);
  await c.execute(() => { D.prf.ribbonItems('Mine\n  _  ⍳  _'); D.prf.ribbonRows(2); });
  t.deepEqual(await ribbon(c), ['Mine ⍳']);
  await open(c);
  t.deepEqual(await c.execute(() => [I.pribbon_ta.value, I.pribbon_rows.value]), ['Mine\n  _  ⍳  _', '2']);
  await press(c, 'pribbon_rst');
  await becomes(c, before);
  t.true(before.length > 10);
  t.is(await c.execute(() => D.prf.ribbonRows()), 4);
});

test('a line that does not follow the syntax is reported with its number, and Show goes to it', async (t) => {
  const c = t.context.app.client;
  await open(c);
  const lines = ['Mine', ...Array(199).fill('  _  ⍳  _')];
  lines[149] = '  _  ⍴';
  await describe(c, ...lines);
  const messages = await reported(c);
  t.is(messages.length, 1);
  t.regex(messages[0], /^Line 150\b/);
  await click(c, await c.$('#pribbon .prf_fault button'));
  const shown = await c.execute((n) => {
    const ta = I.pribbon_ta;
    const height = ta.scrollHeight / ta.value.split('\n').length;
    return {
      selection: ta.value.slice(ta.selectionStart, ta.selectionEnd),
      inView: ta.scrollTop <= (n - 1) * height && ta.scrollTop + ta.clientHeight >= n * height,
      focus: document.activeElement === ta,
    };
  }, 150);
  t.deepEqual(shown, { selection: '  _  ⍴', inView: true, focus: true });
});

test('the ribbon stays as it is while a line does not follow the syntax', async (t) => {
  const c = t.context.app.client;
  const before = await ribbon(c);
  await open(c);
  await describe(c, 'Mine', '  _  ⍳  _', '  _  ⍴');
  t.is((await reported(c)).length, 1);
  t.deepEqual(await ribbon(c), before);
  await describe(c, 'Mine', '  _  ⍳  _', '  _  ⍴  _');
  await becomes(c, ['Mine ⍳ ⍴']);
  t.deepEqual(await reported(c), []);
});

test('a number of rows that is not a whole number from 0 to 9 is reported, and not saved', async (t) => {
  const c = t.context.app.client;
  await open(c);
  for (const rows of ['-1', '2.5', '10', '']) {
    await setFieldValue(c, await c.$('#pribbon_rows'), rows);
    const [message] = await reported(c);
    t.regex(message || '', /rows/, `"${rows}" is reported`);
    t.is(await c.execute(() => D.prf.ribbonRows()), 4);
    await setFieldValue(c, await c.$('#pribbon_rows'), '4');
    t.deepEqual(await reported(c), []);
  }
});
