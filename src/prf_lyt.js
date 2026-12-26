// Preferences > Keyboard
{
  const { geom, layouts } = D.kbds;
  const NK = 58; // NK:number of scancodes we are concerned with
  let model = {}; // dictionary: locale→[arrayOfAPLGlyphs,arrayOfShiftedAPLGlyphs]
  // q: DOM elements whose ids start with "lyt_" (for "LaYouT"), keyed by the rest of the id
  let q = {};
  // g[i][j]:the DOM element for key i and group j
  // (group 0 is bottom-left, 1 top-left, etc, for instance: eE∊⍷)
  const g = [];
  const tip = (x) => (x === ' ' ? 'Click to\nconfigure' : `U+${`000${x.charCodeAt(0).toString(16).toUpperCase()}`.slice(-4)}`);
  const updPfx = () => {
    const c = q.pfx.value[0] || D.prf.prefixKey.getDefault();
    q.spc_g1.textContent = c + q.spc_g1.textContent.slice(1);
    q.spc_g3.textContent = c + q.spc_g3.textContent.slice(1);
  };
  // every geometry ("mechanical layout") has a css class specifying the precise key arrangement
  const updGlyphs = () => { // apply model values to the DOM
    const lc = q.lc.value;
    const l = layouts[lc];
    const m = model[lc];
    if (!l) return;
    q.kbd.className = `lyt_geom_${geom[lc] || geom._}`;
    for (let i = 1; i < NK; i++) {
      const g0 = l[0][i];
      const g1 = m[0][i];
      const g2 = l[1][i];
      const g3 = m[1][i];
      if (g[i][0]) g[i][0].textContent = g0;
      if (g[i][1]) { g[i][1].value = g1; g[i][1].title = tip(g1); }
      if (g[i][2]) g[i][2].textContent = g2;
      if (g[i][3]) { g[i][3].value = g3; g[i][3].title = tip(g3); }
    }
  };
  const defaultGlyphs = (lc) => [layouts[lc][2].split(''), layouts[lc][3].split('')];
  // The preference holds the glyphs that differ from the defaults.
  const loadModel = () => {
    model = {};
    Object.keys(layouts).forEach((lc) => { model[lc] = defaultGlyphs(lc); });
    const pm = D.prf.prefixMaps();
    Object.keys(pm).forEach((lc) => {
      const v = pm[lc];
      if (layouts[lc]) {
        for (let i = 0; i < v.length; i += 2) {
          for (let j = 0; j < 2; j++) {
            const ix = layouts[lc][j].indexOf(v[i]);
            ix >= 0 && (model[lc][j][ix] = v[i + 1]);
          }
        }
      }
    });
  };
  const saveModel = () => {
    const h = {};
    Object.keys(model).forEach((lc) => {
      const m = model[lc];
      const l = layouts[lc];
      let s = '';
      const xs = l[0] + l[1];
      const ys = m[0].concat(m[1]).join('');
      const YS = l[2] + l[3];
      for (let i = 0; i < xs.length; i++) {
        const x = xs[i];
        const y = ys[i];
        const Y = YS[i];
        if (y !== Y) s += x + y;
      }
      s && (h[lc] = s);
    });
    D.prf.prefixMaps(h);
  };

  D.prf_tabs.lyt = {
    name: 'Keyboard',
    prefs: ['kbdLocale', 'prefixMaps'],
    fields: {
      pfx: {
        pref: 'prefixKey',
        check: (x) => (x.length === 1 ? null : 'The prefix key must be one character.'),
      },
      // "IME" is the key mapper in Windows;
      // there's a checkbox to enable Dyalog's keymap when Ride starts
      // That's done in prf.js which spawns an external process - see also ../windows-ime/readme
      ime: 'ime',
    },
    init(el, changed) {
      q = J.lyt;
      q.prnt.onclick = () => { D.prfPane.print(el); return !1; };
      q.lc.innerHTML = `<option>${Object.keys(layouts).sort().join('<option>')}`;
      const onChangeGlyph = (x) => {
        const e = x.target;
        const v = e.value.slice(-1) || ' ';
        e.value = v;
        e.title = tip(v);
        model[q.lc.value][+(e.className === 'lyt_g3')][+e.closest('.lyt_k').id.replace(/^lyt_/, '')] = v;
      };
      q.kbd.querySelectorAll('input').forEach((x) => {
        x.onfocus = () => { setTimeout(() => { x.select(); }, 1); };
        x.onchange = onChangeGlyph;
      });
      for (let i = 1; i < NK; i++) {
        g[i] = [];
        const e = J.lyt[i];
        for (let j = 0; j < 4; j++) g[i][j] = e.querySelector(`.lyt_g${j}`);
      }
      q.ime.hidden = !D.win;
      q.lc.onchange = () => {
        q.pfx.value = D.defaultPrefix(q.lc.value);
        changed(q.pfx);
        updGlyphs();
      };
      q.pfx.onkeyup = updPfx;
    },
    load() {
      q.lc.value = D.prf.kbdLocale();
      loadModel();
      updGlyphs();
    },
    update: updPfx,
    activate() { q.pfx.focus(); },
    save() {
      D.prf.kbdLocale(q.lc.value);
      saveModel();
    },
    // The glyphs of the other layouts stay as they are.
    reset() {
      const lc = q.lc.value;
      D.prf.prefixKey(D.defaultPrefix(lc));
      D.prf.ime(D.prf.ime.getDefault());
      model[lc] = defaultGlyphs(lc);
      saveModel();
    },
  };
}
