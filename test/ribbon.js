const test = require('ava');
const { Key } = require('webdriverio');
const {
  sessionLastLines, inWin, tfw, keys, click, moveTo, setPageSize,
} = require('./_utils');
const { target, tauriOnly } = require('./_target');

// The ribbon in the running app. tests-node/ribbon.js covers its description and the choice of
// what to show at a given width. test/ribbon-preferences.js covers its tab in Preferences.
tfw.init({ src: 'se', interpreter: true });

const timeout = 10000;

const command = (c, code) => c.execute(inWin, 0, `<${code}>`);
const visible = (c) => c.execute(() => ({
  bar: I.lb.offsetHeight > 0, ribbon: I.rbn.offsetHeight > 0,
}));

// The gap between the bar in use, or the top of the page, and the panes below it.
const gap = (c) => c.execute(() => {
  const bar = [I.lb, I.rbn].find((e) => e.offsetHeight);
  const menu = document.querySelector('body > .menu');
  const above = bar || (menu && menu.offsetHeight ? menu : null);
  return Math.round(I.ide.getBoundingClientRect().top
    - (above ? above.getBoundingClientRect().bottom : 0));
});
const settled = (c) => c.waitUntil(async () => Math.abs(await gap(c)) <= 1, {
  timeout, timeoutMsg: 'the panes do not start right below the bar in use',
});

const useRibbon = async (c) => {
  await command(c, 'RBN');
  await c.waitUntil(async () => (await visible(c)).ribbon, { timeout, timeoutMsg: 'the ribbon did not show' });
  await settled(c);
};

// Sets the size of the page. The ribbon is then fitted to it, as the panes are sized right after
// the ribbon (updTopBtm in src/ide.js).
const setWidth = (c, width, height = 800) => setPageSize(c, width, height);

// The groups as shown, from left to right.
const groups = (c) => c.execute(() => [...I.rbn.querySelectorAll('.rbn_group')].map((g) => ({
  name: g.dataset.name,
  level: g.dataset.level,
  glyphs: [...g.querySelectorAll('.rbn_item')].filter((b) => b.offsetWidth).map((b) => b.dataset.text),
  labels: [...g.querySelectorAll('.rbn_label')].filter((e) => e.offsetWidth && e.textContent).length,
  names: [...g.querySelectorAll('.rbn_icon,.rbn_short,.rbn_name')].filter((e) => e.offsetWidth)
    .map((e) => e.textContent),
  right: g.getBoundingClientRect().right,
})));

// Describes the ribbon anew, which closes a fold-out, and waits for the panes to follow its height.
const describe = async (c, ...lines) => {
  await c.execute((s) => { D.prf.ribbonItems(s); }, lines.join('\n'));
  await settled(c);
};
const setRows = async (c, n) => {
  await c.execute((x) => { D.prf.ribbonRows(x); }, n);
  await settled(c);
};

// The centre and the box of an item, in a group of the ribbon or, without a group, in the
// fold-out.
const itemAt = async (c, text, name) => {
  const at = await c.execute((glyph, group) => {
    const scope = group
      ? [...I.rbn.querySelectorAll('.rbn_group')].find((g) => g.dataset.name === group) : I.rbn_fold;
    const b = [...scope.querySelectorAll('.rbn_item')].find((x) => x.offsetWidth && x.dataset.text === glyph);
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return {
      x: r.x + r.width / 2, y: r.y + r.height / 2, left: r.left, right: r.right, bottom: r.bottom,
    };
  }, text, name);
  if (!at) throw new Error(`${name || 'the fold-out'} does not show ${text}`);
  return at;
};

const unfold = async (c, name) => {
  const at = await c.execute((group) => {
    const g = [...I.rbn.querySelectorAll('.rbn_group')].find((x) => x.dataset.name === group);
    const r = g.querySelector('.rbn_more').getBoundingClientRect();
    return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
  }, name);
  if (!at) throw new Error(`${name} has no fold-out`);
  await click(c, at);
};
const folded = (c) => c.execute(() => I.rbn_fold.hidden);
const foldedOut = async (c, name) => {
  await unfold(c, name);
  await c.waitUntil(async () => !(await folded(c)), { timeout, timeoutMsg: 'the fold-out did not open' });
};

// Clicks an item, in the fold-out if its group has no room for it.
const choose = async (c, text, name) => {
  const { glyphs } = (await groups(c)).find((g) => g.name === name);
  const shown = glyphs.includes(text);
  if (!shown) await foldedOut(c, name);
  await click(c, await itemAt(c, text, shown ? name : undefined));
};

// The items in the fold-out of a group, which is then closed again.
const inFoldOut = async (c, name) => {
  await foldedOut(c, name);
  const texts = await c.execute(() => [...I.rbn_fold.querySelectorAll('.rbn_item')]
    .map((b) => b.dataset.text));
  await unfold(c, name);
  await c.waitUntil(() => folded(c), { timeout, timeoutMsg: 'the arrow did not close the fold-out' });
  return texts;
};

const sessionEndsWith = async (c, expected) => {
  await c.waitUntil(async () => (await c.execute(sessionLastLines, 1))[0].endsWith(expected), {
    timeout, timeoutMsg: `the input line does not end with ${expected}`,
  });
};

// The selected texts in a window.
const selected = (c, win = 0) => c.execute((id) => {
  const { me } = D.ide.wins[id];
  return me.getSelections().map((range) => me.getModel().getValueInRange(range));
}, win);

test('RBN swaps the language bar for the ribbon and back', async (t) => {
  const c = t.context.app.client;
  t.deepEqual(await visible(c), { bar: true, ribbon: false });
  await command(c, 'RBN');
  t.deepEqual(await visible(c), { bar: false, ribbon: true });
  await settled(c);
  await command(c, 'RBN');
  t.deepEqual(await visible(c), { bar: true, ribbon: false });
  await settled(c);
});

['RBN', 'LBR'].forEach((code) => {
  test(`a tooltip of the language bar closes with it on ${code}`, async (t) => {
    const c = t.context.app.client;
    const boxes = () => c.execute(() => [I.lb_inner.querySelector('b'), I.lb_tip].map((e) => {
      const r = e.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, bottom: r.bottom };
    }));
    await moveTo(c, (await boxes())[0]);
    await c.waitUntil(() => c.execute(() => !I.lb_tip.hidden), { timeout, timeoutMsg: 'no tooltip' });
    // The tooltip stays while the pointer is on it.
    const [, tip] = await boxes();
    await moveTo(c, { x: tip.x, y: tip.bottom - 10 });
    await c.execute(() => new Promise((done) => { setTimeout(done, 300); }));
    t.false(await c.execute(() => I.lb_tip.hidden));
    await command(c, code);
    t.true(await c.execute(() => I.lb_tip.hidden));
  });
});

test('LBR hides and shows the ribbon while the ribbon is in use', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await command(c, 'LBR');
  t.deepEqual(await visible(c), { bar: false, ribbon: false });
  await settled(c);
  await command(c, 'LBR');
  t.deepEqual(await visible(c), { bar: false, ribbon: true });
  await settled(c);
});

test('a click types the glyph at the caret and leaves the focus in the Session', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await c.execute(() => {
    const { me } = D.ide.wins[0];
    me.focus();
    me.trigger('test', 'type', { text: 'ab' });
    me.trigger('test', 'cursorLeft');
  });
  await click(c, await itemAt(c, '÷', 'Arithmetic'));
  await sessionEndsWith(c, 'a÷b');
  t.true(await c.execute(() => D.ide.wins[0].hasFocus()));
});

test('brackets take the caret inside', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await c.execute(() => D.ide.wins[0].me.focus());
  await choose(c, '()', 'Execution');
  await sessionEndsWith(c, '()');
  await keys(c, 'x');
  await sessionEndsWith(c, '(x)');
  t.pass();
});

test('brackets enclose the selection, and leave it selected', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await c.execute(() => {
    const { me } = D.ide.wins[0];
    me.focus();
    me.trigger('test', 'type', { text: 'ab' });
    me.trigger('test', 'cursorLeftSelect');
  });
  await choose(c, '[]', 'Iteration');
  await sessionEndsWith(c, 'a[b]');
  t.deepEqual(await selected(c), ['b']);
});

test('brackets enclose each of several selections, as one step for Undo', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await c.execute(() => {
    const { me } = D.ide.wins[0];
    me.focus();
    me.trigger('test', 'type', { text: 'ab cde' });
    const line = me.getModel().getLineCount();
    me.setSelections([[7, 9], [10, 13]].map(([a, b]) => new monaco.Selection(line, a, line, b)));
  });
  await choose(c, '()', 'Execution');
  await sessionEndsWith(c, ' (ab) (cde)');
  t.deepEqual(await selected(c), ['ab', 'cde']);
  await command(c, 'UND');
  await sessionEndsWith(c, ' ab cde');
});

test('an item with a separator has it selected, so that typing replaces it', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await c.execute(() => D.ide.wins[0].me.focus());
  await choose(c, '[;]', 'Selection');
  await sessionEndsWith(c, '[;]');
  t.deepEqual(await selected(c), [';']);
  await keys(c, 'x');
  await sessionEndsWith(c, '[x]');
});

test('an item with a separator takes the selection before it, and leaves both selected', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await c.execute(() => {
    const { me } = D.ide.wins[0];
    me.focus();
    me.trigger('test', 'type', { text: 'ab' });
    me.trigger('test', 'cursorLeftSelect');
  });
  await choose(c, '(⋄)', 'Values');
  await sessionEndsWith(c, 'a(b⋄)');
  t.deepEqual(await selected(c), ['b⋄']);
});

test('quotes double the quotes in the selection, and leave it selected', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await c.execute(() => {
    const { me } = D.ide.wins[0];
    me.focus();
    me.trigger('test', 'type', { text: "can't" });
    for (let i = 0; i < 5; i += 1) me.trigger('test', 'cursorLeftSelect');
  });
  await choose(c, "''", 'Values');
  await sessionEndsWith(c, " 'can''t'");
  t.deepEqual(await selected(c), ["can''t"]);
});

const editor = (c) => c.execute(() => +Object.keys(D.ide.wins).find((id) => +id) || 0);
// Opens an editor, waits until its text has been formatted and it has the focus, and returns its
// window number.
const openEditor = async (c) => {
  await c.execute(() => D.send('Edit', {
    win: 0, text: 'ribbonFixture', pos: 0, unsaved: {},
  }));
  await c.waitUntil(async () => await editor(c) > 0, { timeout, timeoutMsg: 'the editor did not open' });
  const id = await editor(c);
  await c.waitUntil(() => c.execute((x) => {
    const w = D.ide.wins[x];
    return !w.firstOpen && w.hasFocus();
  }, id), { timeout, timeoutMsg: 'the editor did not get its text and the focus' });
  return id;
};

test('a selection of several lines stays selected inside an item with a separator', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  const id = await openEditor(c);
  await c.execute((x) => {
    const { me } = D.ide.wins[x];
    me.setValue('r←1 2\n3 4');
    me.setSelection(new monaco.Selection(1, 3, 2, 4));
  }, id);
  await choose(c, '[⋄]', 'Values');
  await c.waitUntil(async () => /⋄/.test(await c.execute((x) => D.ide.wins[x].me.getValue(), id)), {
    timeout, timeoutMsg: 'the editor did not take the item',
  });
  const lines = (s) => s.split(/\r?\n/);
  t.deepEqual(lines(await c.execute((x) => D.ide.wins[x].me.getValue(), id)), ['r←[1 2', '3 4⋄]']);
  t.deepEqual((await selected(c, id)).map(lines), [['1 2', '3 4⋄']]);
});

// On macOS the app gives the keyboard back to the last used window half a second after the
// session page has started (src/ide.js). A timer as long that is set later fires later.
const startupFocusDone = (c) => c.execute(async () => {
  if (!D.mac) return;
  await new Promise((resolve) => { setTimeout(resolve, 500); });
  if (D.wm) await D.wm.main().isFocused(); // the app asks this before it moves the focus
});

const find = '.find-widget textarea[aria-label="Find"]';
// Opens the Find field with some text, all of it selected. The same text is the input line.
const openFind = async (c, text) => {
  await c.execute((x) => {
    const { me } = D.ide.wins[0];
    me.trigger('test', 'type', { text: x });
    D.commands.SC(me);
  }, text);
  await (await c.$(find)).waitForDisplayed();
  await c.execute((selector, x) => {
    const field = document.querySelector(selector);
    field.focus();
    field.value = x;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.select();
  }, find, text);
};

test('a click types into the Find field when that has the focus', async (t) => {
  const c = t.context.app.client;
  await startupFocusDone(c);
  await useRibbon(c);
  await openFind(c, '⍺⍵');
  await choose(c, '⍵', 'Dfns & Dops');
  await c.waitUntil(async () => await c.execute((s) => document.querySelector(s).value, find) === '⍵', {
    timeout, timeoutMsg: 'the Find field did not take the glyph',
  });
  t.true(await c.execute((s) => document.activeElement === document.querySelector(s), find));
  t.is((await c.execute(sessionLastLines, 1))[0].trim(), '⍺⍵');
});

test('quotes in the Find field double the quotes in the selection, and leave it selected', async (t) => {
  const c = t.context.app.client;
  await startupFocusDone(c);
  await useRibbon(c);
  await openFind(c, "can't");
  await choose(c, "''", 'Values');
  await c.waitUntil(async () => await c.execute((s) => document.querySelector(s).value, find) === "'can''t'", {
    timeout, timeoutMsg: 'the Find field did not take the quotes',
  });
  t.is(await c.execute((s) => {
    const { value, selectionStart, selectionEnd } = document.querySelector(s);
    return value.slice(selectionStart, selectionEnd);
  }, find), "can''t");
});

// Points at an item and returns the boxes of the tooltip, the ribbon and the fold-out.
const pointAt = async (c, at, title) => {
  await moveTo(c, at);
  await c.waitUntil(() => c.execute((s) => !I.lb_tip.hidden
    && I.lb_tip_desc.textContent.toUpperCase() === s, title), { timeout, timeoutMsg: `no tooltip ${title}` });
  return c.execute(() => [I.lb_tip, I.rbn, I.rbn_fold].map((e) => {
    const r = e.getBoundingClientRect();
    return {
      top: r.top, bottom: r.bottom, left: r.left, right: r.right,
    };
  }));
};

test('the tooltip of an item is below the ribbon, clear of the other items', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  const at = await itemAt(c, '+', 'Arithmetic');
  const [tip, ribbon] = await pointAt(c, at, 'PLUS (+)');
  t.true(Math.abs(tip.top - ribbon.bottom) <= 1, `the tooltip is at ${tip.top}, the ribbon ends at ${ribbon.bottom}`);
  t.true(tip.left < at.right && tip.right > at.left, 'the tooltip is under its item');
});

['Structure', 'Dfns & Dops'].forEach((name) => {
  test(`the tooltip of an item in the fold-out of ${name} is beside the fold-out`, async (t) => {
    const c = t.context.app.client;
    await useRibbon(c);
    await setWidth(c, 1000);
    await foldedOut(c, name);
    const [text, title] = name === 'Structure' ? ['⊖', 'CIRCLE BAR (⊖)'] : ['{}', 'BRACES ({})'];
    const [tip, , fold] = await pointAt(c, await itemAt(c, text), title);
    t.true(tip.left >= fold.right - 1 || tip.right <= fold.left + 1, 'the tooltip covers the fold-out');
    t.true(tip.left >= 0 && tip.right <= await c.execute(() => window.innerWidth), 'the tooltip is in view');
  });
});

test('the tooltip of an item is below the fold-out when neither side has room', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 500);
  await foldedOut(c, 'Structure');
  const [tip, , fold] = await pointAt(c, await itemAt(c, '⊖'), 'CIRCLE BAR (⊖)');
  const room = await c.execute(() => window.innerWidth);
  const width = tip.right - tip.left;
  t.true(fold.left < width && room - fold.right < width, 'neither side has room');
  t.true(Math.abs(tip.top - fold.bottom) <= 1, `the tooltip is at ${tip.top}, the fold-out ends at ${fold.bottom}`);
  // At a fractional scale the page is up to half a pixel narrower than innerWidth.
  t.true(tip.left >= 0 && tip.right <= room + 1, 'the tooltip is in view');
});

test('while a fold-out is open, only its own items have a tooltip', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  const titles = () => c.execute(() => I.rbn.querySelectorAll('[title]').length);
  const before = await titles();
  t.true(before >= 14, 'each group has its full name as a title');
  const plus = await itemAt(c, '+', 'Arithmetic');
  await foldedOut(c, 'Arithmetic');
  t.is(await titles(), 0);
  await moveTo(c, plus);
  // Ten times as long as a tooltip takes to show.
  await c.execute(() => new Promise((done) => { setTimeout(done, 200); }));
  t.true(await c.execute(() => I.lb_tip.hidden), 'an item outside the fold-out has a tooltip');
  await pointAt(c, await itemAt(c, '|'), 'STILE (|)');
  await unfold(c, 'Arithmetic');
  await c.waitUntil(() => folded(c), { timeout, timeoutMsg: 'the arrow did not close the fold-out' });
  t.is(await titles(), before);
  await pointAt(c, plus, 'PLUS (+)');
});

test('a fold-out holds what its group does not show with a label', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 1000);
  await settled(c);
  const all = await groups(c);
  t.is(all.find((g) => g.name === 'Arithmetic').level, 'labelled');
  t.deepEqual(await inFoldOut(c, 'Arithmetic'), ['|', '⌈', '⌊', '○', '∨', '∧']);
  t.is(all.find((g) => g.name === 'Iteration').level, 'compact');
  t.deepEqual(await inFoldOut(c, 'Iteration'), ['⍣', '¨', '⍤', '.', '⌸', '⌺', '∘.', '[]']);
});

test('a fold-out has no heading, and is named for its group', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 1000);
  await foldedOut(c, 'Iteration');
  const {
    name, text, items, space,
  } = await c.execute(() => {
    const f = I.rbn_fold;
    const all = [...f.querySelectorAll('.rbn_item')];
    return {
      name: f.getAttribute('aria-label'),
      text: f.textContent,
      items: all.map((e) => e.textContent).join(''),
      space: all[0].getBoundingClientRect().top - f.getBoundingClientRect().top,
    };
  });
  t.is(name, 'Iteration');
  t.is(text, items);
  t.true(space <= 6, `the first item is ${space} px below the top`);
});

test('the π in the label of ○ is italic, and the rest of the label is not', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await foldedOut(c, 'Arithmetic');
  t.deepEqual(await c.execute(() => {
    const label = I.rbn_fold.querySelector('.rbn_item[data-text="○"] .rbn_label:last-child');
    const style = (e) => window.getComputedStyle(e).fontStyle;
    const parts = [...label.children].map((e) => [e.textContent, style(e)]);
    return [label.textContent, style(label), parts];
  }), ['π ×', 'normal', [['π', 'italic']]]);
});

// The fold-out, and whether it is right below the ribbon and in the window.
const foldOut = (c) => c.execute(() => {
  const f = I.rbn_fold.getBoundingClientRect();
  const { bottom } = I.rbn.getBoundingClientRect();
  return {
    open: !I.rbn_fold.hidden,
    items: [...I.rbn_fold.querySelectorAll('.rbn_item')].map((b) => b.dataset.text).join(''),
    placed: Math.abs(f.top - bottom) <= 1 && f.bottom <= window.innerHeight,
  };
});

test('a fold-out stays open when the status bar is hidden or shown', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await foldedOut(c, 'Iteration');
  const before = await foldOut(c);
  for (const shown of [false, true]) {
    await command(c, 'SBR');
    // The panes end where the status bar starts once they are laid out again.
    await c.waitUntil(() => c.execute((on) => {
      const { bottom } = I.ide.getBoundingClientRect();
      const height = I.sb.offsetHeight;
      return (height > 0) === on && Math.abs(window.innerHeight - height - bottom) <= 1;
    }, shown), { timeout, timeoutMsg: 'the panes did not follow the status bar' });
    t.deepEqual(await foldOut(c), before);
  }
});

test('a fold-out stays open in a window of another height', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 1000);
  await foldedOut(c, 'Iteration');
  const before = await foldOut(c);
  await setWidth(c, 1000, 300);
  t.deepEqual(await foldOut(c), before);
});

test('a fold-out closes when its group shows other items', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 1000);
  await foldedOut(c, 'Arithmetic');
  await setWidth(c, 500);
  t.true(await folded(c));
});

test('a fold-out closes when its group is no longer in view', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 500);
  const levels = async () => (await groups(c)).map((g) => g.level);
  const before = await levels();
  // The last group that is whole in the window.
  const { name, left } = await c.execute(() => [...I.rbn.querySelectorAll('.rbn_group')]
    .map((g) => {
      const r = g.getBoundingClientRect();
      return { name: g.dataset.name, left: Math.floor(r.left), right: r.right };
    }).filter((g) => g.right < I.rbn_right.getBoundingClientRect().left).pop());
  await foldedOut(c, name);
  await setWidth(c, left - 5);
  t.deepEqual(await levels(), before);
  t.true(await folded(c));
});

test('choosing an item in a fold-out types it and closes the fold-out', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await c.execute(() => D.ide.wins[0].me.focus());
  await foldedOut(c, 'Iteration');
  await click(c, await itemAt(c, '∘.'));
  await sessionEndsWith(c, '∘.');
  t.true(await folded(c));
  t.true(await c.execute(() => D.ide.wins[0].hasFocus()));
});

test('a click elsewhere closes the fold-out', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await foldedOut(c, 'Iteration');
  const session = await c.execute(() => ({
    x: window.innerWidth / 2, y: window.innerHeight * 0.75,
  }));
  await click(c, session);
  await c.waitUntil(() => folded(c), { timeout, timeoutMsg: 'the fold-out stayed open' });
  t.pass();
});

test('Escape closes the fold-out and not the editor', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  const id = await openEditor(c);
  await foldedOut(c, 'Iteration');
  await keys(c, Key.Escape);
  await c.waitUntil(() => folded(c), { timeout, timeoutMsg: 'the fold-out stayed open' });
  // The interpreter answers in order, so a close asked for by that key would come before this.
  await c.execute(() => D.ide.exec(["'still open'"], 0));
  await c.waitUntil(async () => (await c.execute(sessionLastLines, 4)).includes('still open'), {
    timeout, timeoutMsg: 'the Session did not run the marker',
  });
  t.is(await editor(c), id);
  await c.execute((x) => D.ide.wins[x].focus(), id);
  await keys(c, Key.Escape);
  await c.waitUntil(async () => await editor(c) === 0, {
    timeout, timeoutMsg: 'the next Escape did not close the editor',
  });
});

test('a group without room for labels opens its fold-out from anywhere on it, and types nothing', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 1000);
  await c.execute(() => {
    const { me } = D.ide.wins[0];
    me.focus();
    me.trigger('test', 'type', { text: 'ab' });
  });
  for (const part of ['icon', 'short', 'arrow']) {
    const at = await c.execute((name) => {
      const r = I.rbn.querySelector(`.rbn_group[data-name=Iteration] .rbn_${name}`).getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, part);
    await click(c, at);
    await c.waitUntil(async () => !(await folded(c)), { timeout, timeoutMsg: `the ${part} did not open the fold-out` });
    t.is(await c.execute(() => I.rbn_fold.getAttribute('aria-label')), 'Iteration');
    await click(c, at);
    await c.waitUntil(() => folded(c), { timeout, timeoutMsg: `the ${part} did not close the fold-out` });
  }
  await keys(c, 'c');
  await sessionEndsWith(c, ' abc');
  t.pass();
});

test('the ribbon is as high without labels as with them, up to four rows', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  const heights = async (width) => {
    await setWidth(c, width);
    const r = [];
    for (const n of [0, 1, 2, 3, 4, 9]) {
      await setRows(c, n);
      r.push(await c.execute(() => I.rbn.offsetHeight));
    }
    return r;
  };
  const labelled = await heights(1200);
  const compact = await heights(600);
  t.deepEqual(compact.slice(0, 5), labelled.slice(0, 5));
  t.is(compact[5], compact[4], 'nine rows without labels are four');
  t.true(labelled[5] > labelled[4], 'nine rows with labels are more');
});

// Checks that the icon of the first group is whole, legible and above its short name.
const checkIcon = async (t, where) => {
  const all = await t.context.app.client.execute(() => [
    I.rbn, ...I.rbn.querySelector('.rbn_group').querySelectorAll('.rbn_icon,.rbn_short'),
  ].map((e) => {
    const { top, bottom } = e.getBoundingClientRect();
    return { top, bottom };
  }));
  const [bar, icon, short] = all;
  const message = `${where}: ${JSON.stringify(all)}`;
  t.true(icon.top >= bar.top - 1 && icon.bottom <= short.top + 1, message);
  t.true(short.bottom <= bar.bottom + 1, message);
  t.true(icon.bottom - icon.top >= 14, message);
};

test('a group without labels has its icon above its short name, whatever the number of rows', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 500);
  for (const n of [1, 2, 3, 4, 9]) {
    await setRows(c, n);
    const all = await groups(c);
    t.true(all.every((g) => g.level === 'compact'));
    t.deepEqual(all[1].names, ['*', 'Alg'], `${n} rows`);
    await checkIcon(t, `${n} rows`);
  }
});

// The scroll buttons that show, and the groups in view, in whole or in part, between them.
const scrollState = (c) => c.execute(() => {
  const [left, right] = [I.rbn_left, I.rbn_right].map((e) => e.offsetWidth > 0);
  const from = left ? I.rbn_left.getBoundingClientRect().right : 0;
  const to = right ? I.rbn_right.getBoundingClientRect().left : window.innerWidth;
  const inView = [...I.rbn.querySelectorAll('.rbn_group')].filter((g) => {
    const r = g.getBoundingClientRect();
    return r.right > from + 2 && r.left < to - 2;
  }).map((g) => g.dataset.name);
  return {
    left, right, first: inView[0], last: inView[inView.length - 1], at: I.rbn_groups.scrollLeft,
  };
});
// Clicks a scroll button and returns the state once the ribbon has stopped.
const scroll = async (c, button) => {
  const before = await scrollState(c);
  await click(c, await c.$(button));
  let last = before;
  await c.waitUntil(async () => {
    const now = await scrollState(c);
    const still = now.at !== before.at && now.at === last.at;
    last = now;
    return still;
  }, { timeout, timeoutMsg: `${button} did not scroll the ribbon` });
  return last;
};

test('a ribbon too narrow for its groups has a button at each end that it can scroll towards', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  const buttons = async () => {
    const { left, right } = await scrollState(c);
    return { left, right };
  };
  t.deepEqual(await buttons(), { left: false, right: false });
  await setWidth(c, 400);
  t.deepEqual(await buttons(), { left: false, right: true });
  await c.execute(() => { I.rbn_groups.scrollLeft = 60; });
  await c.waitUntil(async () => (await buttons()).left, { timeout, timeoutMsg: 'no button on the left' });
  t.deepEqual(await buttons(), { left: true, right: true });
  await c.execute(() => { I.rbn_groups.scrollLeft = 10000; });
  await c.waitUntil(async () => !(await buttons()).right, { timeout, timeoutMsg: 'a button on the right at the end' });
  t.deepEqual(await buttons(), { left: true, right: false });
  await setWidth(c, 1000);
  t.deepEqual(await buttons(), { left: false, right: false });
});

test('a scroll button brings the group at its end to the other end', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 400);
  await c.execute(() => D.ide.wins[0].me.focus());
  let state = await scrollState(c);
  t.is(state.first, 'Arithmetic');
  for (let i = 0; state.right && i < 15; i += 1) {
    const { last } = state;
    state = await scroll(c, '#rbn_right');
    if (state.right) t.is(state.first, last);
  }
  t.is(state.last, 'Dfns & Dops');
  for (let i = 0; state.left && i < 15; i += 1) {
    const { first } = state;
    state = await scroll(c, '#rbn_left');
    if (state.left) t.is(state.last, first);
  }
  t.is(state.at, 0);
  t.true(await c.execute(() => D.ide.wins[0].hasFocus()));
});

test('scrolling the ribbon closes the fold-out', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 400);
  await foldedOut(c, 'Logic');
  await c.execute(() => { I.rbn_groups.scrollLeft = 60; });
  await c.waitUntil(() => folded(c), { timeout, timeoutMsg: 'the fold-out stayed open' });
  t.pass();
});

test('a narrower window shows fewer labels, and every group stays in view', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  const RANK = { full: 0, labelled: 1, compact: 2 };
  const at = async (width) => {
    await setWidth(c, width);
    await settled(c);
    let all;
    await c.waitUntil(async () => {
      all = await groups(c);
      const room = await c.execute(() => window.innerWidth);
      return all.every((g) => g.right <= room);
    }, { timeout, timeoutMsg: `the ribbon does not fit ${width} px` });
    t.is(all.length, 14);
    // Groups lose detail from the right.
    all.slice(1).forEach((g, i) => t.true(
      RANK[g.level] - RANK[all[i].level] >= 0,
      `${g.name} is ${g.level} right of ${all[i].name}, which is ${all[i].level}, at ${width} px`,
    ));
    all.forEach((g) => {
      const compact = g.level === 'compact';
      t.is(g.glyphs.length > 0, !compact, `glyphs of ${g.name} at ${width} px`);
      t.is(g.labels > 0, !compact, `labels of ${g.name} at ${width} px`);
      // An icon and a short name stand for a compact group.
      t.is(g.names.length, compact ? 2 : 1, `${g.name} at ${width} px is named ${g.names}`);
      if (!compact) t.is(g.names[0], g.name);
    });
    return all.filter((g) => g.level !== 'compact').length;
  };
  const wide = await at(1200);
  const narrow = await at(800);
  t.true(wide > narrow, `${wide} groups with labels at 1200 px, ${narrow} at 800 px`);
  t.is(await at(1200), wide, 'the labels come back');
});

test('the ribbon follows the font size, and the panes start right below it', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  const height = () => c.execute(() => I.rbn.offsetHeight);
  const normal = await height();
  t.true(normal >= 80 && normal <= 120, `the ribbon is ${normal} px high`);
  for (let i = 0; i < 4; i += 1) await command(c, 'ZMI');
  await c.waitUntil(async () => await height() > normal, { timeout, timeoutMsg: 'the ribbon did not grow' });
  await settled(c);
  await command(c, 'ZMR');
  await c.waitUntil(async () => await height() === normal, { timeout, timeoutMsg: 'the ribbon did not shrink back' });
  await settled(c);
});

test('glyphs that the interpreter lacks are not offered', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 1000);
  const combinators = () => inFoldOut(c, 'Combinators');
  t.deepEqual(await combinators(), ['⍥', '⍤', '∘', '⍛']);
  await c.execute(() => D.ide.handlers.ReplyGetLanguageBar({
    entries: [...D.lb.order].filter((x) => x !== '⍛').map((x) => (
      { avchar: x, name: x, helptext: (D.lb.tips[x] || ['', ''])[1].split('\n') }
    )),
  }));
  t.deepEqual(await combinators(), ['⍥', '⍤', '∘']);
});

const PHRASES = [
  'Mine',
  '  _  {(+⌿⍵)÷≢⍵}  Average',
  "  _  {⍵,'  '}  Pad",
  '  _  “”  Quoted',
  '  _  ┌  Corner',
];

test('the ribbon follows a change of its description', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await describe(c, 'One', '  _  ⍳  _', 'Func[tion]', '  Left  ⍴  Right', '  _  ⍺  _');
  t.deepEqual((await groups(c)).map((g) => [g.name, g.level, g.glyphs, g.labels]), [
    ['One', 'full', ['⍳'], 0], ['Function', 'full', ['⍴', '⍺'], 2],
  ]);
  await settled(c);
});

test('a stored description that does not follow the syntax leaves the default ribbon', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  const names = async () => (await groups(c)).map((g) => g.name);
  const before = await names();
  await describe(c, 'One', '  _  ⍳  _');
  t.deepEqual(await names(), ['One']);
  await describe(c, 'One', '  ⍳');
  t.deepEqual(await names(), before);
});

test('a phrase is typed as it is, with all its spaces', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await describe(c, ...PHRASES);
  await c.execute(() => D.ide.wins[0].me.focus());
  await choose(c, "{⍵,'  '}", 'Mine');
  await sessionEndsWith(c, " {⍵,'  '}");
  await choose(c, '{(+⌿⍵)÷≢⍵}', 'Mine');
  await sessionEndsWith(c, " {⍵,'  '}{(+⌿⍵)÷≢⍵}");
  t.pass();
});

test('a pair of typographic quotes encloses the selection, and leaves it selected', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await describe(c, ...PHRASES);
  await c.execute(() => {
    const { me } = D.ide.wins[0];
    me.focus();
    me.trigger('test', 'type', { text: "a'b" });
    me.trigger('test', 'cursorLeftSelect');
    me.trigger('test', 'cursorLeftSelect');
  });
  await choose(c, '“”', 'Mine');
  await sessionEndsWith(c, " a“'b”");
  t.deepEqual(await selected(c), ["'b"]);
});

test('a phrase shows all its spaces', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await describe(c, ...PHRASES);
  t.true((await c.execute(() => [...I.rbn.querySelectorAll('.rbn_glyph')].map((e) => e.innerText)))
    .includes("{⍵,'  '}"));
});

test('an item that Ride does not know has no tooltip', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await describe(c, ...PHRASES, '  _  ⍴  Rho');
  const rho = await itemAt(c, '⍴', 'Mine');
  await pointAt(c, rho, 'RHO (⍴)');
  await moveTo(c, await itemAt(c, '┌', 'Mine'));
  await c.waitUntil(() => c.execute(() => I.lb_tip.hidden), {
    timeout, timeoutMsg: 'the tooltip of the item before it stayed',
  });
  // Ten times as long as a tooltip takes to show.
  await c.execute(() => new Promise((done) => { setTimeout(done, 200); }));
  t.true(await c.execute(() => I.lb_tip.hidden));
  await pointAt(c, rho, 'RHO (⍴)');
});

test('a group can have an icon of its own', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 400);
  await describe(c, 'My[ phrases]  ⌀', `  _  (+⌿÷≢)  ${'Average '.repeat(20)}`);
  t.deepEqual((await groups(c)).map((g) => [g.level, g.names]), [['compact', ['⌀', 'My']]]);
});

// The items of the ribbon (rbn) or of the fold-out (rbn_fold): the lines that the label on the
// right takes, whether the text and the label are whole, and where the item is.
const itemsIn = (c, id) => c.execute((bar) => [...I[bar].querySelectorAll('.rbn_item')].map((b) => {
  const [text, label] = [b.querySelector('.rbn_glyph'), b.querySelector('.rbn_label:last-child')];
  const range = document.createRange();
  range.selectNodeContents(label);
  const { top, bottom, height } = b.getBoundingClientRect();
  return {
    text: text.textContent,
    lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size,
    whole: [text, label]
      .every((e) => e.scrollWidth <= e.clientWidth && e.scrollHeight <= height + 1),
    top,
    bottom,
  };
}), id);
const LONG = 'Average with super long explanation lorem ipsum dolor sit amet';

test('a label too long for the window wraps, and its item stays whole', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 400);
  await describe(c, 'Mine', `  _  (+⌿÷≢)  ${LONG}, ${LONG}`, '  _  ⍳  Short');
  await foldedOut(c, 'Mine');
  const [long, short] = await itemsIn(c, 'rbn_fold');
  t.true(long.lines > 1, `the label has ${long.lines} line`);
  t.deepEqual([long.whole, short.whole, short.lines], [true, true, 1]);
  t.true(short.top >= long.bottom - 1, 'the next item is below it');
  t.true(await c.execute(() => {
    const f = I.rbn_fold;
    const { left, right } = f.getBoundingClientRect();
    return left >= 0 && right <= window.innerWidth && f.scrollWidth <= f.clientWidth;
  }), 'the fold-out is in view');
});

test('a long label stays on one line when there is room', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 1200);
  const item = `  _  (+⌿÷≢)  ${LONG}`;
  await describe(c, 'Mine', item);
  t.deepEqual((await itemsIn(c, 'rbn')).map((x) => [x.lines, x.whole]), [[1, true]]);
  // At the right end, where the fold-out has room only further to the left.
  await describe(c, await c.execute(() => D.prf.ribbonItems.getDefault()), 'Mine', item);
  await foldedOut(c, 'Dfns & Dops');
  await foldedOut(c, 'Mine');
  t.deepEqual((await itemsIn(c, 'rbn_fold')).map((x) => [x.lines, x.whole]), [[1, true]]);
});

test('an item is never cut off, on the ribbon or in a fold-out', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 1200);
  await describe(c, 'Mine', `  _  ${'⍳'.repeat(60)}  Long`);
  t.deepEqual((await itemsIn(c, 'rbn')).map((x) => x.whole), [true]);
  await setWidth(c, 400);
  await foldedOut(c, 'Mine');
  t.deepEqual((await itemsIn(c, 'rbn_fold')).map((x) => x.whole), [true]);
  t.true(await c.execute(() => {
    const f = I.rbn_fold;
    f.scrollLeft = 10000;
    const label = f.querySelector('.rbn_label:last-child').getBoundingClientRect();
    return Math.max(label.right, f.getBoundingClientRect().right) <= window.innerWidth;
  }), 'the fold-out scrolls to the end of the item');
});

test('the ribbon has as many rows as the preference allows', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 1200);
  const measure = async (n) => {
    await setRows(c, n);
    return c.execute(() => ({
      height: I.rbn.offsetHeight,
      rows: I.rbn.querySelector('.rbn_group .rbn_column').children.length,
    }));
  };
  const measured = [];
  for (const n of [1, 2, 4, 6]) measured.push(await measure(n));
  const [one, two, four, six] = measured;
  t.deepEqual(measured.map((x) => x.rows), [1, 2, 4, 6]);
  const row = two.height - one.height;
  t.true(row > 10, `a row is ${row} px high`);
  t.true(Math.abs(four.height - two.height - 2 * row) <= 2, `${four.height} px with four rows`);
  t.true(Math.abs(six.height - four.height - 2 * row) <= 2, `${six.height} px with six rows`);
});

test('without rows, a group is its name, with every item in its fold-out', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 1200);
  await setRows(c, 0);
  const all = await groups(c);
  t.is(all.length, 14);
  t.true(all.every((g) => !g.glyphs.length && !g.labels && g.names.length === 1));
  t.is(all[0].names[0], 'Arithmetic');
  t.deepEqual(await inFoldOut(c, 'Sets'), ['∪', '∩', '~', '≠', '(∪~∩)']);
});

test('a stored number of rows that makes no sense leaves the default', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  const height = () => c.execute(() => I.rbn.offsetHeight);
  const normal = await height();
  for (const n of [-1, 2.5, 10, 'many']) {
    await setRows(c, 1);
    t.true(await height() < normal);
    await setRows(c, n);
    t.is(await height(), normal, `${n} rows`);
  }
});

// The rows in the highest column of each group, and those that the ribbon is high.
const rowsShown = (c) => c.execute(() => {
  const height = (e) => e.getBoundingClientRect().height;
  const all = [...I.rbn.querySelectorAll('.rbn_group')].map((g) => [...g.querySelectorAll('.rbn_column')]
    .reduce((n, column) => Math.max(n, column.children.length), 0));
  const [group] = I.rbn.querySelectorAll('.rbn_group');
  const room = height(group) - height(group.querySelector('.rbn_bar'));
  return { groups: all, ribbon: Math.floor(room / height(I.rbn.querySelector('.rbn_item'))) };
});

test('a ribbon is no higher than its largest group', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 500);
  await setRows(c, 9);
  // Two columns of these would not fit.
  const wide = 'x'.repeat(45);
  await describe(c, 'Mine', `  _  ⍳  ${wide}`, `  _  ⍴  ${wide}`, `  _  ⍺  ${wide}`);
  t.deepEqual((await groups(c)).map((g) => g.level), ['full']);
  t.deepEqual(await rowsShown(c), { groups: [3], ribbon: 3 });
  await settled(c);
});

test('a ribbon that shows all its items gets lower where there is room for more columns', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setRows(c, 9);
  const items = (n) => Array(n).fill('  _  ⍳  Index of something');
  await describe(c, 'Six', ...items(6), 'Four', ...items(4), 'Two', ...items(2));
  // In columns of 6, 4, 3, 2 and 1 rows, the groups have this many columns together.
  const column = await c.execute(() => I.rbn.querySelector('.rbn_item').getBoundingClientRect().width);
  for (const [columns, rows] of [[3, 6], [4, 4], [5, 3], [6, 2], [12, 1]]) {
    await setWidth(c, Math.ceil(columns * column) + 30);
    await settled(c);
    t.deepEqual((await groups(c)).map((g) => [g.level, g.glyphs.length]), [['full', 6], ['full', 4], ['full', 2]]);
    const { groups: used, ribbon } = await rowsShown(c);
    t.deepEqual([Math.max(...used), ribbon], [rows, rows], `room for ${columns} columns`);
  }
});

// A window has room for exactly n lines, give or take a pixel.
const showsLines = async (c, n, id = 0, ms = timeout) => {
  let lines;
  await c.waitUntil(async () => {
    lines = await c.execute((w) => {
      const { me } = D.ide.wins[w];
      return [
        me.getDomNode().parentElement.clientHeight,
        me.getOption(monaco.editor.EditorOption.lineHeight),
      ];
    }, id);
    return Math.abs(lines[0] - n * lines[1]) <= 1;
  }, { timeout: ms, timeoutMsg: `there is not room for ${n} lines` }).catch((e) => {
    throw new Error(`${e.message}: ${lines[0]} px, with lines of ${lines[1]} px`);
  });
};
// The groups whose name is not in view, whole, at the bottom of the ribbon.
const namesOut = (c) => c.execute(() => {
  const r = I.rbn.getBoundingClientRect();
  return [...I.rbn.querySelectorAll('.rbn_group')].filter((g) => {
    const b = g.querySelector('.rbn_bar').getBoundingClientRect();
    return b.top < r.top || b.bottom > r.bottom || r.bottom - b.bottom > 4;
  }).map((g) => g.dataset.name);
});
const isInView = (c, text, name) => c.execute((glyph, group) => {
  const g = [...I.rbn.querySelectorAll('.rbn_group')].find((x) => x.dataset.name === group);
  const item = [...g.querySelectorAll('.rbn_item')].find((x) => x.dataset.text === glyph).getBoundingClientRect();
  return item.top >= I.rbn.getBoundingClientRect().top - 1
    && item.bottom <= g.querySelector('.rbn_bar').getBoundingClientRect().top + 1;
}, text, name);
const isHigher = (c) => c.execute(() => I.rbn_groups.scrollHeight > I.rbn_groups.clientHeight + 1);

test('a low window keeps two lines of the Session, whatever the font size', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setRows(c, 9);
  const height = () => c.execute(() => I.rbn.offsetHeight);
  await setWidth(c, 1200);
  const whole = await height();
  await setWidth(c, 1200, 230);
  await showsLines(c, 2);
  t.true(await height() < whole);
  await setWidth(c, 500, 170);
  await showsLines(c, 2);
  for (let i = 0; i < 2; i += 1) await command(c, 'ZMI');
  await showsLines(c, 2);
  await command(c, 'ZMR');
  await showsLines(c, 2);
  await setWidth(c, 1200);
  await c.waitUntil(async () => await height() === whole, { timeout, timeoutMsg: 'the ribbon did not get its height back' });
});

test('a low window shows a result of one line and the next input line', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setRows(c, 9);
  await c.execute(() => D.ide.wins[0].me.focus());
  const lines = () => c.execute(() => {
    const { me } = D.ide.wins[0];
    const lh = me.getOption(monaco.editor.EditorOption.lineHeight);
    const top = me.getScrollTop();
    const { height } = me.getLayoutInfo();
    return me.getModel().getLinesContent().filter((_, i) => {
      const y = me.getTopForLineNumber(i + 1) - top;
      return y >= -1 && y + lh <= height + 1;
    });
  });
  const shows = (...expected) => c.waitUntil(async () => (await lines()).join('\n') === expected.join('\n'), {
    timeout, timeoutMsg: `the Session does not show ${expected}`,
  }).catch(async (e) => { throw new Error(`${e.message}, but ${JSON.stringify(await lines())}`); });
  // In the narrow window the text at the start of the Session is too wide for it.
  for (const [width, height] of [[1200, 230], [300, 170]]) {
    await setWidth(c, width, height);
    await showsLines(c, 2);
    await keys(c, `${width}+2`);
    await keys(c, Key.Enter);
    await shows(`${width + 2}`, ' '.repeat(6));
    await keys(c, '3+4');
    await shows(`${width + 2}`, `${' '.repeat(6)}3+4`);
    await keys(c, Key.Enter);
    await shows('7', ' '.repeat(6));
  }
  t.pass();
});

test('a ribbon too high for its window scrolls, and the names of its groups stay', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setRows(c, 9);
  await setWidth(c, 1200, 230);
  await showsLines(c, 2);
  t.true(await isHigher(c));
  const [first, last] = await c.execute(() => {
    const [g] = I.rbn.querySelectorAll('.rbn_group');
    const b = [...g.querySelector('.rbn_column').children].map((x) => x.dataset.text);
    return [b[0], b[8]];
  });
  t.deepEqual([await isInView(c, first, 'Arithmetic'), await isInView(c, last, 'Arithmetic')], [true, false]);
  t.deepEqual(await namesOut(c), []);
  await c.execute(() => { I.rbn_groups.scrollTop = 1000; });
  t.deepEqual([await isInView(c, first, 'Arithmetic'), await isInView(c, last, 'Arithmetic')], [false, true]);
  t.deepEqual(await namesOut(c), []);
});

// The desktop driver has no wheel input.
(target === 'zf' ? test : test.skip)('the wheel scrolls a ribbon too high for its window up and down', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setRows(c, 9);
  await setWidth(c, 1200, 230);
  await showsLines(c, 2);
  await c.page.mouse.move(100, 60);
  await c.page.mouse.wheel(0, 40);
  await c.waitUntil(() => c.execute(() => I.rbn_groups.scrollTop > 0), {
    timeout, timeoutMsg: 'the wheel did not scroll the ribbon',
  });
  t.is(await c.execute(() => I.rbn_groups.scrollLeft), 0);
});

test('groups without labels get lower in a low window, and need not scroll', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setRows(c, 9);
  await setWidth(c, 500, 170);
  await showsLines(c, 2);
  t.true((await groups(c)).every((g) => g.level === 'compact'));
  t.false(await isHigher(c));
  await checkIcon(t, '170 px');
});

test('the button at the right end leaves the scroll bar free', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setRows(c, 9);
  await setWidth(c, 400, 118);
  await showsLines(c, 2);
  t.true(await isHigher(c));
  const [button, room] = await c.execute(() => [
    I.rbn_right.getBoundingClientRect().right, I.rbn_groups.clientWidth,
  ]);
  t.true(Math.abs(button - room) <= 1, `the button ends at ${button} px, and the scroll bar starts at ${room} px`);
});

// Has the interpreter name another version of itself. With apiVersion 0 no log is asked for.
const identify = (c, version) => c.execute((v) => D.ide.handlers.Identify({
  ...D.remoteIdentification, version: v, apiVersion: 0,
}), version);

test('array notation is not offered before Dyalog 20.0', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 1000);
  const values = () => inFoldOut(c, 'Values');
  t.deepEqual(await values(), ['←', '¯', '⍬', '⍕', '⌷', "''", '[⋄]', '(⋄)', '(:)']);
  await identify(c, '19.0.50027');
  t.deepEqual(await values(), ['←', '¯', '⍬', '⍕', '⌷', "''"]);
});

test('the tooltip of brackets does not mention array notation before Dyalog 20.0', async (t) => {
  const c = t.context.app.client;
  await useRibbon(c);
  await setWidth(c, 1000);
  await identify(c, '19.0.50027');
  await foldedOut(c, 'Iteration');
  await pointAt(c, await itemAt(c, '[]'), 'BRACKETS ([;] [])');
  t.false((await c.execute(() => I.lb_tip_text.textContent)).includes('⋄'));
});

// Opens a floating editor, and returns the handle of its window, which is then the current one.
const floatingEditor = async (c) => {
  const main = await c.getWindowHandle();
  await c.execute(() => {
    D.prf.floating(1);
    D.send('Edit', {
      win: 0, text: 'ribbonFixture', pos: 0, unsaved: {},
    });
  });
  let floating;
  await c.waitUntil(async () => {
    for (const handle of (await c.getWindowHandles()).filter((h) => h !== main)) {
      await c.switchToWindow(handle);
      if (await c.execute(() => typeof D !== 'undefined' && !!D.ide && !!D.ide.floating
        && Object.values(D.ide.wins).some((w) => w.name === 'ribbonFixture'))) {
        floating = handle;
        return true;
      }
    }
    return false;
  }, { timeout, timeoutMsg: 'the floating editor did not open' });
  return floating;
};

tauriOnly(test, 'floating windows')('the ribbon of a floating editor follows the version of the interpreter', async (t) => {
  const c = t.context.app.client;
  const main = await c.getWindowHandle();
  await useRibbon(c);
  await identify(c, '19.0.50027');
  const floating = await floatingEditor(c);
  const arrays = (n) => c.waitUntil(async () => await c.execute(() => ['[⋄]', '(⋄)', '(:)']
    .filter((x) => [...I.rbn.querySelectorAll('.rbn_item')].some((b) => b.dataset.text === x)).length) === n, {
    timeout, timeoutMsg: `the floating ribbon does not have ${n} items of array notation`,
  });
  await arrays(0);
  await c.switchToWindow(main);
  await identify(c, '21.0.55109');
  await c.switchToWindow(floating);
  await arrays(3);
  await c.switchToWindow(main);
  t.pass();
});

tauriOnly(test, 'floating windows')('a low window of a floating editor keeps two of its lines', async (t) => {
  const c = t.context.app.client;
  const main = await c.getWindowHandle();
  await useRibbon(c);
  await setRows(c, 9);
  await c.switchToWindow(await floatingEditor(c));
  const id = await c.execute(() => Object.keys(D.ide.wins)[0]);
  // A size that is set while the window is opening can be lost.
  await c.waitUntil(async () => {
    await c.setWindowRect(null, null, 900, 260);
    return showsLines(c, 2, id, 1500).then(() => true, () => false);
  }, { timeout: 3 * timeout, timeoutMsg: 'the low window does not have two lines of the editor' });
  await c.switchToWindow(main);
  t.pass();
});

tauriOnly(test, 'floating windows')('the ribbon of a floating editor follows its description', async (t) => {
  const c = t.context.app.client;
  const main = await c.getWindowHandle();
  await useRibbon(c);
  const floating = await floatingEditor(c);
  await c.switchToWindow(main);
  await describe(c, 'Mine', '  _  ⍳  Index');
  await c.switchToWindow(floating);
  await c.waitUntil(async () => (await groups(c)).map((g) => g.name).join() === 'Mine', {
    timeout, timeoutMsg: 'the floating ribbon did not follow the description',
  });
  await c.switchToWindow(main);
  t.pass();
});
