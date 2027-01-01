(() => {
  if (typeof D === 'undefined') return;
  // Preferences > General
  const { whole } = D.prfCore;
  let q; // DOM elements whose ids start with "code_", keyed by the rest of the id
  let changed;
  // The commands that choose an integration level, by the rest of the id of its button.
  const LEVELS = { agl_off: 'AGN', agl_observe: 'AGR', agl_control: 'AGF' };
  const button = (level) => `agl_${level || 'off'}`;
  const showLevel = () => {
    const level = D.integrationLevel();
    Object.keys(LEVELS).forEach((x) => { q[x].checked = x === button(level); });
    q.agk.disabled = level !== 'control'; // it applies to control requests only
  };
  const chooseLevel = (level) => {
    const choose = () => { changed(D.commands[LEVELS[button(level)]]); showLevel(); };
    if (level !== 'control' || D.integrationLevel() === 'control') { choose(); return; }
    $.confirm(
      'Full control lets a connected program run APL in this session, and change and save code. Allow it?',
      'Integration',
      (yes) => { if (yes) choose(); else showLevel(); },
    );
  };
  D.prf_tabs.code = {
    name: 'General',
    prefs: ['agent', 'agentControl'],
    fields: {
      ac: 'autocompletion',
      acbr: 'autoCloseBrackets',
      acd: {
        pref: 'autocompletionDelay',
        check: whole(0, 'Autocompletion delay must be a non-negative integer.'),
      },
      acl: {
        pref: 'autoCompleteCharacterLimit',
        check: whole(0, 'Autocompletion after N characters must be a non-negative integer.'),
      },
      agk: 'agentConfirm',
      apw: 'autoPW',
      ast: 'autoStart',
      bc: 'blockCursor',
      cb: 'cursorBlinking',
      coq: 'connectOnQuit',
      mb: 'matchBrackets',
      mme: 'minimapEnabled',
      mmrc: 'minimapRenderCharacters',
      mmss: 'minimapShowSlider',
      ph: 'persistentHistory',
      plp: 'protocolLogPane',
      phs: {
        pref: 'persistentHistorySize',
        check: whole(1, 'Persistent history size must be a positive integer.'),
      },
      rlh: 'renderLineHighlight',
      sh: 'selectionHighlight',
      sls: {
        pref: 'sessionLogSize',
        check: whole(0, 'Session log size must be a non-negative integer.'),
      },
      sop: 'statusOutputPane',
      sqp: 'sqp',
      sqt: 'squiggleTips',
      ss: 'snippetSuggestions',
      ssm: 'showSessionMargin',
      vt: 'valueTips',
    },
    init(el, f) {
      q = J.code;
      changed = f;
      // A browser shows both as panes only.
      q.panes.hidden = !D.el;
      // The integration port (tauri/integration.md) exists in Tauride only.
      q.agent.hidden = !window.__RIDE__;
      q.ph.onchange = () => { this.update(); q.phs.disabled || q.phs.select(); };
    },
    load: showLevel,
    update() {
      q.acd.disabled = !q.ac_classic.checked;
      q.acl.disabled = !q.ac_classic.checked;
      q.phs.disabled = !q.ph.checked;
      q.mmrc.disabled = !q.mme.checked;
      [q.mmss_always, q.mmss_mouseover].forEach((x) => { x.disabled = !q.mme.checked; });
    },
    activate() { q.ast.focus(); },
    save(el) {
      if (el === q.agl_off) chooseLevel(null);
      else if (el === q.agl_observe) chooseLevel('observe');
      else if (el === q.agl_control) chooseLevel('control');
    },
    // Two preferences hold the level, which is chosen as a whole.
    restore({ agent, agentControl, ...others }) {
      Object.keys(others).forEach((k) => D.prf[k](others[k]));
      const control = agentControl === undefined ? D.prf.agentControl() : agentControl;
      const observe = agent === undefined ? D.prf.agent() : agent;
      const level = control ? 'control' : (observe && 'observe') || null;
      if (level !== D.integrationLevel()) chooseLevel(level);
    },
    reset() {
      Object.values(this.fields).map((f) => f.pref || f)
        .forEach((k) => D.prf[k](D.prf[k].getDefault()));
      if (D.integrationLevel()) chooseLevel(null);
    },
  };
})();
