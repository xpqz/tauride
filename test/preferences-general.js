// Preferences > General: how its controls look and what its radio buttons store.
const test = require('ava');
const { Key } = require('webdriverio');
const { tfw, keys, openPreferences } = require('./_utils');

tfw.init({ src: 'se', interpreter: true });

const TIMEOUT = 10000;

const open = async (c) => {
  await openPreferences(c, 'code');
  await c.waitUntil(
    () => c.execute(() => document.hasFocus() && I.code.contains(document.activeElement)),
    { timeout: TIMEOUT, timeoutMsg: 'the tab did not take the focus' },
  );
};
const edges = (c, ids) => c.execute((list) => list.map((id) => {
  const {
    left, right, top, bottom,
  } = document.getElementById(id).getBoundingClientRect();
  return {
    left, right, top, bottom, middle: (top + bottom) / 2,
  };
}), ids);
// The rectangle of a part of the text of a label: of its first character, or of `part`.
const textOf = (c, selector, part) => c.execute((s, x) => {
  const label = document.querySelector(s);
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && !(x ? node.data.includes(x) : node.data.trim())) node = walker.nextNode();
  const range = document.createRange();
  const at = x ? node.data.indexOf(x) : 0;
  range.setStart(node, at);
  range.setEnd(node, at + (x || ' ').length);
  const {
    left, right, top, bottom,
  } = range.getBoundingClientRect();
  return {
    left,
    right,
    middle: (top + bottom) / 2,
    font: getComputedStyle(node.parentElement).fontFamily,
  };
}, selector, part);

test('no label of a check box starts with a space', async (t) => {
  const c = t.context.app.client;
  await open(c);
  const labels = await c.execute(() => [...I.code.querySelectorAll('[type=checkbox]+label')]
    .map((x) => x.textContent).filter((x) => /^\s/.test(x)));
  t.deepEqual(labels, []);
});

test('both settings about brackets name them, in the APL font', async (t) => {
  const c = t.context.app.client;
  await open(c);
  for (const id of ['code_mb', 'code_acbr']) {
    const { font } = await textOf(c, `label[for=${id}]`, '()[]{}');
    t.regex(font, /^"?apl"?,/, id);
  }
});

test('the numbers for autocompletion have small fields with a space before the unit', async (t) => {
  const c = t.context.app.client;
  await open(c);
  const [delay, characters, history] = await edges(c, ['code_acd', 'code_acl', 'code_phs']);
  const width = ({ left, right }) => right - left;
  t.true(width(characters) < width(delay), 'one character takes less than four');
  t.true(width(delay) <= width(history), 'four characters take no more than in the size of the history');
  t.true(await c.execute(() => {
    I.code_acd.value = '9999';
    I.code_acl.value = '9';
    return [I.code_acd, I.code_acl].every((x) => x.scrollWidth <= x.clientWidth);
  }), 'the values fit');
  const ms = await textOf(c, 'label:has(#code_acd)', 'ms');
  const unit = await textOf(c, 'label:has(#code_acl)', 'characters');
  t.true(ms.left - delay.right > 2 && ms.left - delay.right < 10, `ms is ${ms.left - delay.right}px away`);
  t.true(unit.left - characters.right > 2 && unit.left - characters.right < 10);
});

const CHOICES = {
  autocompletion: ['ac', ['off', 'classic', 'shell']],
  cursorBlinking: ['cb', ['blink', 'smooth', 'phase', 'expand', 'solid']],
  renderLineHighlight: ['rlh', ['none', 'gutter', 'line', 'all']],
  minimapShowSlider: ['mmss', ['always', 'mouseover']],
};
for (const [pref, [id, values]] of Object.entries(CHOICES)) {
  test(`the radio buttons for ${pref} show the stored value and store the chosen one`, async (t) => {
    const c = t.context.app.client;
    const ids = values.map((x) => `code_${id}_${x}`);
    const old = values[1];
    await c.execute((k, x) => { D.prf[k](x); }, pref, old);
    await open(c);
    const checked = () => c.execute(
      (list) => list.filter((x) => document.getElementById(x).checked),
      ids,
    );
    t.deepEqual(await checked(), [`code_${id}_${old}`]);
    for (const x of [...values].reverse()) {
      await c.execute((k) => {
        I.code_mme.checked || I.code_mme.click(); // the choices of the minimap need it
        document.querySelector(`label[for=${k}]`).click();
      }, `code_${id}_${x}`);
      t.deepEqual(await checked(), [`code_${id}_${x}`]);
      await c.waitUntil(
        () => c.execute((k, v) => D.prf[k]() === v, pref, x),
        { timeout: TIMEOUT, timeoutMsg: `${x} was not stored` },
      );
    }
  });
}

test('delay and number of characters can be set for classic autocompletion only', async (t) => {
  const c = t.context.app.client;
  await open(c);
  const enabled = (x) => c.execute((id) => {
    document.getElementById(id).click();
    return [I.code_acd, I.code_acl].map((e) => !e.disabled);
  }, `code_ac_${x}`);
  t.deepEqual(await enabled('off'), [false, false]);
  t.deepEqual(await enabled('classic'), [true, true]);
  t.deepEqual(await enabled('shell'), [false, false]);
});

test('the arrow keys go through a group of radio buttons', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await c.execute(() => { I.code_ac_off.click(); I.code_ac_off.focus(); });
  const at = [];
  // At the last button, Chromium goes on to the first one and WebKitGTK stops.
  for (const key of [Key.ArrowRight, Key.ArrowRight, Key.ArrowLeft]) {
    await keys(c, key);
    at.push(await c.execute(() => document.activeElement.checked && document.activeElement.id));
  }
  t.deepEqual(at, ['code_ac_classic', 'code_ac_shell', 'code_ac_classic']);
});

test('radio buttons are in line with their text and with the check boxes', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await c.execute(() => { I.code_agent.hidden = false; }); // the desktop app only has it otherwise
  const [off, confirm, blink] = await edges(c, ['code_agl_off', 'code_agk', 'code_cb_blink']);
  t.true(Math.abs(off.left - confirm.left) < 0.6, `${off.left} and ${confirm.left}`);
  t.true(Math.abs((off.right - off.left) - (confirm.right - confirm.left)) < 0.6, 'the size of a check box');
  for (const [name, box, selector] of [
    ['Off', off, 'label[for=code_agl_off]'],
    ['Blink', blink, 'label[for=code_cb_blink]'],
    ['Cursor blinking', blink, '#code_cb_l'],
  ]) {
    const { middle } = await textOf(c, selector);
    t.true(Math.abs(box.middle - middle) <= 1.5, `${name}: ${box.middle} and ${middle}`);
  }
  const offText = await textOf(c, 'label[for=code_agl_off]');
  const confirmText = await textOf(c, 'label[for=code_agk]');
  t.true(Math.abs(offText.left - confirmText.left) < 1, 'the texts start below each other');
});

(process.platform === 'darwin' ? test.skip : test)('Alt and the underlined letter goes to the chosen radio button', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await c.execute(() => { I.code_ac_shell.click(); I.code_mb.focus(); });
  // Auto PW has the same letter, so that pressing it goes from one to the other.
  const at = [];
  for (let i = 0; i < 2; i++) {
    await keys(c, Key.Alt, 'p');
    at.push(await c.execute(() => document.activeElement.id));
  }
  t.deepEqual(at.sort(), ['code_ac_shell', 'code_apw']);
  t.true(await c.execute(() => I.code_ac_shell.checked));
});
