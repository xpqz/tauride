const test = require('ava');
const {
  sessionLastLines, inWin, tfw, moveTo,
} = require('./_utils');
const { tauriOnly } = require('./_target');
// input: Task 5
const inputTest = tauriOnly(test);

tfw.init({ src: 'lb', interpreter: true });

test(
  'lb-show-hide',
  async (t) => {
    const { app } = t.context;
    const c = app.client;

    const lb = await c.$('#lb');
    await lb.waitForExist();

    const lbarVisible = await lb.isDisplayed({ withinViewport: true });
    await c.execute(inWin, 0, '<LBR>');
    t.is(await lb.isDisplayed({ withinViewport: true }), !lbarVisible);
    await c.execute(inWin, 0, '<LBR>');
    t.is(await lb.isDisplayed({ withinViewport: true }), lbarVisible);
  },
);

inputTest(
  'lb-hover',
  async (t) => {
    const { app } = t.context;
    const c = app.client;

    const lb = await c.$('#lb');
    await lb.waitForExist();

    let lbarVisible = await lb.isDisplayed({ withinViewport: true });
    if (!lbarVisible) {
      await c.execute(inWin, 0, '<LBR>');
      lbarVisible = await lb.isDisplayed({ withinViewport: true });
    }
    const lbPaw = await c.$('b=⍤');
    await moveTo(c, lbPaw);
    const lbTipBody = await c.$('#lb_tip_body');
    const lbTipDesc = await c.$('#lb_tip_desc');
    await lbTipBody.waitForDisplayed();
    t.true(await lbTipBody.isDisplayed({ withinViewport: true }));
    await c.waitUntil(
      async () => (await lbTipDesc.getText()).toUpperCase() === 'JOT DIAERESIS (⍤)',
      { timeout: 10000, timeoutMsg: 'Jot Diaeresis tooltip did not appear' },
    );
    t.is((await lbTipDesc.getText()).toUpperCase(), 'JOT DIAERESIS (⍤)');

    const lbTip = await c.$('#lb_tip');
    await moveTo(c, lbTip);
    await lbTip.waitForDisplayed();
    t.true(await lbTip.isDisplayed({ withinViewport: true }));
    const lbNbs = await c.$('b=\xA0');
    await moveTo(c, lbNbs);
    await lbTip.waitForDisplayed({ reverse: true });
    t.false(await lbTip.isDisplayed({ withinViewport: true }));
  },
);

test(
  'lb-click',
  async (t) => {
    const { app } = t.context;
    const c = app.client;

    const lb = await c.$('#lb');
    await lb.waitForExist();
    const lbPower = await c.$('b=⍣');
    await lbPower.click();
    await c.waitUntil(async () => (await c.execute(sessionLastLines, 1))[0].endsWith('⍣'), { timeout: 10000 });
    const r = await c.execute(sessionLastLines, 1);
    t.is(r[0].slice(-1), '⍣');
  },
);
