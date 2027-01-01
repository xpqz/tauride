const test = require('ava');
const { tfw } = require('./_utils');

tfw.init({ src: 'se', interpreter: true });

const run = (c, text, trace) => c.execute((s, tc) => {
  const se = D.ide.wins[0];
  se.me.trigger('keyboard', 'type', { text: s });
  se.exec(tc);
}, text, trace);

// Two threads traced at once (#307): each tracer names its thread, and
// clicking a tracer's tab asks the interpreter to make that thread current.
test('tracer tabs name their thread and ask to switch to it', async (t) => {
  const c = t.context.app.client;
  await run(c, "⎕FX 'Foo arg' '⎕←arg' '⍝'", 0);
  await c.waitUntil(async () => c.execute(
    () => D.ide.promptType === 1 && !D.ide.inputOperation,
  ));
  await run(c, 'Foo&¨1 2', 1);
  const tracers = () => c.execute(() => Object.values(D.ide.wins).filter((w) => w.tc).length);
  await c.waitUntil(async () => (await tracers()) === 2);
  const tabs = () => c.execute(() => Object.values(D.ide.wins).filter((w) => w.tc)
    .map((w) => [w.tid, w.container.tab.titleElement.text()]));
  await c.waitUntil(async () => (await tabs()).every(([tid, title]) => title === `Foo: ${tid}`));
  t.pass('each tracer tab is titled with its thread');

  await c.execute(() => {
    window.threadSends = [];
    window.threadReplies = [];
    window.threadWarnings = [];
    const { send } = D;
    D.send = (name, args) => {
      if (name === 'SetThread') window.threadSends.push(args.tid);
      return send(name, args);
    };
    const { ReplySetThread } = D.ide.handlers;
    D.ide.handlers.ReplySetThread = function reply(x) {
      window.threadReplies.push(x);
      return ReplySetThread.call(this, x);
    };
    const { warning } = toastr;
    toastr.warning = (...a) => {
      window.threadWarnings.push(a[0]);
      return warning.apply(toastr, a);
    };
  });
  // Either thread may be the current one, and the current thread's tab sends
  // nothing. The status that names it can still arrive here, so the other
  // thread's tab is found and clicked in one step.
  const other = await c.execute(() => {
    const w = Object.values(D.ide.wins).find((x) => x.tc && x.tid !== D.ide.threadId);
    w.container.tab.element.click();
    return w.tid;
  });
  t.deepEqual(await c.execute(() => window.threadSends), [other]);
  await c.waitUntil(async () => (await c.execute(() => window.threadReplies)).length > 0);
  // The interpreters to hand do not switch threads; the refusal is reported.
  const [reply] = await c.execute(() => window.threadReplies);
  t.is(reply.tid, other);
  const warnings = await c.execute(() => window.threadWarnings);
  if (reply.rc === other) t.deepEqual(warnings, []);
  else t.regex(warnings[0], /thread/i);
  // A thread switch produces no prompt, so a silent query still settles after
  // it. Its value is not checked: with other threads suspended the interpreter
  // prompts before the query's output arrives.
  t.true(await c.execute(() => D.silex('1+1').then(() => true, () => true)));
});
