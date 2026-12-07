// The dialog helper window (dialog.html) and the New item command that uses
// it for the name and the kind. The window sizes itself to its content while hidden, so these
// tests check what the user sees once it is shown, not only that a reply
// arrives.
const test = require('ava');
const { tfw } = require('./_utils');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'helper windows');

tfw.init({ src: 'se', interpreter: true });

async function dialogWindow(c) {
  await c.waitUntil(
    () => c.execute(() => !!(D.dlg_bw && D.dlg_bw.socket)),
    { timeout: 15000, timeoutMsg: 'Dialog helper did not connect' },
  );
  return c.execute(() => D.dlg_bw.win.label);
}

async function dialogLayout(c) {
  return c.execute(async () => {
    const w = window.__TAURI__.window.getCurrentWindow();
    const inner = (await w.innerSize()).toLogical(await w.scaleFactor());
    const rect = (node) => {
      const r = node.getBoundingClientRect();
      return {
        x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom,
      };
    };
    const content = document.getElementById('gd_content');
    return {
      visible: await w.isVisible(),
      windowWidth: inner.width,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      dialog: rect(document.getElementById('gd')),
      text: content.innerText.trim(),
      textBox: rect(content),
      input: rect(content.querySelector('input')),
      buttons: [...document.querySelectorAll('#gd_btns button')].map((b) => ({ label: b.textContent, ...rect(b) })),
    };
  });
}

// Waits until the dialog is shown with the given text and its layout stops
// changing, then checks that every part of it is visible inside the window.
async function expectLaidOut(t, c, text) {
  let layout;
  let previous;
  let since;
  await c.waitUntil(async () => {
    layout = await dialogLayout(c);
    const s = JSON.stringify(layout);
    if (s !== previous) { previous = s; since = Date.now(); }
    return layout.visible && layout.text.includes(text) && Date.now() - since >= 400;
  }, { timeout: 10000, interval: 100, timeoutMsg: `Dialog with "${text}" was not shown` });
  t.true(layout.viewportWidth >= 300, `dialog page is ${layout.viewportWidth}px wide`);
  t.true(Math.abs(layout.viewportWidth - layout.windowWidth) <= 2, 'dialog page fills the window width');
  t.true(Math.abs(layout.dialog.width - layout.viewportWidth) <= 2, 'dialog fills the page width');
  t.true(layout.dialog.bottom <= layout.viewportHeight + 2, 'dialog is not cut off at the bottom');
  t.true(layout.viewportHeight - layout.dialog.bottom <= 40, 'window height fits the dialog');
  for (const [name, r] of [['text', layout.textBox], ['input', layout.input], ...layout.buttons.map((b) => [b.label, b])]) {
    t.true(
      r.width > 20 && r.height > 10 && r.x >= -1 && r.y >= -1
        && r.right <= layout.viewportWidth + 1 && r.bottom <= layout.viewportHeight + 1,
      `${name} is visible inside the dialog: ${JSON.stringify(r)}`,
    );
  }
  t.deepEqual(layout.buttons.map((b) => b.label.toUpperCase()), ['OK', 'CANCEL']);
  return layout;
}

tauriTest('string dialog is laid out across its window, first and reused', async (t) => {
  const c = t.context.app.client;
  const main = await c.getWindowHandle();
  await c.execute(() => {
    window.dialogReplies = [];
    const { send } = D;
    D.send = (name, data) => {
      if (name === 'ReplyStringDialog') { window.dialogReplies.push(data); return undefined; }
      return send(name, data);
    };
    D.ide.handlers.StringDialog({
      title: 'Short', text: 'Name:', initialValue: '', defaultValue: null, token: 15101,
    });
  });
  const dialog = await dialogWindow(c);
  await c.switchToWindow(dialog);
  const first = await expectLaidOut(t, c, 'Name:');
  await c.execute(() => document.querySelector('#gd_btns button').click());
  await c.switchToWindow(main);
  await c.waitUntil(() => c.execute(() => window.dialogReplies.length === 1), { timeout: 10000 });

  const long = 'A longer prompt that wraps onto several lines inside the dialog, '
    + 'so the reused window has to grow to show the input and the buttons below it.';
  await c.execute((text) => D.ide.handlers.StringDialog({
    title: 'Long', text, initialValue: '', defaultValue: null, token: 15102,
  }), long);
  await c.switchToWindow(dialog);
  const second = await expectLaidOut(t, c, 'A longer prompt');
  t.true(second.viewportHeight > first.viewportHeight, 'reused dialog grows for longer text');
  await c.execute(() => document.querySelectorAll('#gd_btns button')[1].click());
  await c.switchToWindow(main);
  await c.waitUntil(() => c.execute(() => window.dialogReplies.length === 2), { timeout: 10000 });
  t.deepEqual(await c.execute(() => window.dialogReplies), [
    { token: 15101, value: '' },
    { token: 15102, value: null },
  ]);
});

async function kindLayout(c) {
  return c.execute(async () => {
    const w = window.__TAURI__.window.getCurrentWindow();
    const rect = (node) => {
      const r = node.getBoundingClientRect();
      return {
        label: node.textContent.trim(),
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        right: r.right,
        bottom: r.bottom,
      };
    };
    const shown = (node) => !node.hidden && node.getClientRects().length > 0;
    const footer = document.getElementById('gd_footer');
    return {
      visible: await w.isVisible(),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      text: document.getElementById('gd_content').innerText.trim(),
      pageText: document.body.innerText,
      kinds: [...document.querySelectorAll('#gd_btns button.task')].map(rect),
      footer: [...document.querySelectorAll('#gd_footer_btns button')].map(rect),
      checkbox: shown(document.getElementById('gd_footer_qn')) || shown(document.getElementById('gd_footer_qn_lbl')),
      footerShown: shown(footer),
    };
  });
}

tauriTest('New item asks for a name and a kind and opens the editor on the new item', async (t) => {
  const c = t.context.app.client;
  const main = await c.getWindowHandle();
  const kinds = ['Function/Operator', 'Character vector', 'Vector of character vectors',
    'Character matrix', 'Array notation', 'Namespace', 'Class'];
  await c.execute(() => D.commands.NWI());
  const dialog = await dialogWindow(c);
  await c.switchToWindow(dialog);
  const layout = await expectLaidOut(t, c, 'Name:');
  t.is(await c.execute(() => document.title), 'New item');
  t.true(layout.input.width > layout.viewportWidth / 2, 'name field spans the dialog');
  await c.execute(() => {
    const input = document.querySelector('#gd_content input');
    input.value = 'newItemProbe';
    document.querySelector('#gd_btns button').click();
  });
  // The kind is chosen in the same dialog window: a column of buttons, not
  // one wide row.
  let kind;
  let previous;
  let since;
  await c.waitUntil(async () => {
    kind = await kindLayout(c);
    const s = JSON.stringify(kind);
    if (s !== previous) { previous = s; since = Date.now(); }
    return kind.visible && kind.text === 'Kind of newItemProbe:' && Date.now() - since >= 400;
  }, { timeout: 10000, interval: 100, timeoutMsg: 'New item did not ask for the kind' });
  t.deepEqual(kind.kinds.map((b) => b.label), kinds);
  t.deepEqual(kind.footer.map((b) => b.label), ['Cancel']);
  t.false(kind.checkbox, 'no remember-this-answer box');
  t.false(kind.pageText.includes('undefined'), 'no undefined text');
  t.true(kind.viewportWidth <= 500, `kind dialog stays narrow: ${kind.viewportWidth}px`);
  for (const [i, b] of kind.kinds.entries()) {
    t.true(b.width > kind.viewportWidth / 2, `${b.label} spans the dialog`);
    t.true(b.x >= -1 && b.right <= kind.viewportWidth + 1 && b.bottom <= kind.viewportHeight + 1, `${b.label} is inside the dialog`);
    if (i) t.true(b.y >= kind.kinds[i - 1].bottom, `${b.label} is below ${kind.kinds[i - 1].label}`);
  }
  const [cancel] = kind.footer;
  t.true(cancel.bottom <= kind.viewportHeight + 1 && cancel.right <= kind.viewportWidth + 1, 'Cancel is inside the dialog');
  await c.execute(() => document.querySelector('#gd_btns button.task').click());
  await c.switchToWindow(main);
  await c.waitUntil(
    () => c.execute(() => Object.values(D.ide.wins).some((w) => w !== D.ide.wins[0] && w.name === 'newItemProbe')),
    { timeout: 10000, timeoutMsg: 'New item did not open an editor on newItemProbe' },
  );
});

// Under native Wayland GTK reports window positions as (0, 0) and ignores moves, so the
// compositor, not Tauride, places the dialog.
const nativeWayland = process.platform === 'linux' && !!process.env.WAYLAND_DISPLAY
  && process.env.GDK_BACKEND !== 'x11';

// Content bounds, in logical pixels, of the window this page is in, whether it is shown, or
// null where window positions cannot be read.
const contentBounds = async () => {
  const w = window.__TAURI__.window.getCurrentWindow();
  try {
    const f = await w.scaleFactor();
    const p = (await w.innerPosition()).toLogical(f);
    const s = (await w.innerSize()).toLogical(f);
    return {
      x: p.x, y: p.y, width: s.width, height: s.height, visible: await w.isVisible(),
    };
  } catch {
    return null;
  }
};

tauriTest('string dialog opens centred over its session window', async (t) => {
  const c = t.context.app.client;
  const main = await c.getWindowHandle();
  const owner = await c.execute(contentBounds);
  if (!owner || nativeWayland) {
    t.pass('the compositor places windows here');
    return;
  }
  await c.execute(() => {
    D.send = () => undefined;
    D.ide.handlers.StringDialog({
      title: 'Centred', text: 'Name:', initialValue: '', defaultValue: null, token: 15103,
    });
  });
  await c.switchToWindow(await dialogWindow(c));
  const centre = (r) => [r.x + r.width / 2, r.y + r.height / 2];
  const [ox, oy] = centre(owner);
  // On Linux the dialog moves after it is shown, and an X11 move is asynchronous.
  let dialog;
  const centred = () => {
    const [dx, dy] = centre(dialog);
    return Math.abs(dx - ox) <= 2 && Math.abs(dy - oy) <= 2;
  };
  await c.waitUntil(async () => {
    dialog = await c.execute(contentBounds);
    return dialog && dialog.visible && centred();
  }, { timeout: 10000 }).catch(() => {});
  t.true(
    !!dialog && dialog.visible && centred(),
    `dialog ${JSON.stringify(dialog)} is shown centred over ${JSON.stringify(owner)}`,
  );
  await c.execute(() => document.querySelectorAll('#gd_btns button')[1].click());
  await c.switchToWindow(main);
});
