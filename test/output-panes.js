const test = require('ava');
const { Key } = require('webdriverio');
const {
  tfw, keys, clickAt, setFieldValue,
} = require('./_utils');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'helper windows');

tfw.init({ src: 'se', interpreter: true });

const TIMEOUT = 10000;
const LOG = 'Protocol Log';
const STATUS = 'Status Output';
const FIELD = { [LOG]: '.output_pane textarea[readonly]', [STATUS]: '.output_pane #status' };

const choosePanes = (c, x) => c.execute((on) => {
  D.prf.protocolLogPane(on);
  D.prf.statusOutputPane(on);
}, x);
// The browser has only the panes, and the desktop has them when they are chosen.
test.beforeEach(async (t) => {
  await choosePanes(t.context.app.client, 1);
});

const until = (c, f, timeoutMsg) => c.waitUntil(f, { timeout: TIMEOUT, timeoutMsg });
const wait = (c, f, timeoutMsg, ...args) => until(c, () => c.execute(f, ...args), timeoutMsg);
const rect = (c, selector) => c.execute((s) => {
  const {
    left, right, top, bottom,
  } = document.querySelector(s).getBoundingClientRect();
  return {
    left, right, top, bottom,
  };
}, selector);
// The rectangle of the pane with this title, of its tab's close button, and of the Session.
const place = (c, title) => c.execute((text) => {
  const box = (e) => {
    const {
      left, right, top, bottom, width, height,
    } = e.getBoundingClientRect();
    return {
      left, right, top, bottom, width, height,
    };
  };
  const tab = [...document.querySelectorAll('.lm_tab')]
    .find((e) => e.querySelector('.lm_title').textContent === text);
  if (!tab) return null;
  return {
    pane: box(tab.closest('.lm_stack').querySelector('.lm_items')),
    close: box(tab.querySelector('.lm_close_tab')),
    session: box(D.ide.wins[0].dom),
  };
}, title);
const isOpen = async (c, title, open = true) => {
  const message = `the pane ${title} is ${open ? 'not open' : 'still open'}`;
  await until(c, async () => !!(await place(c, title)) === open, message);
  return place(c, title);
};
const closeTab = async (c, title) => {
  const { close } = await isOpen(c, title);
  await clickAt(c, close.left + close.width / 2, close.top + close.height / 2);
  await isOpen(c, title, false);
};
const openLog = async (c) => {
  await c.execute(() => D.commands.LOG());
  return isOpen(c, LOG);
};
const output = (c, from, n, flags = 1) => c.execute((i, count, type) => {
  for (let j = i; j < i + count; j++) D.ide.handlers.StatusOutput({ text: `message ${j}`, flags: type });
}, from, n, flags);
const text = (c, title) => c.execute((s) => {
  const field = document.querySelector(s);
  return field && field.value;
}, FIELD[title]);
const shows = (c, title, x) => until(
  c,
  async () => (await text(c, title) || '').includes(x),
  `${title} does not show ${x}`,
);
const run = async (c, expressions) => {
  await c.execute((x) => D.ide.exec(x, 0), expressions);
  await wait(c, (x) => D.ide.promptType === 1 && !D.ide.pending.length
    && D.ide.wins[0].me.getValue().includes(x), 'the expressions did not run', expressions.at(-1));
};
const button = (c, label) => c.execute((name) => {
  [...document.querySelectorAll('.output_pane button, .output_pane label')]
    .find((x) => (x.getAttribute('aria-label') || x.textContent.trim()) === name).click();
}, label);
const scrolled = (c, title) => c.execute((s) => {
  const { scrollTop, scrollHeight, clientHeight } = document.querySelector(s);
  return { top: scrollTop, below: scrollHeight - clientHeight - scrollTop };
}, FIELD[title]);
const sessionHasFocus = (c) => c.execute(() => D.ide.wins[0].dom.contains(document.activeElement));
const focusIn = async (c, title) => {
  const {
    left, right, top, bottom,
  } = await rect(c, FIELD[title]);
  await clickAt(c, (left + right) / 2, (top + bottom) / 2);
  await wait(
    c,
    (s) => document.activeElement === document.querySelector(s),
    `${title} has no focus`,
    FIELD[title],
  );
};

test('the Protocol Log opens in a pane to the right of the Session, with the messages so far', async (t) => {
  const c = t.context.app.client;
  await run(c, ['11+11']);
  const { pane, session } = await openLog(c);
  t.true(pane.left >= session.right, 'to the right');
  t.true(Math.abs(pane.width - session.width) < 0.1 * session.width, 'as wide as the Session');
  t.regex(await text(c, LOG), /^\d+ send \["Execute",.*11\+11/m);
  t.regex(await text(c, LOG), /^\d+ recv \["AppendSessionOutput",.*22/m);
  t.true(await sessionHasFocus(c));
});

test('the pane of the Protocol Log shows messages as they come', async (t) => {
  const c = t.context.app.client;
  await openLog(c);
  await run(c, ['12+12']);
  await shows(c, LOG, '24\\n');
  t.regex(await text(c, LOG), /^\d+ send \["Execute",.*12\+12/m);
});

test('the messages in the Protocol Log and Status Output are in the APL font', async (t) => {
  const c = t.context.app.client;
  await openLog(c);
  await output(c, 0, 1);
  await isOpen(c, STATUS);
  for (const title of [LOG, STATUS]) {
    const font = await c.execute(
      (s) => getComputedStyle(document.querySelector(s)).fontFamily,
      FIELD[title],
    );
    t.regex(font, /^"?apl"?,/, title);
  }
});

test('the command that opens the pane of the Protocol Log closes it again', async (t) => {
  const c = t.context.app.client;
  await openLog(c);
  await c.execute(() => D.commands.LOG());
  await isOpen(c, LOG, false);
  t.true(await sessionHasFocus(c));
  await run(c, ['13+13']);
  await openLog(c);
  t.is((await text(c, LOG)).match(/send \["Execute",.*13\+13/g).length, 1);
});

test('Status Output opens in a pane when there is a message, and leaves the focus in the Session', async (t) => {
  const c = t.context.app.client;
  await output(c, 0, 2);
  const { pane, session } = await isOpen(c, STATUS);
  t.true(pane.left >= session.right, 'to the right');
  t.is(await text(c, STATUS), 'message 0\nmessage 1');
  t.true(await sessionHasFocus(c));
});

test('without Auto Status, Status Output has the earlier messages when it is opened', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => D.prf.autoStatus(0));
  await output(c, 0, 2);
  t.is(await place(c, STATUS), null);
  await c.execute(() => D.commands.SSW());
  await isOpen(c, STATUS);
  t.is(await text(c, STATUS), 'message 0\nmessage 1');
});

test('closing the pane of Status Output unticks it in the menu', async (t) => {
  const c = t.context.app.client;
  await output(c, 0, 1);
  await isOpen(c, STATUS);
  t.is(await c.execute(() => D.prf.statusWindow()), 1);
  await closeTab(c, STATUS);
  t.is(await c.execute(() => D.prf.statusWindow()), 0);
  await c.execute(() => D.commands.SSW());
  await isOpen(c, STATUS);
  t.is(await text(c, STATUS), 'message 0', 'the messages are still there');
});

for (const first of [LOG, STATUS]) {
  test(`the pane that opens after ${first} shares its column, with the Protocol Log on top`, async (t) => {
    const c = t.context.app.client;
    const open = {
      [LOG]: openLog,
      [STATUS]: async () => { await output(c, 0, 1); await isOpen(c, STATUS); },
    };
    const second = first === LOG ? STATUS : LOG;
    await open[first](c);
    const { pane: { width } } = await place(c, first);
    await open[second](c);
    const [log, status] = [await place(c, LOG), await place(c, STATUS)];
    t.true(log.pane.bottom <= status.pane.top);
    t.is(log.pane.left, status.pane.left);
    t.true(Math.abs(log.pane.width - width) < 2, 'the width stays');
  });
}

test('Clear empties Status Output, which then shows only later messages', async (t) => {
  const c = t.context.app.client;
  await output(c, 0, 200);
  await shows(c, STATUS, 'message 199');
  await button(c, 'Find');
  await setFieldValue(c, await c.$('.output_pane input[type=search]'), 'message');
  await button(c, 'Clear');
  t.is(await text(c, STATUS), '');
  t.true(await c.execute(() => document.querySelector('[data-diagnostic-current-match]').hidden), 'nothing is marked');
  await output(c, 200, 2);
  t.is(await text(c, STATUS), 'message 200\nmessage 201');
  await closeTab(c, STATUS);
  await c.execute(() => D.commands.SSW());
  await isOpen(c, STATUS);
  t.is(await text(c, STATUS), 'message 200\nmessage 201');
});

test('Filter opens inside the pane and leaves out the messages that are not ticked', async (t) => {
  const c = t.context.app.client;
  await run(c, ['14+14']);
  await openLog(c);
  await button(c, 'Filter');
  const { pane } = await place(c, LOG);
  const list = await rect(c, '.output_pane #log_filter');
  t.true(list.left >= pane.left && list.right <= pane.right, 'horizontally');
  t.true(list.top >= pane.top && list.bottom <= pane.bottom, 'vertically');
  const labels = ['nth-of-type(2)', 'nth-of-type(3)'].map((x) => `#log_filter label:${x}`);
  const [first, second] = [await rect(c, labels[0]), await rect(c, labels[1])];
  t.true(first.bottom <= second.top, 'the messages are below each other');
  await button(c, 'Execute');
  t.notRegex(await text(c, LOG), /send \["Execute"/);
  t.regex(await text(c, LOG), /send \["/, 'the other messages are there');
  t.deepEqual(await c.execute(() => D.prf.logFilter()), ['send Execute']);
});

test('send and recv stay in view while the list of the filter scrolls', async (t) => {
  const c = t.context.app.client;
  await openLog(c);
  await button(c, 'Filter');
  const headings = async (toEnd) => {
    await c.execute((end) => {
      const list = document.getElementById('log_filter');
      list.scrollTop = end ? list.scrollHeight : 0;
    }, toEnd);
    return {
      list: await rect(c, '#log_filter'),
      send: await rect(c, '#log_filter [aria-label=send] label'),
      recv: await rect(c, '#log_filter [aria-label=recv] label'),
    };
  };
  const start = await headings(false);
  t.true(Math.abs(start.send.top - start.list.top) < 3, 'send is at the top');
  t.true(start.recv.bottom <= start.list.bottom, 'recv is in view');
  const end = await headings(true);
  t.true(Math.abs(end.send.top - end.list.top) < 3, 'send stays at the top');
  t.true(end.recv.top >= end.list.top && end.recv.top <= end.send.bottom + 1, 'recv is beside it or below it');
});

for (const title of [LOG, STATUS]) {
  const open = async (c) => {
    if (title === LOG) {
      await run(c, Array.from({ length: 30 }, (_, i) => `100+${i}`));
      await openLog(c);
    } else {
      await output(c, 0, 200);
      await isOpen(c, STATUS);
    }
    await until(c, async () => (await scrolled(c, title)).top > 0, 'the pane did not scroll');
  };

  test(`${title} stays at the end when another pane opens`, async (t) => {
    const c = t.context.app.client;
    await open(c);
    await c.execute(() => D.prf.threads(1));
    await isOpen(c, 'Threads');
    await until(c, async () => (await scrolled(c, title)).below < 3, 'the pane is not at the end');
    t.true((await scrolled(c, title)).top > 0);
  });

  test(`${title} stays where it was scrolled to when it is maximised and restored`, async (t) => {
    const c = t.context.app.client;
    await open(c);
    const middle = (await scrolled(c, title)).top / 2;
    await c.execute((s, y) => {
      const field = document.querySelector(s);
      field.addEventListener('scroll', () => { window.paneScrolled = true; }, { once: true });
      field.scrollTop = y;
    }, FIELD[title], middle);
    await wait(c, () => window.paneScrolled, 'the pane did not scroll back');
    const top = Math.round((await scrolled(c, title)).top);
    const maximise = () => c.execute((s) => {
      document.querySelector(s).closest('.lm_stack').querySelector('.lm_maximise').click();
    }, FIELD[title]);
    const isMaximised = (on) => wait(
      c,
      (x) => !!document.querySelector('.lm_maximised') === x,
      `maximised is not ${on}`,
      on,
    );
    const isAtTop = () => until(
      c,
      async () => Math.round((await scrolled(c, title)).top) === top,
      `the pane is not at ${top}`,
    );
    await maximise();
    await isMaximised(true);
    await isAtTop();
    await maximise();
    await isMaximised(false);
    await isAtTop();
    t.pass();
  });

  test(`the shortcuts for the font size work in ${title}`, async (t) => {
    const c = t.context.app.client;
    await open(c);
    const size = () => c.execute(
      (s) => parseFloat(getComputedStyle(document.querySelector(s)).fontSize),
      FIELD[title],
    );
    t.is(await size(), 16);
    await focusIn(c, title);
    const modifier = process.platform === 'darwin' ? Key.Command : Key.Control;
    await keys(c, modifier, '=');
    await wait(c, () => D.prf.zoom() === 1, 'the font size did not increase');
    t.is(await size(), 17);
    await until(c, async () => (await scrolled(c, title)).below < 3, 'the pane left the end');
    await keys(c, modifier, '-');
    await wait(c, () => D.prf.zoom() === 0, 'the font size did not decrease');
    t.is(await size(), 16);
  });

  test(`Find searches ${title} when the focus is in it`, async (t) => {
    const c = t.context.app.client;
    await open(c);
    await focusIn(c, title);
    await c.execute(() => D.commands.SC(D.ide.wins[0].me));
    await wait(c, (s) => {
      const pane = document.querySelector(s).closest('.output_pane');
      const bar = pane.querySelector('[data-diagnostic=find-bar]');
      return !bar.hidden && bar.contains(document.activeElement);
    }, 'the Find bar did not open', FIELD[title]);
    t.false(await c.execute(() => !!document.querySelector('.monaco-editor .find-widget.visible')));
  });
}

test('Auto-scroll stays on when Status Output opens just after a message', async (t) => {
  const c = t.context.app.client;
  await run(c, Array.from({ length: 30 }, (_, i) => `100+${i}`));
  await openLog(c);
  await until(c, async () => (await scrolled(c, LOG)).top > 0, 'the pane did not scroll');
  await c.execute(() => {
    D.messageLog.add('recv ["StatusOutput",{"text":"message 0","flags":1}]');
    D.ide.handlers.StatusOutput({ text: 'message 0', flags: 1 });
  });
  await isOpen(c, STATUS);
  await c.execute(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => { window.paneSettled = true; }));
  });
  await wait(c, () => window.paneSettled, 'the page did not draw');
  t.true(await c.execute(() => document.getElementById('log_auto_scroll').checked));
  t.true((await scrolled(c, LOG)).below < 3, 'at the end');
});

test('the shortcut that opened the Protocol Log closes it from inside', async (t) => {
  const c = t.context.app.client;
  await openLog(c);
  await focusIn(c, LOG);
  await c.execute((s) => {
    const init = {
      key: 'F12', code: 'F12', keyCode: 123, ctrlKey: true, bubbles: true, cancelable: true,
    };
    document.querySelector(s).dispatchEvent(new KeyboardEvent('keydown', init));
  }, FIELD[LOG]);
  await isOpen(c, LOG, false);
  t.pass();
});

test('Preferences offers the panes on the desktop only', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => D.prf_ui('code'));
  const desktop = !c.zf;
  await wait(c, () => document.getElementById('code_mb').offsetHeight > 0, 'the tab did not open');
  t.deepEqual(
    await c.execute(() => ['code_plp', 'code_sop']
      .map((x) => document.getElementById(x).offsetHeight > 0)),
    [desktop, desktop],
  );
});

const windowOf = async (c, page) => {
  const main = await c.getWindowHandle();
  let found = null;
  for (const x of await c.getWindowHandles()) {
    await c.switchToWindow(x);
    if (await c.execute((name) => window.location.pathname.endsWith(name), page)) found = x;
  }
  await c.switchToWindow(main);
  return found;
};

tauriTest('unless a pane is chosen, the Protocol Log and Status Output are windows', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => {
    D.prf.protocolLogPane(D.prf.protocolLogPane.getDefault());
    D.prf.statusOutputPane(D.prf.statusOutputPane.getDefault());
    D.commands.LOG();
  });
  await output(c, 0, 1);
  await until(
    c,
    async () => await windowOf(c, 'log.html') && windowOf(c, 'status.html'),
    'the windows did not open',
  );
  t.is(await place(c, LOG), null);
  t.is(await place(c, STATUS), null);
});

for (const [where, pane] of [['window', 0], ['pane', 1]]) {
  tauriTest(`the ${where} of Status Output stays open when a floating editor opens`, async (t) => {
    const c = t.context.app.client;
    const main = await c.getWindowHandle();
    await choosePanes(c, pane);
    await c.execute(() => D.prf.floating(1));
    await output(c, 0, 1);
    await wait(c, () => D.prf.statusWindow(), 'Status Output did not open');
    await c.execute(() => D.send('Edit', { win: 0, pos: 0, text: 'foo' }));
    const hasEditor = () => c.execute(() => !!(D.ide && D.ide.floating)
      && Object.values(D.ide.wins).some((x) => x.me));
    await until(c, async () => {
      for (const x of await c.getWindowHandles()) {
        await c.switchToWindow(x);
        if (await hasEditor()) return true;
      }
      return false;
    }, 'the editor did not open');
    await c.switchToWindow(main);
    t.is(await c.execute(() => D.prf.statusWindow()), 1);
  });
}

tauriTest('choosing panes moves the open Protocol Log and Status Output there, and back', async (t) => {
  const c = t.context.app.client;
  const main = await c.getWindowHandle();
  await choosePanes(c, 0);
  await c.execute(() => D.commands.LOG());
  await output(c, 0, 1);
  await wait(
    c,
    () => !!D.logw && !!(D.stw_bw && D.stw_bw.socket),
    'the windows did not open',
  );
  await choosePanes(c, 1);
  await isOpen(c, LOG);
  await isOpen(c, STATUS);
  t.is(await text(c, STATUS), 'message 0', 'with the messages so far');
  await until(c, async () => !(await windowOf(c, 'log.html')), 'the log still has a window');
  await output(c, 1, 1);
  await choosePanes(c, 0);
  await isOpen(c, LOG, false);
  await isOpen(c, STATUS, false);
  await until(c, () => windowOf(c, 'log.html'), 'the log has no window');
  await c.switchToWindow(await windowOf(c, 'status.html'));
  await wait(
    c,
    () => document.getElementById('status').value === 'message 0\nmessage 1',
    'the window lacks messages',
  );
  await c.switchToWindow(main);
});

tauriTest('Clear in the window of Status Output also clears it for the pane', async (t) => {
  const c = t.context.app.client;
  const main = await c.getWindowHandle();
  await output(c, 0, 1);
  await shows(c, STATUS, 'message 0');
  await choosePanes(c, 0);
  await wait(c, () => !!(D.stw_bw && D.stw_bw.socket), 'the window did not open');
  await output(c, 1, 1);
  await c.switchToWindow(await windowOf(c, 'status.html'));
  const has = (x, message) => wait(c, (value) => document.getElementById('status').value === value, message, x);
  await has('message 0\nmessage 1', 'the window lacks messages');
  await c.execute(() => { [...document.querySelectorAll('button')].find((x) => x.textContent === 'Clear').click(); });
  await has('', 'the window still has messages');
  await c.switchToWindow(main);
  await output(c, 2, 1);
  await choosePanes(c, 1);
  await isOpen(c, STATUS);
  t.is(await text(c, STATUS), 'message 2');
});
