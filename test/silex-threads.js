const test = require('ava');
const { tfw } = require('./_utils');

tfw.init({ src: 'se', interpreter: true });

const run = (c, text) => c.execute((s) => {
  const se = D.ide.wins[0];
  se.me.trigger('keyboard', 'type', { text: s });
  se.exec(0);
}, text);

test('silent queries answer while threads are suspended and print nothing (#323)', async (t) => {
  const c = t.context.app.client;
  const ready = () => c.waitUntil(async () => c.execute(
    () => D.ide.promptType === 1 && !D.ide.inputOperation && !D.ide.silex.busy(),
  ), { timeout: 10000 });
  await run(c, "⎕FX 'Foo arg' '⎕←arg' '⍝'");
  await ready();
  await run(c, "1 ⎕STOP 'Foo'");
  await ready();
  await run(c, 'Foo&¨1 2');
  await c.waitUntil(async () => (await c.execute(
    () => Object.values(D.ide.wins).filter((w) => w.tc).length,
  )) === 2, { timeout: 10000, timeoutMsg: 'The two threads did not stop' });
  await ready();

  const before = await c.execute(() => D.ide.wins[0].me.getModel().getValue());
  const results = await c.execute(async () => {
    const query = (x) => D.ide.silex.run(x).catch((e) => e.message);
    return [
      await query('1+1'),
      await query('⎕DL 0.3⋄3'),
      await query('1÷0'),
      ...await Promise.all([query('4'), query('5')]),
    ];
  });
  t.deepEqual(results, [2, 3, 'DOMAIN ERROR: Divide by zero', 4, 5]);
  await run(c, "'visible'");
  await c.waitUntil(async () => c.execute(
    () => D.ide.wins[0].me.getModel().getLinesContent().slice(-3).includes('visible'),
  ), { timeout: 10000, timeoutMsg: 'Ordinary output did not reach the session' });
  const after = await c.execute(() => D.ide.wins[0].me.getModel().getValue());
  t.false(after.includes('-RIDE:'), 'no query output reaches the session');
  t.is(after.replace(/\r/g, ''), `${before.replace(/\r/g, '')}'visible'\nvisible\n      `);
});

test('a silent query made while a line runs is answered after it (#334)', async (t) => {
  const c = t.context.app.client;
  await run(c, '⎕DL 1');
  await c.waitUntil(() => c.execute(() => D.ide.promptType === 0), {
    timeout: 10000, interval: 20,
  });
  t.is(await c.execute(() => Promise.race([
    D.ide.silex.run('1+1').catch((e) => e.message),
    new Promise((f) => { setTimeout(f, 8000, 'no answer'); }),
  ])), 2);
  t.false(await c.execute(() => D.ide.silex.busy()));
});

// Each thread that stops reports it with a prompt, before or after the echo of the query.
test('a silent query made while threads are stopping gets its answer', async (t) => {
  const c = t.context.app.client;
  const ready = () => c.waitUntil(() => c.execute(
    () => D.ide.promptType === 1
      && !D.ide.inputOperation // a line that was sent and that the interpreter has not started on
      && !D.ide.pending.length && D.ide.quiescent(),
  ), { timeout: 10000 });
  await run(c, "⎕FX 'Foo arg' '⎕←arg' '⍝'");
  await ready();
  await run(c, "1 ⎕STOP 'Foo'");
  await ready();
  await run(c, 'Foo&¨1 2 3');
  t.is(await c.execute(() => D.ide.silex.run('1+1').catch((e) => e.message)), 2);
  await c.waitUntil(() => c.execute(
    () => Object.values(D.ide.wins).filter((w) => w.tc).length === 3,
  ), { timeout: 10000, timeoutMsg: 'The three threads did not stop' });
  const stops = await c.execute(() => D.ide.wins[0].me.getModel().getLinesContent().filter((x) => x === 'Foo[1]').length);
  t.is(stops, 3, 'the Session shows where each thread stopped');
});
