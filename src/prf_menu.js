// Preferences > Menu
{
  let ta; // the textarea
  D.prf_tabs.pmenu = {
    name: 'Menu',
    init() {
      ta = I.pmenu_ta;
      I.pmenu_rst.onclick = () => { ta.value = D.prf.menu.getDefault(); };
    },
    load() { ta.value = D.prf.menu(); },
    activate() { ta.scrollTop = 0; ta.selectionStart = 0; ta.selectionEnd = 0; ta.focus(); },
    save() { D.prf.menu(ta.value); },
    validate() {
      const r = D.menuDsl.validate(ta.value, D.parseMenuDSL);
      return r && { ...r, el: ta };
    },
  };
  // Commands that a saved menu may still list, and the expressions that replace them.
  const formerCommands = {
    BXQ: "{⍞←⍵}&⎕SE.UCMD'box ?'",
    BXH: "{⍞←⍵}&⎕SE.UCMD'box -??'",
    RWQ: "{⍞←⍵}&⎕SE.UCMD'rows ?'",
    RWH: "{⍞←⍵}&⎕SE.UCMD'rows -??'",
  };
  D.parseMenuDSL = (md) => { // md:menu description
    // A preference change rebuilds the menu (src/ide.js), so the radio group
    // shows the level at the time of parsing.
    const level = D.integrationLevel();
    const place = D.htmlPlace();
    const extraOpts = {
      ASW: { checkBoxPref: D.prf.autoStatus },
      LN: { checkBoxPref: D.prf.lineNums },
      TVO: { checkBoxPref: D.prf.fold },
      TVB: { checkBoxPref: D.prf.breakPts },
      TVF: { checkBoxPref: D.prf.fnLineNums },
      LBR: { checkBoxPref: D.prf.lbar },
      RBN: { checkBoxPref: D.prf.ribbon },
      TTB: { checkBoxPref: D.prf.showEditorToolbar },
      SBR: { checkBoxPref: D.prf.sbar },
      SSW: { checkBoxPref: D.prf.statusWindow },
      WRP: { checkBoxPref: D.prf.wrap },
      WSE: { checkBoxPref: D.prf.wse },
      THR: { checkBoxPref: D.prf.threads },
      SIS: { checkBoxPref: D.prf.sistack },
      TKP: { checkBoxPref: D.prf.tokens },
      DBG: { checkBoxPref: () => !!(D.prf.threads() || D.prf.sistack()) },
      // Checked while the pane is open. No preference holds that; src/ide.js rebuilds the
      // menu when it changes.
      GST: {
        checkBoxPref: () => !!(D.ide && D.ide.gettingStartedOpen && D.ide.gettingStartedOpen()),
      },
      POE: { checkBoxPref: D.prf.pauseOnError },
      AGO: { checkBoxPref: D.prf.agent },
      AGC: { checkBoxPref: D.prf.agentControl },
      AGN: { group: 'integration', checked: level === null },
      AGR: { group: 'integration', checked: level === 'observe' },
      AGF: { group: 'integration', checked: level === 'control' },
      HTW: { group: 'htmlOutput', checked: place === 'window' },
      HTM: { group: 'htmlOutput', checked: place === 'windows' },
      HTP: { group: 'htmlOutput', checked: place === 'pane' },
      HTS: { group: 'htmlOutput', checked: place === 'session' },
      AGK: { checkBoxPref: D.prf.agentConfirm, isEnabled: () => D.integrationLevel() === 'control' },
    };
    D.inlineTracingViews.forEach(([code]) => {
      extraOpts[code] = {
        isEnabled: () => !!(D.ide && D.ide.canInspectInline && D.ide.canInspectInline()),
      };
    });
    const cb = (cmd) => () => {
      const options = extraOpts[cmd];
      if (options && options.isEnabled && !options.isEnabled()) return;
      const f = D.commands[cmd];
      const w = (D.ide || {}).focusedWin || {};
      if (f) f(w.me);
      else if (D.ide[cmd]) D.ide[cmd]();
      else $.err(`Unknown command: ${cmd}`);
    };
    const vars = {
      browser: !D.el,
      local: D.isLocalInterpreter,
      mac: D.mac,
      win: D.win,
      rp21: !D.get_configuration_na,
      tauri: typeof window !== 'undefined' && !!window.__RIDE__, // the agent pairing port exists in Tauride only
      true: true,
    };
    // A saved menu may still list the removed Explain Last Error command (=AGE).
    return D.menuDsl.parse(md.replace(/^.*=AGE\b.*\r?\n?/gm, ''), vars, (h, { cmd, url, silex: expr }) => {
      const silex = expr || formerCommands[cmd];
      if (silex && !expr) { delete h.cmd; h.silex = silex; }
      if (silex) {
        h.isEnabled = () => !!(D.ide && D.ide.canRunOutputCommand && D.ide.canRunOutputCommand());
        h.action = () => { if (h.isEnabled()) D.runSilex(silex); };
      } else if (cmd) {
        h.action = cb(cmd);
      } else if (url) {
        h.action = D.openExternal.bind(D, url);
      }
      $.extend(h, extraOpts[cmd]);
    });
  };
}
