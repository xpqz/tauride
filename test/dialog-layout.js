// The string dialog helper window (dialog.html) and the New item command that
// uses it. The window sizes itself to its content while hidden, so these
// tests check what the user sees once it is shown, not only that a reply
// arrives.
const test = require('ava');
const { tfw } = require('./_utils');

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

test('string dialog is laid out across its window, first and reused', async (t) => {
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

test('New item asks for a name and a kind and opens the editor on the new item', async (t) => {
  const c = t.context.app.client;
  const main = await c.getWindowHandle();
  // The kind is chosen in a native message box, which the test answers.
  await c.execute(() => {
    window.kindRequests = [];
    D.el.dialog.showMessageBox = async (owner, options) => {
      window.kindRequests.push(options);
      return { response: options.buttons.indexOf('Function/Operator') };
    };
    D.commands.NWI();
  });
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
  await c.switchToWindow(main);
  await c.waitUntil(
    () => c.execute(() => window.kindRequests.length === 1),
    { timeout: 10000, timeoutMsg: 'New item did not ask for the kind' },
  );
  const request = await c.execute(() => window.kindRequests[0]);
  t.is(request.message, 'Kind of newItemProbe:');
  t.is(request.buttons[request.cancelId], 'Cancel');
  await c.waitUntil(
    () => c.execute(() => Object.values(D.ide.wins).some((w) => w !== D.ide.wins[0] && w.name === 'newItemProbe')),
    { timeout: 10000, timeoutMsg: 'New item did not open an editor on newItemProbe' },
  );
});
