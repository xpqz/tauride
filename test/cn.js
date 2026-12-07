const test = require('ava');
const fs = require('node:fs');
const path = require('node:path');
const { tfw, resolveDyalog, setFieldValue } = require('./_utils');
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
