const test = require('ava');
const {
  tfw, keys, pointAt, click,
} = require('./_utils');
const { tauriOnly } = require('./_target');

// The type of the item in an editor, and whether it is new, on the tab of the editor.
// tests-node/ed-type.js covers the types that are not here.
tfw.init({ src: 'se', interpreter: true, prefs: { sqp: '0' } });

const timeout = 10000;
const ready = (c) => c.waitUntil(() => c.execute(
  () => D.ide.promptReceived && D.ide.promptType === 1 && !D.ide.inputOperation
    && !D.ide.pending.length && D.ide.quiescent() && !D.ide.silex.running(),
), { timeout, timeoutMsg: 'the Session is not at a prompt' });
const run = async (c, text) => {
  await ready(c);
  await c.execute((s) => D.ide.exec([`      ${s}`], 0), text);
};
// The titles of the tabs, but for the Session's, and what the button of each shows.
const tabs = (c) => c.execute(() => [...document.querySelectorAll('.lm_tab')]
  .map((tab) => {
    const marks = ['::before', '::after']
      .map((x) => getComputedStyle(tab.querySelector('.lm_close_tab'), x))
      .filter(({ content }) => content !== 'none')
      .map(({ content, fontFamily }) => (/^"?codicon"?$/.test(fontFamily)
        && {
          '"\uea76"': 'cross', '"\uecee"': 'small cross', '"\uebb4"': 'disc', '"\uecd1"': 'star',
        }[content]) || content);
    return [tab.querySelector('.lm_title').textContent, marks.join(' with ')];
  }).filter(([title]) => title !== 'Session'));
const show = async (t, expected, message) => {
  const c = t.context.app.client;
  const want = JSON.stringify(expected);
  await c.waitUntil(async () => JSON.stringify(await tabs(c)) === want, { timeout: 5000 })
    .catch(() => {}); // the assertion shows what is there
  t.deepEqual(await tabs(c), expected, message);
};
const editor = (c, name) => c.waitUntil(
  () => c.execute((x) => Object.values(D.ide.wins).some((w) => w.name === x && !w.tc
    && w.oText != null && w.container) && D.ide.quiescent(), name),
  { timeout, timeoutMsg: `${name} is not in an editor` },
);
const open = async (c, what, name = what) => {
  await run(c, `)ED ${what}`);
  await editor(c, name);
  await ready(c);
};
const close = async (c) => {
  await c.execute(() => {
    const { id } = Object.values(D.ide.wins).find((w) => w.id);
    D.send('CloseWindow', { win: id });
  });
  await c.waitUntil(
    () => c.execute(() => !Object.values(D.ide.wins).some((w) => w.id)),
    { timeout, timeoutMsg: 'the editor is still open' },
  );
};
const command = (c, name) => c.execute((x) => {
  const w = Object.values(D.ide.wins).find((e) => e.id);
  w.focus();
  D.commands[x](w.me);
}, name);
const nameClass = async (c, name) => {
  await ready(c);
  return c.execute((x) => D.silex(`⍕⎕NC'${x}'`).then((y) => `${y}`.trim()), name);
};
const type = async (c, text) => {
  await c.execute(() => Object.values(D.ide.wins).find((w) => w.id).focus());
  await c.waitUntil(
    () => c.execute(() => Object.values(D.ide.wins).find((w) => w.id).me.hasTextFocus()),
    { timeout, timeoutMsg: 'the editor did not get the keyboard' },
  );
  await keys(c, text);
  await c.waitUntil(
    () => c.execute((x) => {
      const { me } = Object.values(D.ide.wins).find((w) => w.id);
      return me.getValue().includes(x);
    }, text),
    { timeout, timeoutMsg: `${text} was not typed` },
  );
};

test('the tab of an editor starts with the glyph of its type', async (t) => {
  const c = t.context.app.client;
  await run(c, "⎕FX 'fn' '1' ⋄ cv←'abc' ⋄ vv←'ab' 'cde' ⋄ cm←2 2⍴'abcd' ⋄ nv←1 2 3");
  await run(c, "{}⎕FIX ':Namespace ns' 'a←1' ':EndNamespace' ⋄ {}⎕FIX ':Class cl' ':Field a' ':EndClass'");
  for (const [name, title] of [
    ['fn', '∇ fn'], ['cv', '→ cv'], ['vv', '∊ vv'], ['cm', '- cm'], ['nv', 'nv'], ['ns', '⍟ ns'], ['cl', '○ cl'],
  ]) {
    await open(c, name);
    await show(t, [[title, 'cross']]);
    await close(c);
  }
});

test('an item that cannot be edited has no glyph', async (t) => {
  const c = t.context.app.client;
  await run(c, "nest←⍳2 3 ⋄ mix←'abc' 6 ⋄ s←'a' ⋄ dv←+/");
  for (const name of ['nest', 'mix', 's', 'dv']) {
    await open(c, name);
    await show(t, [[name, 'cross']]);
    await close(c);
  }
});

test('the tooltip of the tab says in words what the item is', async (t) => {
  const c = t.context.app.client;
  const tip = async (expected) => {
    const title = () => c.execute(() => [...document.querySelectorAll('.lm_tab')]
      .find((x) => x.querySelector('.lm_title').textContent !== 'Session').title);
    await c.waitUntil(async () => await title() === expected, { timeout: 5000 }).catch(() => {});
    t.is(await title(), expected);
  };
  await run(c, 'nest←⍳2 3');
  await open(c, 'nest');
  await tip('nest: nested array, read-only');
  await close(c);
  await open(c, '→v', 'v');
  await tip('v: new character vector');
  await type(c, 'abc');
  await tip('v: new character vector, modified');
  await command(c, 'FX');
  await tip('v: character vector');
});

test('FX creates a new item without changes', async (t) => {
  const c = t.context.app.client;
  await open(c, '→v', 'v');
  await command(c, 'FX');
  await show(t, [['→ v', 'cross']]);
  t.is(await nameClass(c, 'v'), '2');
});

test('FX creates a new item of another namespace, although the name exists in this one', async (t) => {
  const c = t.context.app.client;
  await run(c, "v←1 ⋄ ns←⎕NS''");
  await open(c, '→ns.v', 'v');
  await command(c, 'FX');
  t.is(await nameClass(c, 'ns.v'), '2');
});

// The interpreter ends if it has to switch an array that it does not have yet.
const isAlive = async (c) => {
  await ready(c);
  return c.execute(() => D.silex("'yes'"));
};
const arrayNotation = async (c) => click(c, await c.$('.ride_win.variable .tb_EDA'));
const message = (c) => c.execute(() => document.querySelector('.monaco-editor-overlaymessage')?.textContent.trim());
for (const [name, ask] of [
  ['the button for array notation', (c) => arrayNotation(c)],
  ['Edit', (c) => command(c, 'ED')],
]) {
  test(`${name} asks to save a new array first`, async (t) => {
    const c = t.context.app.client;
    for (const glyph of '→∊-') {
      await open(c, `${glyph}x`, 'x');
      await ask(c);
      await c.waitUntil(async () => !!await message(c), { timeout: 5000 }).catch(() => {});
      t.is(await message(c), 'New item (save first)', glyph);
      t.is(`${await isAlive(c)}`, 'yes');
      await close(c);
    }
  });
}

test('Edit at the start of a line that begins with a name asks to save a new array first', async (t) => {
  const c = t.context.app.client;
  await open(c, '→x', 'x');
  await type(c, 'other');
  await c.execute(() => D.ide.focusedWin.me.setPosition({ lineNumber: 1, column: 1 }));
  await command(c, 'ED');
  await c.waitUntil(async () => !!await message(c), { timeout: 5000 }).catch(() => {});
  t.is(await message(c), 'New item (save first)');
  t.is(`${await isAlive(c)}`, 'yes');
});

test('a new array switches to array notation when it is saved', async (t) => {
  const c = t.context.app.client;
  for (const glyph of '→∊-') {
    await open(c, `${glyph}y`, 'y');
    await command(c, 'FX');
    await show(t, [[`${glyph} y`, 'cross']]);
    await arrayNotation(c);
    await show(t, [['⋄ y', 'cross']]);
    await close(c);
    await run(c, ')ERASE y');
  }
});

test('Edit on a name in a new array opens that name', async (t) => {
  const c = t.context.app.client;
  await open(c, '→x', 'x');
  await type(c, 'other');
  await command(c, 'ED');
  await editor(c, 'other');
  t.is(`${await isAlive(c)}`, 'yes');
});

// Their text is that of a new item, and saving it makes a 1 0⍴'' or a ,⊂'' of them.
const EMPTY = ["0 3⍴''", "0⍴⊂''"];
const isKept = async (c) => {
  await ready(c);
  return `${await c.execute(() => D.silex('⍕v≡w'))}`.trim();
};
test('an empty array keeps its shape when it switches to array notation', async (t) => {
  const c = t.context.app.client;
  for (const value of EMPTY) {
    await run(c, `v←${value} ⋄ w←v`);
    await open(c, 'v');
    await arrayNotation(c);
    await show(t, [['⋄ v', 'cross']]);
    t.is(await isKept(c), '1', value);
    await close(c);
  }
});

test('FX without changes keeps the shape of an empty array', async (t) => {
  const c = t.context.app.client;
  for (const value of EMPTY) {
    await run(c, `v←${value} ⋄ w←v`);
    await open(c, 'v');
    await command(c, 'FX');
    t.is(await isKept(c), '1', value);
    await close(c);
  }
});

test('a new item of another namespace has a star, although the name has a value in this one', async (t) => {
  const c = t.context.app.client;
  await run(c, "v←1 ⋄ ns←⎕NS''");
  await open(c, '→ns.v', 'v');
  await show(t, [['→ v', 'star']]);
});

test('EP closes a new item without changes, and does not create it', async (t) => {
  const c = t.context.app.client;
  await open(c, '→v', 'v');
  await command(c, 'EP');
  await c.waitUntil(
    () => c.execute(() => !Object.values(D.ide.wins).some((w) => w.id)),
    { timeout, timeoutMsg: 'the editor is still open' },
  );
  t.is(await nameClass(c, 'v'), '0');
});

test('the glyph follows the switch to array notation and back', async (t) => {
  const c = t.context.app.client;
  await run(c, "vv←'ab' 'cde'");
  await open(c, 'vv');
  await show(t, [['∊ vv', 'cross']]);
  await c.execute(() => D.send('ShowAsArrayNotation', { win: Object.values(D.ide.wins).find((w) => w.id).id }));
  await show(t, [['⋄ vv', 'cross']]);
});

test('a new item has a star on its tab until it is saved, and a disc after the next change', async (t) => {
  const c = t.context.app.client;
  await open(c, '→v', 'v');
  await show(t, [['→ v', 'star']], 'new');
  await type(c, 'abc');
  await show(t, [['→ v', 'star']], 'changed');
  await command(c, 'FX');
  await show(t, [['→ v', 'cross']], 'saved');
  await type(c, 'd');
  await show(t, [['→ v', 'disc']], 'changed again');
});

test('a new item of each type has a star', async (t) => {
  const c = t.context.app.client;
  for (const glyph of '∇→∊-⋄⍟○∘') {
    await open(c, `${glyph}x`, 'x');
    await show(t, [[`${glyph} x`, 'star']]);
    await close(c);
  }
});

test('an item that exists has no star, although it is empty', async (t) => {
  const c = t.context.app.client;
  await run(c, "v←'' ⋄ ⎕FX ,⊂'f' ⋄ {}⎕FIX ':Namespace n' ':EndNamespace'");
  for (const [name, title] of [['v', '→ v'], ['f', '∇ f'], ['n', '⍟ n']]) {
    await open(c, name);
    await show(t, [[title, 'cross']]);
    await close(c);
  }
});

test('pointing at the star shows a cross over it', async (t) => {
  const c = t.context.app.client;
  await open(c, 'foo');
  await show(t, [['∇ foo', 'star']]);
  await pointAt(c, '.lm_close_tab.new');
  await show(t, [['∇ foo', 'star with small cross']]);
});

test('a tracer has no glyph', async (t) => {
  const c = t.context.app.client;
  await run(c, "⎕FX 'foo' '∘'");
  await run(c, 'foo');
  await c.waitUntil(
    () => c.execute(() => Object.values(D.ide.wins).some((w) => w.tc && w.oText != null)),
    { timeout, timeoutMsg: 'no tracer opened' },
  );
  await show(t, [['foo', 'cross']]);
});

tauriOnly(test, 'window title')('the title of a floating editor has the glyph, the name, and a star or a disc', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => { D.prf.floating(1); });
  const main = await c.getWindowHandle();
  await run(c, ')ED ∊v');
  await c.waitUntil(async () => {
    for (const handle of (await c.getWindowHandles()).filter((h) => h !== main)) {
      await c.switchToWindow(handle);
      if (await c.execute(() => typeof D !== 'undefined' && !!D.ide && Object.values(D.ide.wins)
        .some((w) => w.name === 'v' && w.container && w.oText != null))) return true;
    }
    return false;
  }, { timeout, timeoutMsg: 'no floating editor opened' });
  const titled = async (start) => {
    await c.waitUntil(() => c.execute((x) => document.title.startsWith(`${x} - `), start), { timeout: 5000 })
      .catch(() => {}); // the assertion shows what is there
    t.is((await c.execute(() => document.title)).split(' - ')[0], start);
  };
  await titled('∊ v ✦');
  await c.execute(() => { D.ide.wins[Object.keys(D.ide.wins)[0]].me.getModel().setValue('abc'); });
  await titled('∊ v ✦');
  await command(c, 'FX');
  await titled('∊ v');
  await c.execute(() => { D.ide.wins[Object.keys(D.ide.wins)[0]].me.getModel().setValue('def'); });
  await titled('∊ v ⬤');
  t.deepEqual(await tabs(c), [['∊ v', 'disc']]);
});
