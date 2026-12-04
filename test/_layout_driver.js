// Reads the layout of a running app into a Snapshot (see test/_layout.js) and
// performs the model's actions on it. It needs no WebDriver module of its own:
// `app` is a TauriApplication whose `client` is the WebDriver session, or a fake
// with the same methods.

const { apply, check, withoutKnownBugs } = require('./_layout');

// Per app: `main` is the handle of the session window under test, `ids` maps
// the app's numeric pane tokens to the model's pane ids.
const states = new WeakMap();
const stateOf = (app) => {
  if (!states.has(app)) states.set(app, { main: 'main', ids: new Map() });
  return states.get(app);
};

const TIMEOUT = 10000;
const wait = (c, fn, message, ...args) => c.waitUntil(
  () => c.execute(fn, ...args),
  { timeout: TIMEOUT, interval: 100, timeoutMsg: message },
);

const sessionReady = () => !!(window.D && D.ide && D.ide.connected && D.ide.promptReceived
  && D.ide.promptType === 1 && !D.ide.inputOperation && D.ide.quiescent());

const tokenOf = (state, id) => {
  if (id === 'session') return '0';
  for (const [token, modelId] of state.ids) if (modelId === id) return token;
  throw new Error(`pane ${id} has no app token`);
};

const inMain = async (app) => {
  const state = stateOf(app);
  await app.client.switchToWindow(state.main);
  return state;
};

// Labels of the floating windows of this session, pooled or in use.
const floatingLabels = (app) => app.client.execute(
  () => (window.D && D.pwins ? D.pwins.map((p) => D.wm.get(p.bwId).label) : []),
);

// Runs `fn` in the window that holds the pane with `token`, then returns to the
// main window. Every handle is tried because only the owning window has the pane.
const inHolder = async (app, token, fn, ...args) => {
  const { client: c } = app;
  const state = await inMain(app);
  const handles = [state.main, ...await floatingLabels(app)];
  try {
    for (const h of handles) {
      await c.switchToWindow(h);
      const has = await c.execute(
        (t) => !!(window.D && D.ide && D.ide.wins[t] && D.ide.wins[t].container),
        token,
      );
      if (has) return { handle: h, result: await c.execute(fn, token, ...args) };
    }
    return null;
  } finally { await c.switchToWindow(state.main); }
};

const readIde = (ids) => {
  const rectOf = (n) => {
    const r = n.getBoundingClientRect();
    return {
      left: r.left, top: r.top, width: r.width, height: r.height,
    };
  };
  const out = {
    gl: [],
    panes: [],
    wins: [],
    activeElementPane: null,
    chrome: {
      lbar: false, sbar: false, menuBar: false, wse: false, dbg: false,
    },
  };
  const ide = window.D && D.ide;
  const shown = (id) => { const n = document.getElementById(id); return !!n && !n.hidden; };
  out.chrome.lbar = shown('lb');
  out.chrome.sbar = shown('sb');
  const menu = document.querySelector('.menu');
  out.chrome.menuBar = !!menu && menu.offsetHeight > 0;
  if (!ide || !ide.gl || !ide.gl.root) return out;
  const idOf = (token) => (+token === 0 ? 'session' : (ids[token] || `?${token}`));
  out.wins = Object.keys(ide.wins).filter((k) => +k !== 0).map(idOf);
  const active = document.activeElement;
  for (const item of ide.gl.root.getItemsByType('component')) {
    const name = item.componentName;
    const stack = item.parent;
    const isActive = !stack || !stack.getActiveContentItem || stack.getActiveContentItem() === item;
    const { display } = getComputedStyle(item.element[0]);
    let pane;
    if (name === 'win') {
      const token = item.config.componentState.id;
      const w = ide.wins[token];
      const id = idOf(token);
      out.gl.push(id);
      if (w && w.me && w.me.getDomNode) {
        const parent = w.me.getDomNode().parentElement;
        const info = w.me.getLayoutInfo();
        let kind = 'session';
        if (+token !== 0) kind = w.tc ? 'tracer' : 'editor';
        const sel = kind === 'editor' && w.me.getModel() ? w.me.getSelection() : null;
        pane = {
          id,
          kind,
          active: isActive,
          display,
          rect: isActive ? rectOf(parent) : {
            left: 0, top: 0, width: 0, height: 0,
          },
          monaco: isActive ? { width: info.width, height: info.height } : null,
          above: isActive && stack
            ? parent.getBoundingClientRect().top - stack.element[0].getBoundingClientRect().top
            : 0,
          text: kind === 'editor' && w.me.getModel() ? w.me.getModel().getValue() : '',
          selection: sel
            ? [sel.startLineNumber, sel.startColumn, sel.endLineNumber, sel.endColumn]
            : null,
          toolbar: null,
        };
        // Editors and tracers have a toolbar; it is only measurable in the active tab, and inline
        // inspection windows have none.
        if (kind !== 'session' && isActive && w.dom && !w.dom.classList.contains('inline-inspection')) {
          const tb = w.dom.getElementsByClassName('toolbar')[0];
          pane.toolbar = !!(tb && tb.offsetHeight > 0);
        }
        if (w.dom && w.dom.contains(active)) out.activeElementPane = id;
      }
    } else if (name === 'wse' || name === 'dbg') {
      out.gl.push(name);
      out.chrome[name] = true;
      const el = item.container.getElement()[0];
      pane = {
        id: name,
        kind: name,
        active: isActive,
        display,
        rect: isActive ? rectOf(el) : {
          left: 0, top: 0, width: 0, height: 0,
        },
        above: isActive && stack
          ? el.getBoundingClientRect().top - stack.element[0].getBoundingClientRect().top
          : 0,
        monaco: null,
        text: '',
        selection: null,
        toolbar: null,
      };
      if (el.contains(active)) out.activeElementPane = name;
    }
    if (pane) out.panes.push(pane);
  }
  return out;
};

const focusObservable = () => !(process.platform === 'linux' && process.env.DISPLAY && !process.env.RIDE_TEST_WM);

const collect = async (app) => {
  const c = app.client;
  const state = await inMain(app);
  const native = await app.getWindowState();
  const pooledLabels = await floatingLabels(app);
  const windows = [];
  try {
    for (const label of [state.main, ...pooledLabels]) {
      const st = native.find((w) => w.label === label);
      const visible = !!(st && st.visible);
      await c.switchToWindow(label);
      const ide = await c.execute(readIde, Object.fromEntries(state.ids));
      const size = await c.execute(() => ({
        width: window.innerWidth,
        height: window.innerHeight,
      }));
      windows.push({
        label,
        visible,
        focused: focusObservable() && st ? !!st.focused : null,
        pooled: label !== state.main && !visible,
        width: size.width,
        height: size.height,
        ide,
      });
    }
  } finally { await c.switchToWindow(state.main); }
  return { platform: process.platform, windows };
};

// Native message boxes cannot be seen from the page. Every window records the last one
// as window.__lastDialog and answers it with its cancel button, so that no native dialog
// is left open.
const recordDialogs = () => {
  const dialog = window.D && D.el && D.el.dialog;
  if (!dialog || dialog.__recording) return;
  dialog.__recording = true;
  const record = (o) => { window.__lastDialog = { title: (o && o.title) || '', message: (o && o.message) || '' }; };
  const answer = (o) => (o && o.cancelId >= 0 ? o.cancelId : 0);
  dialog.showMessageBox = (w, o) => { record(o); return Promise.resolve({ response: answer(o) }); };
  dialog.showMessageBoxSync = (w, o) => { record(o); return answer(o); };
};

const installDialogRecorders = async (app) => {
  const state = await inMain(app);
  const { client: c } = app;
  try {
    for (const h of [state.main, ...await floatingLabels(app)]) {
      await c.switchToWindow(h);
      await c.execute(recordDialogs);
    }
  } finally { await c.switchToWindow(state.main); }
};

const assertNoModal = async (app) => {
  const c = app.client;
  const state = await inMain(app);
  const labels = await floatingLabels(app);
  const floating = new Set(labels);
  try {
    for (const h of [state.main, ...labels]) {
      await c.switchToWindow(h);
      const last = await c.execute(() => {
        const d = window.__lastDialog;
        window.__lastDialog = null;
        return d || null;
      });
      if (last) throw new Error(`Unexpected dialog: ${last.title || last.message}`);
    }
  } finally { await c.switchToWindow(state.main); }
  const native = await app.getWindowState();
  const stray = native.find((w) => w.visible && w.label !== state.main && !floating.has(w.label));
  if (stray) throw new Error(`Unexpected dialog: ${stray.title || stray.label}`);
  const title = await c.execute(() => {
    const d = document.querySelector('.dlg:not([hidden])');
    return d ? ((d.querySelector('.dlg_title') || d).textContent || d.id || 'dialog').trim() : null;
  });
  if (title) throw new Error(`Unexpected dialog: ${title}`);
};

const settle = async (app) => {
  let previous;
  let since = 0;
  let result;
  await app.client.waitUntil(async () => {
    result = await collect(app);
    const serialized = JSON.stringify(result);
    if (serialized !== previous) { previous = serialized; since = Date.now(); }
    return Date.now() - since >= 400;
  }, { timeout: TIMEOUT, interval: 100, timeoutMsg: 'Layout did not settle' });
  return result;
};

const execLine = (c, line) => c.execute((s) => D.ide.exec([s], 0), line);

// The editor window `name` is open and has text focus, or the tracer window `name` is open.
// Resolves to its token.
const awaitEditor = async (app, name, tracer) => {
  const c = app.client;
  let token = null;
  await c.waitUntil(async () => {
    const state = await inMain(app);
    const handles = [state.main, ...await floatingLabels(app)];
    try {
      for (const h of handles) {
        await c.switchToWindow(h);
        token = await c.execute((n, tc) => {
          const w = D.ide && Object.values(D.ide.wins).find((e) => e.name === n && !!e.tc === tc
            && e.me && e.me.getModel && e.me.getModel() && !e.firstOpen && e.container);
          return w && (tc || w.me.hasTextFocus()) ? String(w.id) : null;
        }, name, tracer);
        if (token != null) return true;
      }
    } finally { await c.switchToWindow(state.main); }
    return false;
  }, { timeout: TIMEOUT, interval: 100, timeoutMsg: `${tracer ? 'tracer' : 'editor'} ${name} did not open with focus` });
  // A stop raises HadError; the session takes focus when its three events have been handled.
  if (tracer) await wait(c, () => D.ide.hadErr < 0, `tracer ${name} did not finish opening`);
  return token;
};

const closeWindowByLabel = (c, label) => c.execute(async (l) => {
  const win = await window.__TAURI__.webviewWindow.WebviewWindow.getByLabel(l);
  await win.close();
}, label);

const realClient = (app) => {
  const c = app.client;
  return {
    async newSession() {
      await inMain(app);
      const id = await c.execute(() => D.wm.newSession({ RIDE_SPAWN: D.lastSpawnedExe }));
      return `w${id}`;
    },
    async ready(label) {
      await c.waitUntil(
        async () => (await c.getWindowHandles()).includes(label),
        { timeout: TIMEOUT, timeoutMsg: `Session window ${label} did not open` },
      );
      await c.switchToWindow(label);
      await wait(c, sessionReady, `Session ${label} did not become ready`);
    },
    async close(label, observer) {
      await c.switchToWindow(observer);
      await closeWindowByLabel(c, label);
      await c.waitUntil(
        async () => !(await c.getWindowHandles()).includes(label),
        { timeout: TIMEOUT, timeoutMsg: `Session window ${label} did not close` },
      );
    },
    switchTo: (label) => c.switchToWindow(label),
    assertNoModal: () => assertNoModal(app),
  };
};

const PANE_FOCUS = (token) => {
  const w = D.ide && D.ide.wins[token];
  return !!(w && w.dom && w.dom.contains(document.activeElement));
};

const run = async (app, model, action, io) => {
  const state = stateOf(app);
  const c = app.client;
  if (action.type !== 'reconnect') await installDialogRecorders(app);
  const next = apply(model, action);
  const newId = `${action.type === 'openTracer' ? 'tr' : 'ed'}${model.step}`;
  switch (action.type) {
    case 'openEditor': {
      await inMain(app);
      await wait(c, sessionReady, 'Session was not ready for )ED');
      await execLine(c, `)ED ${action.name}`);
      state.ids.set(await awaitEditor(app, action.name, false), newId);
      break;
    }
    case 'openTracer': {
      const name = `T${model.step}`;
      await inMain(app);
      const step = async (line) => {
        await wait(c, sessionReady, `Session was not ready for ${line}`);
        await execLine(c, line);
      };
      await step(`⎕FX 'r←${name}' 'r←1' 'r←2'`);
      await step(`1 ⎕STOP '${name}'`);
      await step(name);
      const token = await awaitEditor(app, name, true);
      if (!state.ids.has(token)) state.ids.set(token, newId);
      break;
    }
    case 'close': {
      await inMain(app);
      const gone = (tokens) => c.waitUntil(
        () => c.execute((ts) => ts.every((t) => !D.ide.wins[t]), tokens),
        { timeout: TIMEOUT, interval: 100, timeoutMsg: `panes ${tokens} did not close` },
      );
      if (action.via === 'CAW') {
        const tokens = [...state.ids.keys()];
        await c.execute(() => D.commands.CAW());
        await gone(tokens);
        state.ids.clear();
      } else {
        const token = tokenOf(state, action.id);
        let found;
        if (action.via === 'button') {
          found = await inHolder(app, token, (t) => {
            const el = D.ide.wins[t].container.tab.closeElement[0];
            el.setAttribute('data-layout-close', t);
          });
          if (!found) throw new Error(`pane ${action.id} has no window`);
          await c.switchToWindow(found.handle);
          try { await (await c.$(`[data-layout-close="${token}"]`)).click(); } finally { await c.switchToWindow(state.main); }
        } else {
          found = await inHolder(app, token, (t, cmd) => {
            D.commands[cmd](D.ide.wins[t].me);
          }, action.via);
          if (!found) throw new Error(`pane ${action.id} has no window`);
        }
        await gone([token]);
        state.ids.delete(token);
      }
      break;
    }
    case 'togglePref':
      await inMain(app);
      await c.execute((n) => D.prf[n].toggle(), action.name);
      break;
    case 'maximise': {
      // eslint-disable-next-line no-use-before-define -- run and perform call each other
      if (model.maximised && model.maximised !== action.id) await perform(app, model, { type: 'restore' }, io);
      const token = tokenOf(state, action.id);
      const found = await inHolder(app, token, (t) => {
        D.ide.wins[t].container.parent.parent.toggleMaximise();
      });
      if (!found) throw new Error(`pane ${action.id} has no window`);
      await c.switchToWindow(found.handle);
      try {
        await wait(c, () => !!D.ide.gl._maximisedItem, `pane ${action.id} did not maximise`);
      } finally { await c.switchToWindow(state.main); }
      break;
    }
    case 'restore': {
      if (!model.maximised) break;
      const token = tokenOf(state, model.maximised);
      const found = await inHolder(app, token, () => {
        D.ide.gl._maximisedItem && D.ide.gl._maximisedItem.toggleMaximise();
      });
      if (!found) throw new Error(`pane ${model.maximised} has no window`);
      await c.switchToWindow(found.handle);
      try {
        await wait(c, () => !D.ide.gl._maximisedItem, 'maximised pane did not restore');
      } finally { await c.switchToWindow(state.main); }
      break;
    }
    case 'resize': {
      let handle = state.main;
      if (action.target !== 'main') {
        const found = await inHolder(app, tokenOf(state, action.target), () => true);
        if (!found) throw new Error(`pane ${action.target} has no window`);
        ({ handle } = found);
      }
      await c.switchToWindow(handle);
      try {
        await c.setWindowRect(null, null, action.width, action.height);
      } finally { await c.switchToWindow(state.main); }
      break;
    }
    case 'focus': {
      await inMain(app);
      await c.execute((t) => D.ide.wins[t].focus(), tokenOf(state, action.id));
      break;
    }
    case 'reconnect': {
      const old = state.main;
      const fresh = await io.newSession();
      await io.ready(fresh);
      await io.close(old, fresh);
      await io.switchTo(fresh);
      state.main = fresh;
      state.ids.clear();
      await app.refreshOwned();
      break;
    }
    default:
      throw new Error(`unknown action ${action.type}`);
  }
  // The model never lets the window get smaller than its panes need, but the app does not
  // grow it, so the driver does.
  if (action.type !== 'resize' && action.type !== 'reconnect'
    && (next.size.width !== model.size.width || next.size.height !== model.size.height)) {
    await inMain(app);
    await c.setWindowRect(null, null, next.size.width, next.size.height);
  }
  if (next.focus && action.type !== 'restore') {
    // The check reports focus that does not arrive; only wait for it here.
    const token = next.focus === 'session' ? '0' : tokenOf(state, next.focus);
    try {
      await app.client.waitUntil(async () => {
        const found = await inHolder(app, token, PANE_FOCUS).catch(() => null);
        return !!(found && found.result);
      }, { timeout: 3000, interval: 100, timeoutMsg: `focus did not reach ${next.focus}` });
    } catch (_) { /* reported by check */ }
  }
  await io.assertNoModal();
};

// Performs `action`, which the model applies to `model`, and waits for its effect.
const perform = async (app, model, action, client) => {
  const io = client || realClient(app);
  try {
    await run(app, model, action, io);
  } catch (error) {
    // A prompt that blocks the action is the cause, not the timeout it leads to.
    try { await io.assertNoModal(); } catch (dialog) {
      if (/^Unexpected dialog/.test(dialog.message)) {
        dialog.message += `\nThe action failed with: ${error.message}`;
        throw dialog;
      }
    }
    throw error;
  }
};

// Runs 1+1 in the session and, when floating windows are open, BXQ from one of them.
const sessionCheck = async (app, model) => {
  const c = app.client;
  const state = await inMain(app);
  const out = [];
  const mark = async () => { await wait(c, sessionReady, 'Session was not ready'); return c.execute(() => D.ide.wins[0].me.getModel().getLineCount()); };
  try {
    let before = await mark();
    await execLine(c, '1+1');
    await wait(
      c,
      (n) => D.ide.wins[0].me.getModel().getLinesContent().slice(n).some((l) => l.trim() === '2'),
      '1+1 did not print 2 in the session',
      before,
    );
    if (model.panes.some((p) => p.floating)) {
      const floating = model.panes.find((p) => p.floating);
      before = await mark();
      const found = await inHolder(app, tokenOf(state, floating.id), (t) => {
        D.commands.BXQ(D.ide.wins[t].me);
      });
      if (!found) out.push(`pane ${floating.id} has no window to run BXQ from`);
      else {
        await wait(
          c,
          (n) => D.ide.wins[0].me.getModel().getLinesContent().slice(n).some((l) => /box/i.test(l)),
          'BXQ from a floating window did not print in the session',
          before,
        );
      }
    }
  } catch (e) {
    out.push(`session check: ${e.message}`);
  }
  await inMain(app);
  return out;
};

// Sets Ride preferences and waits for the layout to settle.
const setPrefs = async (app, prefs) => {
  await app.client.execute((p) => { for (const k of Object.keys(p)) D.prf[k](p[k]); }, prefs);
  await settle(app);
};

// Clears the stack with → until ⎕SI is empty.
const clearStack = async (app) => {
  const c = app.client;
  for (let i = 0; i < 10; i++) {
    await wait(c, sessionReady, 'Session was not ready');
    const before = await c.execute(() => D.ide.wins[0].me.getModel().getLineCount());
    await c.execute(() => D.ide.exec(['⎕←\'SI:\',⍕≢⎕SI'], 0));
    let n = null;
    await c.waitUntil(async () => {
      n = await c.execute((b) => {
        const l = D.ide.wins[0].me.getModel().getLinesContent().slice(b).find((x) => /^SI:\d+$/.test(x.trim()));
        return l ? +l.trim().slice(3) : null;
      }, before);
      return n !== null;
    }, { timeout: TIMEOUT, interval: 100, timeoutMsg: 'SI count did not print' });
    if (!n) return;
    await c.execute(() => D.ide.exec(['→'], 0));
  }
  throw new Error('⎕SI did not clear');
};

// Checks `snap` against `m`. When another application holds the OS focus, gives the expected
// window the focus again and checks once more.
const checkSnapshot = async (app, m, prev, first) => {
  let snap = first;
  let messages = withoutKnownBugs(check(snap, m, prev), m);
  if (messages.some((x) => x.startsWith('os focus lost')) && m.focus) {
    await perform(app, m, { type: 'focus', id: m.focus });
    snap = await settle(app);
    messages = withoutKnownBugs(check(snap, m, prev), m);
  }
  return { messages, snap };
};

module.exports = {
  collect,
  perform,
  assertNoModal,
  installDialogRecorders,
  settle,
  sessionCheck,
  focusObservable,
  setPrefs,
  clearStack,
  checkSnapshot,
};
