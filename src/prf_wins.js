// Preferences > Trace/Edit
{
  const { whole } = D.prfCore;
  let q; // DOM elements whose ids start with "wins_", keyed by the rest of the id
  // A field for a number in the size and placement of floating windows.
  const place = (key, check) => ({
    pref: 'editWins', key, set: Number, check,
  });
  const anywhere = whole(-(2 ** 31), 'The position must be an integer.');
  D.prf_tabs.wins = {
    name: 'Trace/Edit',
    prefs: ['confirmations'],
    fields: {
      dce: 'doubleClickToEdit',
      set: 'showEditorToolbar',
      fw: 'floating',
      fit: 'filenameInTitle',
      fs: 'floatSingle',
      mm: 'editWinsRememberPos',
      sw: place('width', whole(400, 'Width must be at least 400.')),
      sh: place('height', whole(400, 'Height must be at least 400.')),
      px: place('x', anywhere),
      py: place('y', anywhere),
      ox: place('ox', whole(0, 'Offset x must be a non-negative integer.')),
      oy: place('oy', whole(0, 'Offset y must be a non-negative integer.')),
      io: 'indentOnOpen',
      ilf: 'ilf',
      // A negative number of spaces stands for no indentation.
      ai: { pref: 'indent', get: (x) => x >= 0, set: (on) => (on ? +q.isw.value : -1) },
      isw: {
        pref: 'indent',
        get: (x) => (x < 0 ? 4 : x),
        check: whole(0, 'Auto-indent must be a non-negative integer.'),
      },
      aim: { pref: 'indentMethods', get: (x) => x >= 0, set: (on) => (on ? +q.swm.value : -1) },
      swm: {
        pref: 'indentMethods',
        get: (x) => (x < 0 ? 2 : x),
        check: whole(0, 'Auto-indent in methods must be a non-negative integer.'),
      },
      icom: 'indentComments',
    },
    init(el, changed) {
      q = J.wins;
      if (!D.el) {
        D.prf.floating() && D.prf.floating(0);
        q.fw.disabled = true;
      }
      q.ai.onchange = () => { this.update(); q.isw.disabled || q.isw.select(); };
      q.aim.onchange = () => { this.update(); q.swm.disabled || q.swm.select(); };
      const del = () => {
        [...q.qns.selectedOptions].forEach((x) => x.remove());
        changed();
        return !1;
      };
      q.del.onclick = del;
      q.qns.onkeydown = (x) => (x.key === 'Delete' ? del() : !0);
      q.sel_all.onclick = () => {
        [...q.qns.options].forEach((x) => { x.selected = true; });
        return !1;
      };
    },
    load() {
      const conf = D.prf.confirmations();
      q.qns.innerHTML = Object.keys(conf).map((k) => `<option value="${+conf[k]}">${D.util.esc(k)}`).join('');
    },
    update() {
      const docked = !q.fw.checked;
      ['fit', 'fs', 'mm', 'sw', 'sh', 'px', 'py'].forEach((x) => { q[x].disabled = docked; });
      ['ox', 'oy'].forEach((x) => { q[x].disabled = docked || q.fs.checked; });
      const byInterpreter = !!+q.ilf.value;
      q.ai.disabled = byInterpreter;
      q.icom.disabled = byInterpreter;
      q.aim.disabled = !q.ai.checked;
      q.isw.disabled = !q.ai.checked;
      q.swm.disabled = !q.ai.checked || !q.aim.checked;
    },
    activate() { q.dce.focus(); },
    save() {
      const conf = {};
      [...q.qns.options].forEach((x) => { conf[x.label] = +x.value; });
      D.prf.confirmations(conf);
    },
  };
}
