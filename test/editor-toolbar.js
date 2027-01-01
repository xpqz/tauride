// The toolbar of the editor and the tracer, its menu, and the commands that they bring.
const test = require('ava');
const { Key } = require('webdriverio');
const {
  tfw, click, keys, parkPointer,
} = require('./_utils');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'floating windows');

tfw.init((t) => ({
  src: 'se',
  interpreter: true,
  prefs: { sqp: '0', ...(/floating/.test(t.title) && { floating: '1', floatSingle: '0' }) },
}));
// The tooltip of the language bar would cover the toolbar.
test.beforeEach((t) => parkPointer(t.context.app.client));

const timeout = 10000;
const ready = (c) => c.waitUntil(() => c.execute(
  () => D.ide.promptReceived && D.ide.promptType === 1 && !D.ide.inputOperation
    && !D.ide.pending.length && D.ide.quiescent(),
), { timeout, timeoutMsg: 'the Session is not at a prompt' });
const run = async (c, text) => {
  await ready(c);
  await c.execute((s) => D.ide.exec([`      ${s}`], 0), text);
  await ready(c);
};
const value = (c, expr) => c.execute((x) => D.silex(x), expr);

// Opens an editor, or a tracer, and waits until it has formatted its text and has the keyboard.
const open = async (c, line) => {
  const before = await c.execute(() => Object.keys(D.ide.wins));
  await run(c, line);
  await c.waitUntil(() => c.execute((old) => {
    const w = D.ide.focusedWin;
    return w && w.id && !old.includes(`${w.id}`) && !w.firstOpen && w.me.hasTextFocus()
      && !!w.me.getValue();
  }, before), { timeout, timeoutMsg: `${line} opened no editor` });
};
// Runs a line that stops in a function, and gives the keyboard to its tracer.
const trace = async (c, line) => {
  await run(c, line);
  const tracer = () => c.execute(() => {
    const w = Object.values(D.ide.wins).find((x) => x.tc);
    // Until then, the Session takes the keyboard back.
    return !!w && !!w.HIGHLIGHT && !!w.me.getValue() && D.ide.hadErr < 0;
  });
  await c.waitUntil(tracer, { timeout, timeoutMsg: `${line} opened no tracer` });
  await c.execute(() => Object.values(D.ide.wins).find((x) => x.tc).focus());
  await c.waitUntil(() => c.execute(() => !!D.ide.focusedWin.tc), { timeout });
};
const cursor = (c, line, column = 1) => c.execute((lineNumber, x) => {
  D.ide.focusedWin.me.setPosition({ lineNumber: lineNumber + 1, column: x });
}, line, column);
const line = (c) => c.execute(() => D.ide.focusedWin.me.getPosition().lineNumber - 1);
const command = (c, code) => c.execute((x) => D.commands[x](D.ide.focusedWin.me), code);
// A click of the real mouse can reach the page after the call that makes it has returned, so this
// waits for it.
const press = async (c, code) => {
  const selector = `.tb_${code}`;
  const element = await c.execute((x) => {
    const button = D.ide.focusedWin.dom.querySelector(x);
    button.id = 'pressed_button';
    button.addEventListener('mouseup', () => { button.removeAttribute('id'); }, { once: true });
    return !!button.offsetWidth;
  }, selector);
  if (!element) throw new Error(`the button ${code} is not shown`);
  await click(c, await c.$('#pressed_button'));
  await c.waitUntil(
    () => c.execute(() => !document.getElementById('pressed_button')),
    { timeout, timeoutMsg: `the click on ${code} did not arrive` },
  );
};
// The buttons shown, with | for a separator.
const buttons = (c) => c.execute(() => [...D.ide.focusedWin.dom.querySelectorAll('.toolbar > *')]
  .filter((x) => getComputedStyle(x).display !== 'none')
  .map((x) => (/\btb_([A-Z]+)\b/.exec(x.className) || [0, '|'])[1]).join(' '));
const pressed = (c) => c.execute(() => ['TCP', 'BP', 'MTP'].filter(
  (x) => D.ide.focusedWin.dom.querySelector(`.tb_${x}`).classList.contains('pressed'),
));
const lineNumbers = (c) => c.execute(() => {
  const format = D.ide.focusedWin.me.getOption(monaco.editor.EditorOption.lineNumbers);
  return [1, 2, 3, 4].map((x) => (format.renderFn ? format.renderFn(x).replace(/\u00a0+/g, ' ').trim() : ''));
});
// Lines of the text that no closed outline hides.
const visible = (c) => c.execute(() => D.ide.focusedWin.me.getVisibleRanges()
  .flatMap((r) => Array.from(
    { length: r.endLineNumber - r.startLineNumber + 1 },
    (_, i) => r.startLineNumber + i - 1,
  )));
const shows = (c, expected) => c.waitUntil(
  async () => (await visible(c)).join() === expected.join(),
  { timeout: 5000, timeoutMsg: `the lines in view are not ${expected.join()}` },
);
const menu = (c) => c.execute(() => {
  const element = document.querySelector('.ed_menu');
  return element && [...element.querySelectorAll('a')].map((a) => ({
    label: a.firstChild.textContent,
    shortcut: a.lastChild.textContent,
    enabled: a.getAttribute('aria-disabled') === 'false',
    checked: a.classList.contains('m-checked'),
    focused: a === document.activeElement,
  }));
});
const enabled = (items) => items.filter((x) => x.enabled).map((x) => x.label);

const FOO = "⎕FX 'r←foo x;y' '⍝ comment' ':If x' 'r←x' ':Else' 'r←y' ':EndIf'";
const SCRIPT = "⎕FIX ':Namespace script' 'x←1' '∇ r←g x' 'r←x' '∇' ':EndNamespace'";
const LONG = "⎕FX(⊂'r←long x'),100⍴⊂'r←x'";

test('the toolbar shows the buttons for what is in the editor', async (t) => {
  const c = t.context.app.client;
  await run(c, FOO);
  await run(c, SCRIPT);
  await run(c, "v←2 3⍴⍳6 ⋄ ns←⎕NS'' ⋄ ns.a←1 ⋄ 3 ⎕STOP 'foo'");
  const code = 'FX JBK ED | TL AO DO | TCP BP MTP CBP | SC MNU';
  await open(c, ')ED foo');
  t.is(await buttons(c), code);
  await open(c, ')ED script');
  t.is(await buttons(c), code);
  await open(c, ')ED ⋄v');
  t.is(await buttons(c), 'FX JBK ED EDA | AO DO | SC MNU');
  await press(c, 'EDA');
  await c.waitUntil(async () => (await buttons(c)) === 'FX JBK EDA | SC MNU', { timeout, timeoutMsg: 'the buttons for a variable' });
  await open(c, ')ED ns');
  t.is(await buttons(c), 'FX JBK EDA | SC MNU', 'a namespace without a script');
  await trace(c, 'foo 1');
  t.is(await buttons(c), 'ER TC BK FD BH RM MA | ED | QT WI SI | TCP BP MTP CBP | SC MNU');
});

test('the toggle buttons show the marks of the current line, and saving sets them', async (t) => {
  const c = t.context.app.client;
  await run(c, FOO);
  await open(c, ')ED foo');
  await cursor(c, 3);
  t.deepEqual(await pressed(c), []);
  await press(c, 'TCP');
  await press(c, 'MTP');
  t.deepEqual(await pressed(c), ['TCP', 'MTP']);
  await cursor(c, 5);
  t.deepEqual(await pressed(c), []);
  await press(c, 'BP');
  t.deepEqual(await pressed(c), ['BP']);
  const marks = "(⎕TRACE 'foo')(⎕STOP 'foo')((⎕MONITOR 'foo')[;1])";
  t.deepEqual(await value(c, marks), [[], [], []], 'not before they are saved');
  await press(c, 'FX');
  await c.waitUntil(async () => JSON.stringify(await value(c, marks)) === '[[3],[5],[3]]', {
    timeout, timeoutMsg: 'the marks were not saved',
  });
  await cursor(c, 3);
  await press(c, 'TCP');
  await press(c, 'FX');
  await c.waitUntil(async () => JSON.stringify(await value(c, marks)) === '[[],[5],[3]]', {
    timeout, timeoutMsg: 'the trace point is still there',
  });
  t.pass();
});

test('the marks follow their lines when a line is inserted above', async (t) => {
  const c = t.context.app.client;
  await run(c, FOO);
  await open(c, ')ED foo');
  await cursor(c, 3);
  await press(c, 'TCP');
  await press(c, 'MTP');
  await cursor(c, 1);
  await command(c, 'OP');
  t.is(await line(c), 2, 'the cursor is on the new line');
  t.is(await c.execute(() => D.ide.focusedWin.me.getModel().getLineContent(3).trim()), '');
  t.deepEqual(await pressed(c), []);
  await cursor(c, 4);
  t.deepEqual(await pressed(c), ['TCP', 'MTP']);
  await press(c, 'BP');
  t.deepEqual(await pressed(c), ['TCP', 'BP', 'MTP']);
});

test('Clear Trace/Stop/Monitor takes effect at once and leaves the text unsaved', async (t) => {
  const c = t.context.app.client;
  await run(c, FOO);
  await run(c, "(3⎕TRACE'foo')(3⎕STOP'foo')(3⎕MONITOR'foo')");
  await open(c, ')ED foo');
  await cursor(c, 3);
  t.deepEqual(await pressed(c), ['TCP', 'BP', 'MTP']);
  await c.execute(() => { D.ide.focusedWin.me.trigger('test', 'type', { text: 'r' }); });
  await press(c, 'CBP');
  t.deepEqual(await pressed(c), []);
  await c.waitUntil(async () => JSON.stringify(
    await value(c, "(⎕TRACE 'foo')(⎕STOP 'foo')((⎕MONITOR 'foo')[;1])"),
  ) === '[[],[],[]]', { timeout, timeoutMsg: 'the interpreter still has marks' });
  t.false(await c.execute(() => D.ide.focusedWin.isSaved()), 'the text is still to be saved');
});

test('the toggle buttons take effect at once in the tracer', async (t) => {
  const c = t.context.app.client;
  await run(c, FOO);
  await run(c, "3 ⎕STOP 'foo'");
  await trace(c, 'foo 1');
  await c.waitUntil(async () => (await line(c)) === 3, { timeout, timeoutMsg: 'no tracer on line 3' });
  t.deepEqual(await pressed(c), ['BP']);
  await press(c, 'TCP');
  await press(c, 'BP');
  t.deepEqual(await pressed(c), ['TCP']);
  await c.waitUntil(async () => JSON.stringify(await value(c, "(⎕TRACE 'foo')(⎕STOP 'foo')")) === '[[3],[]]', {
    timeout, timeoutMsg: 'the interpreter does not have the marks',
  });
});

test('Go to Line takes the number shown, and Previous Location goes back into view', async (t) => {
  const c = t.context.app.client;
  await run(c, LONG);
  await open(c, ')ED long');
  const back = () => c.execute(() => D.ide.focusedWin.dom.querySelector('.tb_JBK').getAttribute('aria-disabled'));
  const goes = async (to) => c.waitUntil(async () => (await line(c)) === to, {
    timeout: 5000, timeoutMsg: `the cursor is not on line ${to}`,
  });
  t.is(await back(), 'true');
  await cursor(c, 2, 3);
  await keys(c, Key.Control, 'g');
  await c.waitUntil(() => c.execute(() => !!document.querySelector('.quick-input-widget input')), { timeout });
  await keys(c, '90');
  await keys(c, Key.Enter);
  await goes(90);
  t.is(await back(), 'false');
  await command(c, 'GL');
  await c.waitUntil(() => c.execute(() => document.activeElement.matches('.quick-input-widget input')), { timeout });
  await keys(c, '0');
  await keys(c, Key.Enter);
  await goes(0);
  await press(c, 'JBK');
  await goes(90);
  t.true((await visible(c)).includes(90), 'line 90 is in view');
  await command(c, 'PL');
  await goes(2);
  t.is(await c.execute(() => D.ide.focusedWin.me.getPosition().column), 3);
  t.true((await visible(c)).includes(2), 'line 2 is in view');
  t.is(await back(), 'true');
});

test('Toggle fold opens a closed outline, and the menu has all outlines and those below', async (t) => {
  const c = t.context.app.client;
  await run(c, "⎕FX 'r←foo x' ':If x' ':If 1' 'r←x' ':EndIf' ':EndIf' ':If 0' 'r←0' ':EndIf'");
  await open(c, ')ED foo');
  const all = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  await shows(c, all);
  await cursor(c, 2);
  await command(c, 'TO');
  await shows(c, [0, 1, 2, 5, 6, 7, 8]);
  await command(c, 'TO');
  await shows(c, all);
  await command(c, 'OCA');
  await shows(c, [0, 1, 6]);
  await cursor(c, 1);
  await command(c, 'OXB');
  await shows(c, [0, 1, 2, 3, 4, 5, 6]);
  await command(c, 'OXA');
  await shows(c, all);
  t.pass();
});

test('Line Numbers and Function Line Numbers do not depend on each other', async (t) => {
  const c = t.context.app.client;
  await run(c, SCRIPT);
  await open(c, ')ED script');
  t.deepEqual(await lineNumbers(c), ['[0]', '[1]', '[2] [0]', '[3] [1]']);
  await command(c, 'LN');
  t.deepEqual(await lineNumbers(c), ['', '', '[0]', '[1]']);
  await command(c, 'TVF');
  t.deepEqual(await lineNumbers(c), ['', '', '', '']);
  await command(c, 'LN');
  t.deepEqual(await lineNumbers(c), ['[0]', '[1]', '[2]', '[3]']);
});

test('Toggle Local Name does nothing in array notation', async (t) => {
  const c = t.context.app.client;
  await run(c, 'abc←1 ⋄ v←(a: 1 ⋄ b: 2)');
  await open(c, ')ED ⋄v');
  const before = await c.execute(() => D.ide.focusedWin.me.getValue());
  await cursor(c, 1, 2);
  await command(c, 'TL');
  t.is(await c.execute(() => D.ide.focusedWin.me.getValue()), before);
});

test('the menu shows shortcuts and check marks and works from the keyboard', async (t) => {
  const c = t.context.app.client;
  await run(c, FOO);
  await open(c, ')ED foo');
  await press(c, 'MNU');
  const items = await menu(c);
  t.deepEqual(items.map((x) => x.label), ['Previous Location', 'Go to Line...', 'Reformat',
    'Toggle Local Name', 'Comment', 'Uncomment', 'Align Comments',
    'Clear Trace/Stop/Monitor for This Object', 'Stop/Trace/Monitor Column', 'Line Numbers',
    'Function Line Numbers', 'Outlining', 'Expand All Outlines', 'Collapse All Outlines',
    'Expand All Outlines Below Here']);
  t.is(items.find((x) => x.label === 'Go to Line...').shortcut, 'Ctrl+G');
  t.is(items.find((x) => x.label === 'Comment').shortcut, '');
  t.deepEqual(items.filter((x) => x.checked).map((x) => x.label), ['Stop/Trace/Monitor Column',
    'Line Numbers', 'Function Line Numbers', 'Outlining']);
  t.is(items.find((x) => x.focused).label, 'Go to Line...', 'the first item that is enabled');
  await keys(c, Key.ArrowUp);
  t.is((await menu(c)).find((x) => x.focused).label, 'Expand All Outlines Below Here');
  await keys(c, Key.Escape);
  t.is(await menu(c), null);
  t.true(await c.execute(() => D.ide.focusedWin.me.hasTextFocus()));
  await command(c, 'MNU');
  await keys(c, Key.ArrowDown, Key.ArrowDown, Key.ArrowDown);
  await cursor(c, 5);
  t.is((await menu(c)).find((x) => x.focused).label, 'Comment');
  await keys(c, Key.Enter);
  t.is(await menu(c), null);
  t.regex(await c.execute(() => D.ide.focusedWin.me.getModel().getLineContent(6)), /^\s*⍝/);
  await press(c, 'MNU');
  await press(c, 'MNU');
  t.is(await menu(c), null, 'the button closes the menu again');
});

test('the menu enables what applies to the text', async (t) => {
  const c = t.context.app.client;
  await run(c, FOO);
  await run(c, SCRIPT);
  await run(c, "v←2 3⍴⍳6 ⋄ 3 ⎕STOP 'foo'");
  const items = async () => {
    await command(c, 'MNU');
    const labels = enabled(await menu(c));
    await keys(c, Key.Escape);
    await c.waitUntil(async () => !await menu(c), { timeout, timeoutMsg: 'the menu did not close' });
    return labels;
  };
  const outlines = ['Outlining', 'Expand All Outlines', 'Collapse All Outlines', 'Expand All Outlines Below Here'];
  const comments = ['Comment', 'Uncomment', 'Align Comments'];
  const clear = 'Clear Trace/Stop/Monitor for This Object';
  const column = 'Stop/Trace/Monitor Column';
  await open(c, ')ED script');
  t.deepEqual(await items(), ['Go to Line...', 'Reformat', 'Toggle Local Name', ...comments, clear,
    column, 'Line Numbers', 'Function Line Numbers', ...outlines]);
  await open(c, ')ED ⋄v');
  t.deepEqual(await items(), ['Go to Line...', 'Reformat', ...comments, 'Line Numbers', ...outlines]);
  await press(c, 'EDA');
  await c.waitUntil(async () => !(await buttons(c)).includes('AO'), { timeout });
  t.deepEqual(await items(), ['Go to Line...', 'Line Numbers']);
  await trace(c, 'foo 1');
  t.deepEqual(await items(), ['Go to Line...', clear, column, 'Line Numbers', ...outlines]);
});

test('the command opens the menu while the toolbar is hidden', async (t) => {
  const c = t.context.app.client;
  await run(c, FOO);
  await open(c, ')ED foo');
  await c.execute(() => D.prf.showEditorToolbar(0));
  await command(c, 'MNU');
  t.true(await c.execute(() => {
    const [a, b] = [document.querySelector('.ed_menu'), D.ide.focusedWin.dom]
      .map((x) => x.getBoundingClientRect());
    return a.right <= b.right && a.top >= b.top && a.top < b.top + 40;
  }));
});

tauriTest('the commands, the menu and Go to Line work in a floating editor', async (t) => {
  const c = t.context.app.client;
  const main = await c.getWindowHandle();
  await run(c, LONG);
  await c.execute(() => D.ide.exec(['      )ED long'], 0));
  let handle;
  await c.waitUntil(async () => {
    handle = (await c.getWindowHandles()).find((x) => x !== main);
    return !!handle;
  }, { timeout, timeoutMsg: 'no floating editor opened' });
  await c.switchToWindow(handle);
  await c.waitUntil(() => c.execute(() => {
    const w = window.D && D.ide && D.ide.focusedWin;
    return !!w && !w.firstOpen && w.me.hasTextFocus();
  }), { timeout, timeoutMsg: 'the floating editor is not ready' });
  await c.switchToWindow(main);
  await c.execute(() => D.commands.TCP(D.ide.focusedWin.me));
  await c.switchToWindow(handle);
  await c.waitUntil(async () => (await pressed(c)).join() === 'TCP', {
    timeout: 5000, timeoutMsg: 'a command from the main window did not reach the editor',
  });
  await press(c, 'MNU');
  t.is((await menu(c)).find((x) => x.focused).label, 'Go to Line...');
  t.true(await c.execute(() => {
    const r = document.querySelector('.ed_menu').getBoundingClientRect();
    return r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight;
  }));
  await c.execute(() => document.activeElement.click());
  await c.waitUntil(() => c.execute(() => document.activeElement.matches('.quick-input-widget input')), { timeout });
  await keys(c, '90');
  await keys(c, Key.Enter);
  await c.waitUntil(async () => (await line(c)) === 90, { timeout: 5000 });
  t.pass();
});
