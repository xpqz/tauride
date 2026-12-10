const test = require('ava');
const { tfw } = require('./_utils');

tfw.init({ src: 'se', interpreter: true });

const ready = (c) => c.waitUntil(
  () => c.execute(() => D.ide.promptType === 1 && D.ide.canRunOutputCommand()),
  { timeout: 10000, timeoutMsg: 'the Session was not ready' },
);

test('Show value tip shows the value of the name at the Session cursor', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  await c.execute(() => D.ide.exec(['      tipped←\'value-tip-272\''], 0));
  await ready(c);
  const thrown = await c.execute(() => {
    const se = D.ide.wins[0];
    const line = se.me.getModel().getLineCount();
    se.me.focus();
    se.me.executeEdits('test', [{ range: new monaco.Range(line, 7, line, 7), text: 'tipped' }]);
    se.me.setPosition({ lineNumber: line, column: 9 });
    try {
      D.commands.TIP(se.me);
      return '';
    } catch (e) {
      return e.message;
    }
  });
  t.is(thrown, '');
  await c.waitUntil(
    () => c.execute(() => [...document.querySelectorAll('.monaco-hover')]
      .some((e) => e.offsetParent && e.textContent.includes('value-tip-272'))),
    { timeout: 10000, timeoutMsg: 'no value tip appeared' },
  );
});
