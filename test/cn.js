const test = require('ava');
const fs = require('node:fs');
const path = require('node:path');
const { Key } = require('webdriverio');
const {
  tfw, keys, resolveDyalog, setFieldValue,
} = require('./_utils');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'connection screen');

tfw.init({ src: 'cn' });

async function selectValue(c, selector, value) {
  await c.execute((select, choice) => {
    if (!Array.from(select.options).some((option) => option.value === choice)) throw new Error(`Missing connection option: ${choice}`);
    select.value = choice;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, await c.$(selector), value);
}

tauriTest(
  'cn-app-starts-ok',
  async (t) => {
    const { app } = t.context;
    const windows = await app.getWindowState();
    const win = windows.find((w) => w.label === 'main');
    t.truthy(win);
    t.false(win.minimized);
    t.false(win.devtoolsOpen);
    t.true(win.visible);
    let native;
    try {
      await app.client.waitUntil(async () => {
        native = (await app.getWindowState()).find((w) => w.label === 'main');
        return native && native.visible && native.width > 0 && native.height > 0;
      }, { timeout: 10000, timeoutMsg: 'Main window geometry did not become nonzero' });
    } catch (error) {
      error.message += `; last native state: ${JSON.stringify(native)}`;
      throw error;
    }
    t.true(native.width > 0);
    t.true(native.height > 0);
  },
);

tauriTest(
  'cn-fav-new',
  async (t) => {
    t.plan(4);
    const { app } = t.context;
    const c = app.client;
    await (await c.$('#cn_neu')).click();

    const favName = await c.$('#cn_fav_name');
    const favs = await c.$('#cn_favs .list_sel .name');

    t.is(await favName.getValue(), '');
    await favs.waitForExist();
    t.is(await favs.getText(), 'unnamed');
    await setFieldValue(c, favName, 'myFav');
    t.is(await favs.getText(), 'myFav');
    t.true(JSON.parse(fs.readFileSync(path.join(app.userData, 'Ride-4.8', 'connections.json'), 'utf8'))
      .some((connection) => connection.name === 'myFav'));
  },
);

tauriTest(
  'cn-fav-clone',
  async (t) => {
    t.plan(6);
    const { app } = t.context;
    const c = app.client;

    await (await c.$('#cn_neu')).click();
    await setFieldValue(c, await c.$('#cn_fav_name'), 'myFav');
    const cln = await c.$('#cn_cln');
    await cln.click();

    const favName = await c.$('#cn_fav_name');
    let favs = await c.$('#cn_favs .list_sel .name');

    t.is(await favName.getValue(), 'myFav (copy)');
    await favs.waitForExist();
    t.is(await favs.getText(), 'myFav (copy)');
    await setFieldValue(c, favName, 'myCopy');
    t.is(await favs.getText(), 'myCopy');

    await cln.click();
    t.is(await favName.getValue(), 'myCopy (copy)');
    favs = await c.$('#cn_favs .list_sel .name');
    await favs.waitForExist();
    t.is(await favs.getText(), 'myCopy (copy)');
    t.true(JSON.parse(fs.readFileSync(path.join(app.userData, 'Ride-4.8', 'connections.json'), 'utf8'))
      .some((connection) => connection.name === 'myCopy (copy)'));
  },
);

tauriTest(
  'cn-start-raw',
  async (t) => {
    t.plan(3);
    const { app } = t.context;
    const c = app.client;

    const cnNeu = await c.$('#cn_neu');
    await cnNeu.click();

    const cnType = await c.$('#cn_type');
    await selectValue(c, '#cn_type', 'start');
    t.is(await cnType.getValue(), 'start');

    const cnSubtype = await c.$('#cn_subtype');
    await selectValue(c, '#cn_subtype', 'raw');
    t.is(await cnSubtype.getValue(), 'raw');

    const executable = resolveDyalog();
    await selectValue(c, '#cn_exes', '');
    await setFieldValue(c, await c.$('#cn_exe'), executable);

    const cnGo = await c.$('#cn_go');
    await cnGo.click();

    const ide = await c.$('#ide .lm_tab.lm_active');
    await ide.waitForExist();
    t.is(await ide.getAttribute('title'), 'Session');
  },
);

tauriTest('Enter in a configuration field presses OK once', async (t) => {
  const c = t.context.app.client;
  await c.execute(async () => {
    await window.__TAURI__.window.getCurrentWindow().setFocus();
    window.goes = 0;
    I.cn_go.onclick = () => { window.goes += 1; return !1; };
  });
  await (await c.$('#cn_neu')).click();
  // The name and a drop-down list are not connection addresses; the host is.
  const fields = ['cn_fav_name', 'cn_type', 'cn_tcp_host'];
  for (let i = 0; i < fields.length; i++) {
    await (await c.$(`#${fields[i]}`)).waitForDisplayed(); // New shows the pane from a timer
    await c.execute((id) => { document.getElementById(id).focus(); }, fields[i]);
    await c.waitUntil(() => c.execute(
      (id) => document.hasFocus() && document.activeElement.id === id,
      fields[i],
    ), { timeoutMsg: `${fields[i]} did not take focus` });
    await keys(c, Key.Enter);
    await c.waitUntil(
      () => c.execute((n) => window.goes === n, i + 1),
      { timeoutMsg: `Enter in ${fields[i]} did not press OK once` },
    );
  }
  t.pass();
});

tauriTest('the button that Enter presses differs from the others by a line inside its edge', async (t) => {
  const c = t.context.app.client;
  await (await c.$('#cn_neu')).click();
  await (await c.$('#cn_go')).waitForDisplayed();
  const look = () => c.execute(() => [I.cn_go, I.cn_del].map((e) => {
    const s = getComputedStyle(e);
    return {
      colours: [s.color, s.backgroundColor],
      outline: s.outlineStyle === 'none' ? null : { colour: s.outlineColor, inside: parseFloat(s.outlineOffset) < 0 },
      shadow: s.boxShadow.includes('inset'),
    };
  }));
  const [ok, other] = await look();
  t.deepEqual(ok.colours, other.colours);
  t.deepEqual(ok.outline, { colour: ok.colours[0], inside: true });
  t.is(other.outline, null);
  await c.execute(() => I.cn_go.focus());
  await keys(c, Key.Shift); // the browser shows the focus once the keyboard is in use
  const [focused] = await look();
  t.false(focused.outline.inside, 'the focus has its own outline');
  t.true(focused.shadow, 'the line stays while the button has the focus');
});

tauriTest('New focuses the name field when the configuration pane is collapsed', async (t) => {
  const c = t.context.app.client;
  await c.execute(async () => {
    await window.__TAURI__.window.getCurrentWindow().setFocus();
    if ($(I.cn_rhs).is(':visible')) document.querySelector('#cn_favs .list_sel .cog').click();
  });
  await c.waitUntil(() => c.execute(() => $(I.cn_rhs).is(':hidden')), { timeoutMsg: 'The pane did not collapse' });
  await (await c.$('#cn_neu')).click();
  await c.waitUntil(
    () => c.execute(() => document.activeElement === I.cn_fav_name),
    { timeoutMsg: 'The name field did not take focus' },
  );
  await keys(c, 'abc');
  await c.waitUntil(() => c.execute(() => I.cn_fav_name.value === 'abc'));
  t.is(await c.execute(() => document.querySelector('#cn_favs .list_sel .name').textContent), 'abc');
});
