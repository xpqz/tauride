(() => {
  if (typeof D === 'undefined') return;
  // Preferences > Code
  // Is this now Preferences > General?

  let q; // DOM elements whose ids start with "code_", keyed by the rest of the id
  // The values of the groups of radio buttons. The id of a button has the group and the value.
  const CHOICES = {
    ac: ['off', 'classic', 'shell'],
    err: ['discard', 'keep', 'run'],
    cb: ['blink', 'smooth', 'phase', 'expand', 'solid'],
    rlh: ['none', 'gutter', 'line', 'all'],
    mmss: ['always', 'mouseover'],
  };
  const buttons = (group) => CHOICES[group].map((x) => q[`${group}_${x}`]);
  // It is undefined, which leaves a preference as it is, if the stored value is not in the group.
  const chosen = (group) => CHOICES[group].find((x) => q[`${group}_${x}`].checked);
  const choose = (group, value) => {
    CHOICES[group].forEach((x) => { q[`${group}_${x}`].checked = x === value; });
  };
  const updateAutocompletion = () => {
    q.acd.disabled = chosen('ac') !== 'classic';
    q.acl.disabled = chosen('ac') !== 'classic';
  };
  D.prf_tabs.code = {
    name: 'Code',
    init() {
      q = J.code;
      buttons('ac').forEach((x) => { x.onchange = updateAutocompletion; });
      q.mme.onchange = () => {
        q.mmrc.disabled = !q.mme.checked;
        buttons('mmss').forEach((x) => { x.disabled = !q.mme.checked; });
      };
      q.ph.onchange = () => {
        q.phs.disabled = !q.ph.checked;
        q.ph.checked && q.phs.select();
      };
      // A browser shows both as panes only.
      q.panes.hidden = !D.el;
      // The integration port (tauri/integration.md) exists in Tauride only.
      q.agent.hidden = !window.__RIDE__;
      // Confirm each action applies to control requests only.
      [q.agl_off, q.agl_observe, q.agl_control].forEach((x) => {
        x.onchange = () => { q.agk.disabled = !q.agl_control.checked; };
      });
    },
    load() {
      const p = D.prf;
      q.ast.checked = !!p.autoStart();
      q.mb.checked = !!p.matchBrackets();
      q.mme.checked = !!p.minimapEnabled();
      q.mmrc.checked = !!p.minimapRenderCharacters();
      choose('mmss', p.minimapShowSlider());
      q.acbr.checked = !!p.autoCloseBrackets();
      choose('ac', p.autocompletion());
      q.acd.value = p.autocompletionDelay();
      q.acl.value = p.autoCompleteCharacterLimit();
      q.bc.checked = !!p.blockCursor();
      choose('cb', p.cursorBlinking());
      q.coq.checked = !!p.connectOnQuit();
      choose('rlh', p.renderLineHighlight());
      q.apw.checked = !!p.autoPW();
      q.ph.checked = !!p.persistentHistory();
      q.phs.value = p.persistentHistorySize();
      q.vt.checked = !!p.valueTips();
      q.sh.checked = !!p.selectionHighlight();
      q.sqt.checked = !!p.squiggleTips();
      q.sls.value = p.sessionLogSize();
      choose('err', p.afterError());
      q.ssm.checked = !!p.showSessionMargin();
      q.sqp.checked = !!p.sqp();
      q.ss.checked = !!p.snippetSuggestions();
      q.plp.checked = !!p.protocolLogPane();
      q.sop.checked = !!p.statusOutputPane();
      const level = D.integrationLevel();
      q.agl_off.checked = level === null;
      q.agl_observe.checked = level === 'observe';
      q.agl_control.checked = level === 'control';
      q.agk.checked = !!p.agentConfirm();
      q.agk.disabled = level !== 'control';
      updateAutocompletion();
      q.mme.onchange();
    },
    activate() { q.mb.focus(); },
    save() {
      const p = D.prf;
      p.autoStart(q.ast.checked);
      p.blockCursor(q.bc.checked);
      p.cursorBlinking(chosen('cb'));
      p.matchBrackets(q.mb.checked);
      p.minimapEnabled(q.mme.checked);
      p.minimapRenderCharacters(q.mmrc.checked);
      p.minimapShowSlider(chosen('mmss'));
      p.autoCloseBrackets(q.acbr.checked);
      p.autocompletion(chosen('ac'));
      p.autoPW(q.apw.checked);
      p.autocompletionDelay(q.acd.value);
      p.autoCompleteCharacterLimit(q.acl.value);
      p.connectOnQuit(q.coq.checked);
      p.renderLineHighlight(chosen('rlh'));
      p.persistentHistory(q.ph.checked);
      p.persistentHistorySize(q.phs.value);
      p.valueTips(q.vt.checked);
      p.selectionHighlight(q.sh.checked);
      p.sessionLogSize(q.sls.value);
      p.afterError(chosen('err'));
      p.showSessionMargin(q.ssm.checked);
      p.squiggleTips(q.sqt.checked);
      p.sqp(q.sqp.checked);
      p.snippetSuggestions(q.ss.checked);
      p.protocolLogPane(q.plp.checked);
      p.statusOutputPane(q.sop.checked);
      if (q.agl_control.checked) D.setIntegrationLevel('control');
      else D.setIntegrationLevel(q.agl_observe.checked ? 'observe' : null);
      p.agentConfirm(q.agk.checked);
    },
    validate() {
      // An integer that fits in 32 bits, at least minX.
      const isInt = (x, minX) => {
        const n = +x;
        return Number.isInteger(n) && n >= -(2 ** 31) && n < 2 ** 31 && n >= minX;
      };
      if (!q.acd.disabled && !isInt(q.acd.value, 0)) return { msg: 'Autocompletion delay must be a non-negative integer.', el: q.acd };
      if (!q.acl.disabled && !isInt(q.acl.value, 0)) return { msg: 'Autocompletion after N characters must be a non-negative integer.', el: q.acl };
      if (q.ph.checked && !isInt(q.phs.value, 1)) return { msg: 'Persistent history size must be a positive integer.', el: q.phs };
      return null;
    },
  };
})();
