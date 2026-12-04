// The pure model behind the layout tests: a seeded generator, the state
// transitions of the layout, and the invariants every observed state must meet.
// It has no dependencies, so tests-node/layout-model.js runs it without a display.

/**
 * What the collector reads from the running app.
 * @typedef {{left:number, top:number, width:number, height:number}} Rect
 *   CSS px in the window's viewport.
 * @typedef {{
 *   id: string,
 *   kind: 'session'|'editor'|'tracer'|'wse'|'dbg',
 *   active: boolean,
 *   display: string,
 *   rect: Rect,
 *   monaco: {width:number, height:number}|null,
 *   text: string,
 *   selection: *,
 *   toolbar: boolean|null,
 *   above: number,
 * }} PaneSnapshot
 *   `id` is 'session', 'wse' or 'dbg' for those panes and the model pane id for editors
 *   and tracers. `active` is the active tab of its stack and `display` the computed
 *   display of the pane's element; an inactive tab must have 'none'. `rect` is the
 *   pane's content element, the parent that `monaco` (Monaco's layout size) is
 *   compared with; it is not measured for an inactive tab. `selection` is compared
 *   with JSON equality. `above` is the distance in px from the top of the pane's stack to
 *   `rect.top`: the tab header plus the editor toolbar. The row-gap check allows it
 *   between stacked panes, so it is 0 when absent. `toolbar` is whether the pane's own
 *   toolbar is shown, null where it is not measured: inactive tabs, inline inspection
 *   windows and the other kinds. Panes without the field count as not measured.
 * @typedef {{
 *   lbar:boolean, sbar:boolean, menuBar:boolean, wse:boolean, dbg:boolean,
 * }} Chrome  Presence of the language bar, status bar, HTML menu bar,
 *   Workspace Explorer and Debug panel.
 * @typedef {{
 *   gl: string[],
 *   panes: PaneSnapshot[],
 *   wins: string[],
 *   activeElementPane: string|null,
 *   chrome: Chrome,
 * }} IdeSnapshot
 *   `gl` lists the ids of the GoldenLayout components of that window. `wins` lists the
 *   ids in that window's `D.ide.wins` (the main window's include the proxies of
 *   floating editors). `activeElementPane` is the id of the pane that contains
 *   `document.activeElement`, or null.
 * @typedef {{
 *   label:string, visible:boolean, focused:boolean|null, pooled:boolean,
 *   width:number, height:number, ide:IdeSnapshot,
 * }} WindowSnapshot
 *   `width` and `height` are the viewport size. `focused` is the OS focus of the
 *   window, null when it cannot be observed (no window manager). `pooled` marks a
 *   floating window from the pool. The first window of a snapshot is the main window.
 * @typedef {{platform:string, windows:WindowSnapshot[]}} Snapshot
 *   `platform` is the Node platform name ('darwin', 'linux', 'win32').
 */

/* eslint-disable no-bitwise -- mulberry32 is defined on 32-bit integers */
const rng = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
/* eslint-enable no-bitwise */

// Greedy pairwise covering array. Each row starts from the first uncovered pair and
// fills the other factors with the value that covers the most uncovered pairs.
const coveringArray = (factors) => {
  const names = Object.keys(factors).sort();
  const key = (i, a, j, b) => `${i}:${a}|${j}:${b}`;
  const uncovered = new Set();
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      for (let a = 0; a < factors[names[i]].length; a++) {
        for (let b = 0; b < factors[names[j]].length; b++) uncovered.add(key(i, a, j, b));
      }
    }
  }
  const rows = [];
  while (uncovered.size) {
    const [i0, a0, j0, b0] = uncovered.values().next().value.split(/[:|]/).map(Number);
    const pick = new Array(names.length).fill(-1);
    pick[i0] = a0; pick[j0] = b0;
    for (let i = 0; i < names.length; i++) {
      if (pick[i] < 0) {
        let best = 0; let bestGain = -1;
        for (let a = 0; a < factors[names[i]].length; a++) {
          let gain = 0;
          for (let j = 0; j < names.length; j++) {
            if (j !== i && pick[j] >= 0
              && uncovered.has(i < j ? key(i, a, j, pick[j]) : key(j, pick[j], i, a))) gain += 1;
          }
          if (gain > bestGain) { best = a; bestGain = gain; }
        }
        pick[i] = best;
      }
    }
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) uncovered.delete(key(i, pick[i], j, pick[j]));
    }
    const row = {};
    names.forEach((n, i) => { row[n] = factors[n][pick[i]]; });
    rows.push(row);
  }
  return rows;
};

const MODES = ['docked', 'floatSingle', 'floatMany'];
const modePrefs = (mode) => {
  if (mode === 'docked') return { floating: false, floatSingle: false };
  if (mode === 'floatSingle') return { floating: true, floatSingle: true };
  if (mode === 'floatMany') return { floating: true, floatSingle: false };
  throw new Error(`unknown mode ${mode}`);
};

const PREFS = ['floating', 'floatSingle', 'editWinsRememberPos', 'wse', 'dbg', 'lbar', 'sbar', 'showEditorToolbar'];
const DEFAULT_PREFS = {
  floating: false,
  floatSingle: false,
  editWinsRememberPos: false,
  wse: false,
  dbg: false,
  lbar: true,
  sbar: true,
  showEditorToolbar: true,
};
const VIA = ['EP', 'QT', 'button', 'CAW'];
// Windows shorter than this are not walked: small-window behaviour is undecided (issue #106).
const MIN_HEIGHT = 520;
const WSE_WIDTH = 200;
const DBG_WIDTH = 300;
const COLUMN_WIDTH = 220;

const minSize = (model) => {
  const docked = model.panes.some((p) => p.kind === 'editor' && !p.floating);
  return {
    width: WSE_WIDTH
      * +!!model.prefs.wse
      + DBG_WIDTH
      * +!!model.prefs.dbg
      + COLUMN_WIDTH * (1 + +docked),
    height: MIN_HEIGHT,
  };
};

const initialModel = (prefs) => {
  const p = { ...DEFAULT_PREFS };
  for (const k of Object.keys(prefs || {})) p[k] = !!prefs[k];
  return {
    prefs: p,
    panes: [],
    maximised: null,
    size: {
      width: 1000,
      height: 700,
    },
    si: 0,
    step: 0,
    focus: null,
    bugLatch: {},
  };
};

// The window never gets smaller than the panes in it need.
const clamp = (model) => {
  const min = minSize(model);
  return {
    ...model,
    size: {
      width: Math.max(model.size.width, min.width),
      height: Math.max(model.size.height, min.height),
    },
  };
};

// Stacks that share a maximise in the main window: the session, the docked editors and the docked
// tracers. A floating pane has a window of its own, with its own maximise.
const stackOf = (panes, id) => {
  if (id === 'session') return 'session';
  const p = panes.find((q) => q.id === id);
  if (!p) return null;
  if (p.floating) return null;
  return p.kind === 'editor' ? 'editors' : 'tracers';
};

// Focusing a docked pane or the session outside the maximised main stack restores the main layout
// first (the focus() of ed.js and se.js). A floating pane is in another window's layout.
const reveal = (m, id) => {
  const target = stackOf(m.panes, id);
  const current = m.maximised && stackOf(m.panes, m.maximised);
  if (target && current && target !== current) m.maximised = null;
};

const apply = (model, action) => {
  const m = {
    ...model,
    prefs: { ...model.prefs },
    panes: model.panes.map((p) => ({ ...p })),
    size: { ...model.size },
    bugLatch: { ...model.bugLatch },
  };
  const id = `${action.type === 'openTracer' ? 'tr' : 'ed'}${model.step}`;
  m.step = model.step + 1;
  m.focus = null;
  switch (action.type) {
    case 'openEditor':
      // Ride bug #222: the first docked editor beside a docked tracer, with both panels open,
      // wraps the layout in a root row that squeezes the session.
      if (!m.prefs.floating && m.prefs.wse && m.prefs.dbg
        && m.panes.some((p) => p.kind === 'tracer' && !p.floating)
        && !m.panes.some((p) => p.kind === 'editor' && !p.floating)) m.bugLatch[222] = true;
      m.panes.push({
        id, kind: 'editor', name: action.name, floating: !!m.prefs.floating,
      });
      m.focus = id;
      reveal(m, id);
      break;
    case 'openTracer': {
      // SINGLETRACE: a second stop updates the open tracer instead of opening one.
      m.si += 1;
      let t = m.panes.find((p) => p.kind === 'tracer');
      if (!t) {
        t = {
          id, kind: 'tracer', name: action.name || 'trc', floating: !!m.prefs.floating,
        };
        m.panes.push(t);
      }
      // A stop raises HadError, which returns focus to the session once the tracer has mounted.
      // Only the session is focused: a tracer window does not call focus() as it opens.
      reveal(m, 'session');
      m.focus = 'session';
      break;
    }
    case 'close': {
      const closing = action.via === 'CAW' ? m.panes : m.panes.filter((p) => p.id === action.id);
      const wasFloating = closing.some((p) => p.floating);
      // Ride bug #248: a floating window closed while its pane is maximised keeps the maximised
      // layout, and the next pane opened in it does not fill it.
      if (closing.some((p) => p.floating && p.id === m.maximised)) m.bugLatch[248] = true;
      // Ride bug #249: in the single floating window, closing an editor beside the tracer stops
      // commands run from the tracer reaching the session.
      if (action.via !== 'CAW' && m.prefs.floatSingle
        && closing.some((p) => p.floating && p.kind === 'editor')
        && m.panes.some((p) => p.floating && p.kind === 'tracer')) m.bugLatch[249] = true;
      const ids = new Set(closing.map((p) => p.id));
      m.panes = m.panes.filter((p) => !ids.has(p.id));
      if (ids.has(m.maximised)) m.maximised = null;
      if (wasFloating && !m.panes.some((p) => p.floating)) m.focus = 'session';
      break;
    }
    case 'togglePref':
      m.prefs[action.name] = !m.prefs[action.name];
      break;
    case 'maximise':
      m.maximised = action.id;
      break;
    case 'restore':
      m.maximised = null;
      break;
    case 'resize': {
      const size = { width: action.width, height: action.height };
      if (action.target === 'main') m.size = size;
      else {
        const p = m.panes.find((q) => q.id === action.target);
        if (p) p.size = size;
      }
      break;
    }
    case 'focus':
      m.focus = action.id;
      reveal(m, action.id);
      break;
    case 'gesture':
      // A pointer gesture performed by a test: the layout changes outside the model's actions.
      // `focus` is the pane that should hold the keyboard focus afterwards.
      m.focus = action.focus || null;
      break;
    case 'reconnect':
      m.bugLatch = {};
      m.panes = [];
      m.si = 0;
      m.maximised = null;
      break;
    default:
      throw new Error(`unknown action ${action.type}`);
  }
  return clamp(m);
};

const pickWeighted = (items, random) => {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = random() * total;
  for (const [v, w] of items) { r -= w; if (r < 0) return v; }
  return items[items.length - 1][0];
};
const pickOf = (list, random) => list[Math.floor(random() * list.length)];

const nextAction = (model, random) => {
  const choices = [
    ['openEditor', 3], ['openTracer', 2], ['togglePref', 2], ['resize', 2], ['reconnect', 0.3],
  ];
  if (model.panes.length) choices.push(['close', 2], ['focus', 1]);
  if (!model.maximised) choices.push(['maximise', 1]);
  else choices.push(['restore', 1]);
  const type = pickWeighted(choices, random);
  switch (type) {
    case 'openEditor': return { type, name: `E${model.step}` };
    case 'openTracer': return { type };
    case 'close': return { type, id: pickOf(model.panes, random).id, via: pickOf(VIA, random) };
    case 'togglePref': return { type, name: pickOf(PREFS, random) };
    case 'maximise': return { type, id: pickOf(['session', ...model.panes.map((p) => p.id)], random) };
    case 'resize': {
      const floating = model.panes.filter((p) => p.floating);
      const target = floating.length && random() < 0.4 ? pickOf(floating, random).id : 'main';
      const min = minSize(model);
      return {
        type,
        target,
        width: min.width + Math.floor(random() * 600),
        height: min.height + Math.floor(random() * 300),
      };
    }
    case 'focus': return { type, id: pickOf(['session', ...model.panes.map((p) => p.id)], random) };
    default: return { type };
  }
};

const walk = (seed, steps) => {
  const random = rng(seed);
  let model = initialModel(modePrefs('docked'));
  const actions = [];
  for (let i = 0; i < steps; i++) {
    const action = nextAction(model, random);
    actions.push(action);
    model = apply(model, action);
  }
  return actions;
};

// The preference matrix: a pairwise covering array over the window mode, every other layout
// preference and how the first editor closes. Each row runs matrixScript(row) in one app.
const MATRIX_FACTORS = {
  mode: MODES,
  editWinsRememberPos: [0, 1],
  wse: [0, 1],
  dbg: [0, 1],
  lbar: [0, 1],
  sbar: [0, 1],
  showEditorToolbar: [0, 1],
  via: VIA,
};
const matrixRows = () => coveringArray(MATRIX_FACTORS);
const matrixPrefs = (row) => ({
  ...modePrefs(row.mode),
  editWinsRememberPos: row.editWinsRememberPos,
  wse: row.wse,
  dbg: row.dbg,
  lbar: row.lbar,
  sbar: row.sbar,
  showEditorToolbar: row.showEditorToolbar,
});
// Two editors and a tracer, a maximise and restore of the first editor, a resize of the main
// window to just above its minimum, the focus back on the session, the first editor closed by the
// row's route, and a third editor, which opens where editWinsRememberPos says.
const matrixScript = (row) => {
  let m = initialModel(matrixPrefs(row));
  const actions = [];
  const add = (action) => { actions.push(action); m = apply(m, action); };
  add({ type: 'openEditor', name: 'Row1' });
  add({ type: 'openTracer' });
  add({ type: 'openEditor', name: 'Row2' });
  const first = m.panes[0].id;
  add({ type: 'maximise', id: first });
  add({ type: 'restore' });
  const min = minSize(m);
  add({
    type: 'resize', target: 'main', width: min.width + 150, height: min.height + 80,
  });
  add({ type: 'focus', id: 'session' });
  add({ type: 'close', id: first, via: row.via });
  add({ type: 'openEditor', name: 'Row3' });
  return actions;
};

const LAYOUT_ACTIONS = new Set(['openEditor', 'openTracer', 'close', 'maximise', 'restore', 'resize', 'reconnect']);
const LAYOUT_PREFS = new Set(['floating', 'wse', 'dbg']);
const heavyStep = (action, index) => LAYOUT_ACTIONS.has(action.type)
  || (action.type === 'togglePref' && LAYOUT_PREFS.has(action.name))
  || index % 5 === 4;

const SIZE_TOL = 2; // px, as test/window-layout.js
const EDGE_TOL = 5;
const MIN_PANE = 100;
const GAP_TOL = 8; // splitters are narrower than this
const PANELS = new Set(['wse', 'dbg']);
const SIZED = new Set(['session', 'editor', 'tracer']);
const SBAR_ALLOWANCE = 40;

const right = (r) => r.left + r.width;
const bottom = (r) => r.top + r.height;
const overlaps = (a, b) => Math.min(right(a), right(b)) - Math.max(a.left, b.left) > SIZE_TOL
  && Math.min(bottom(a), bottom(b)) - Math.max(a.top, b.top) > SIZE_TOL;

// Largest uncovered stretch between the start and the end of the intervals.
const largestGap = (intervals) => {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let reach = sorted[0][1];
  let gap = 0;
  for (const [s, e] of sorted) { gap = Math.max(gap, s - reach); reach = Math.max(reach, e); }
  return gap;
};

const checkWindow = (w, model, platform, isMain, out) => {
  const at = `window ${w.label}`;
  const { ide } = w;
  const maximisedHere = model.maximised && ide.panes.some((p) => p.id === model.maximised);
  // Only the maximised stack is visible; otherwise the active tab of each stack.
  const visible = ide.panes.filter((p) => p.active && (!maximisedHere || p.id === model.maximised));
  for (const p of ide.panes) {
    if (!p.active && p.display !== 'none') out.push(`${at}: inactive tab visible: ${p.id} (display ${p.display})`);
    if (p.active && !maximisedHere && p.display === 'none') out.push(`${at}: active pane hidden: ${p.id}`);
  }
  for (const p of visible) {
    const { width, height } = p.rect;
    if (PANELS.has(p.kind)) {
      if (!(width > 0 && height > 0)) out.push(`${at}: pane ${p.id} has no size`);
    } else if (SIZED.has(p.kind) && (width < MIN_PANE - SIZE_TOL || height < MIN_PANE - SIZE_TOL)) {
      out.push(`${at}: pane ${p.id} too small (${width}x${height})`);
    }
    if (p.monaco && (Math.abs(p.monaco.width - width) > SIZE_TOL
      || Math.abs(p.monaco.height - height) > SIZE_TOL)) {
      out.push(`${at}: monaco layout ${p.monaco.width}x${p.monaco.height} differs from pane ${p.id} ${width}x${height}`);
    }
  }
  for (let i = 0; i < visible.length; i++) {
    for (let j = i + 1; j < visible.length; j++) {
      if (overlaps(visible[i].rect, visible[j].rect)) out.push(`${at}: panes ${visible[i].id} and ${visible[j].id} overlap`);
    }
  }
  if (visible.length) {
    const rs = visible.map((p) => p.rect);
    const minLeft = Math.min(...rs.map((r) => r.left));
    const maxRight = Math.max(...rs.map(right));
    const minTop = Math.min(...rs.map((r) => r.top));
    const maxBottom = Math.max(...rs.map(bottom));
    if (largestGap(rs.map((r) => [r.left, right(r)])) > GAP_TOL) out.push(`${at}: empty column between panes`);
    if (largestGap(visible.map((p) => [p.rect.top - (p.above || 0), bottom(p.rect)])) > GAP_TOL) out.push(`${at}: empty row between panes`);
    const bottomSlack = ide.chrome.sbar ? SBAR_ALLOWANCE : EDGE_TOL;
    if (minLeft > EDGE_TOL || Math.abs(maxRight - w.width) > EDGE_TOL
      || minTop < -EDGE_TOL || maxBottom > w.height + EDGE_TOL
      || maxBottom < w.height - bottomSlack) {
      out.push(`${at}: IDE does not fill the viewport ${w.width}x${w.height}`
        + ` (panes span ${minLeft},${minTop} to ${maxRight},${maxBottom})`);
    }
  }
  if (isMain) {
    const expect = (name, present, label) => {
      if (ide.chrome[name] !== !!present) out.push(`${at}: ${label} ${present ? 'missing' : 'present but disabled'}`);
    };
    expect('lbar', model.prefs.lbar, 'language bar');
    expect('sbar', model.prefs.sbar, 'status bar');
    expect('wse', model.prefs.wse, 'workspace explorer');
    expect('dbg', model.prefs.dbg, 'debug panel');
    expect('menuBar', platform !== 'darwin', 'menu bar');
  } else {
    if (ide.chrome.wse) out.push(`${at}: workspace explorer in a floating window`);
    if (ide.chrome.dbg) out.push(`${at}: debug panel in a floating window`);
  }
  // The toolbar belongs to each editor and tracer pane; `toolbar` is null where it was not measured
  // (inactive tabs, inline inspection windows, other kinds).
  for (const p of ide.panes) {
    if (p.toolbar === true && !model.prefs.showEditorToolbar) out.push(`${at}: toolbar present but disabled in ${p.id}`);
    if (p.toolbar === false && model.prefs.showEditorToolbar && visible.includes(p)) out.push(`${at}: toolbar missing in ${p.id}`);
  }
};

const check = (snapshot, model, previous) => {
  const out = [];
  const { windows, platform } = snapshot;
  const main = windows[0];
  const visibleWins = windows.filter((w) => w.visible);
  for (const w of visibleWins) checkWindow(w, model, platform, w === main, out);

  // Bookkeeping.
  const open = model.panes;
  const mainWins = new Set(main.ide.wins);
  for (const p of open) {
    if (!mainWins.has(p.id)) out.push(`pane ${p.id} missing from the main window's wins`);
    const homes = p.floating ? visibleWins.filter((w) => w !== main) : [main];
    if (!homes.some((w) => w.ide.gl.includes(p.id))) {
      out.push(`pane ${p.id} has no GoldenLayout component in a visible ${p.floating ? 'floating' : 'main'} window`);
    }
  }
  const known = new Set(open.map((p) => p.id));
  for (const id of mainWins) if (!known.has(id)) out.push(`unexpected wins entry ${id}`);
  const floatingOpen = open.some((p) => p.floating);
  for (const w of windows) {
    if (w.pooled && !w.visible && (w.ide.gl.length || w.ide.wins.length || w.ide.panes.length)) {
      out.push(`hidden pooled window ${w.label} is not empty`);
    }
  }
  if (!floatingOpen && visibleWins.some((w) => w !== main)) {
    out.push('floating window visible with no floating pane open');
  }

  // Focus.
  if (model.focus) {
    const owner = visibleWins.find((w) => w.ide.panes.some((p) => p.id === model.focus));
    if (owner) {
      if (owner.ide.activeElementPane !== model.focus) {
        out.push(`focus: activeElement is in ${owner.ide.activeElementPane} not ${model.focus}`);
      }
      if (owner.focused === false) {
        // No Tauride window has the OS focus: another application took it, which is not a Ride
        // fault.
        out.push(visibleWins.every((w) => w.focused === false)
          ? `os focus lost to another application (expected ${owner.label} for ${model.focus})`
          : `focus: window ${owner.label} is not focused for ${model.focus}`);
      }
    }
  }

  // Editor text and selection stay as they were.
  if (previous) {
    for (const w of windows) {
      const before = previous.windows.find((x) => x.label === w.label);
      for (const p of before ? w.ide.panes : []) {
        const q = before.ide.panes.find((x) => x.id === p.id);
        if (q && p.kind === 'editor' && q.kind === 'editor') {
          if (p.text !== q.text) out.push(`editor ${p.id}: text changed`);
          if (JSON.stringify(p.selection) !== JSON.stringify(q.selection)) out.push(`editor ${p.id}: selection changed`);
        }
      }
    }
  }
  return out;
};

// Messages caused by Ride bugs that have an issue and a reproducer in test/layout-regressions.js.
// Each predicate matches only that bug's symptom, once the model has recorded its trigger
// (`bugLatch`) where the symptom outlasts the action that caused it.
// The session pane's size, the viewport it should fill, and overlaps with it.
const sessionSizeSymptom = (message) => /^window \S+: pane session too small/.test(message)
  || /does not fill the viewport/.test(message)
  || /panes (session and \S+|\S+ and session) overlap/.test(message);
const KNOWN_BUGS = [
  // Reproducer: '#222 a docked editor opening beside the docked tracer squeezes the session'.
  { issue: 222, matches: (message, model) => !!model.bugLatch[222] && sessionSizeSymptom(message) },
  // Reproducer: '#248 a floating editor opened after a maximised one closed does not fill its
  // window'.
  {
    issue: 248,
    matches: (message, model) => !!model.bugLatch[248]
      && /^window w\d+: IDE does not fill the viewport/.test(message),
  },
  // Reproducer: '#249 BXQ from the floating tracer fails after the editor beside it closes'.
  {
    issue: 249,
    matches: (message, model) => !!model.bugLatch[249]
      && message === 'session check: BXQ from a floating window did not print in the session',
  },
];
const withoutKnownBugs = (messages, model) => messages.filter(
  (x) => !KNOWN_BUGS.some((b) => b.matches(x, model)),
);

module.exports = {
  KNOWN_BUGS,
  withoutKnownBugs,
  rng,
  coveringArray,
  MODES,
  modePrefs,
  MATRIX_FACTORS,
  matrixRows,
  matrixPrefs,
  matrixScript,
  initialModel,
  minSize,
  nextAction,
  apply,
  walk,
  heavyStep,
  check,
};
