{
// Preferences > Shortcuts

  let loadedKeys;
  let loadedEffective;
  let q; // DOM elements whose ids start with "shc_", keyed by the rest of the id
  const updDups = () => { // check for duplicates and make them show in red
    const a = [...q.tbl_wr.querySelectorAll('.shc_text')];
    const dup = D.prfShcCore.duplicateFlags(a.map((k) => k.title), D.canonicalShortcut);
    a.forEach((k, i) => k.classList.toggle('shc_dup', dup[i]));
  };
  const getKeystroke = (b, f) => { // b:"+" button,f:callback
    const e = document.createElement('div');
    e.className = 'shc_editor';
    let r; // r:result
    let me;
    const meta = new Set(['Shift', 'Alt', 'Ctrl', 'Cmd', 'Meta', 'Win']);
    const close = () => {
      me.dispose();
      e.parentNode.removeChild(e);
      D.suspendMenuKeys && D.suspendMenuKeys(false);
      f(r);
    };
    const upd = (x) => { // update displayed text for new keystroke as you hold down/release keys
      const kn = monaco.KeyCode[x.keyCode];
      const be = x.browserEvent;
      const isMeta = meta.has(kn);
      // the key left of 1 on ISO Mac layouts has the Backquote key code but is labelled §
      const kl = kn === 'Backquote' && be.key === '§' ? '§' : D.keyMap.labels[kn];
      const s = [
        x.ctrlKey ? 'Ctrl' : '',
        x.shiftKey && (be.type === 'keydown' || be.which) ? 'Shift' : '',
        // eslint-disable-next-line no-nested-ternary
        x.altKey ? (D.mac ? 'Option' : 'Alt') : '',
        // eslint-disable-next-line no-nested-ternary
        x.metaKey ? (D.mac ? 'Cmd' : (D.win ? 'Win' : 'Meta')) : '',
        isMeta ? '' : kl,
      ].filter((k) => k).join('+');
      me.setValue(s || 'Press keystroke...');
      if (!isMeta) {
        r = (x.keyCode === monaco.KeyCode.KEY_IN_COMPOSITION || !D.keyMap.labels[kn]) ? '' : s;
        close();
        // The focus went with the editor. The page needs it to hear Escape.
        I.shc.focus({ preventScroll: true });
      }
      x.preventDefault(); x.stopPropagation(); return !1;
    };
    me = monaco.editor.create(e, {
      acceptSuggestionOnCommitCharacter: false,
      acceptSuggestionOnEnter: 'off',
      autoClosingBrackets: 'never',
      automaticLayout: true,
      autoIndent: 'none',
      contextmenu: false,
      cursorStyle: D.prf.blockCursor() ? 'block' : 'line',
      cursorBlinking: D.prf.cursorBlinking(),
      folding: false,
      fontFamily: 'apl',
      fontSize: 16,
      glyphMargin: false,
      lineNumbers: 'off',
      matchBrackets: 'never',
      minimap: { enabled: false },
      mouseWheelZoom: false,
      guides: { indentation: false },
      renderLineHighlight: 'none',
      scrollbar: { horizontal: 'hidden', vertical: 'hidden' },
      suggestOnTriggerCharacters: false,
      wordBasedSuggestions: 'off',
      value: 'Press keystroke...',
    });
    me.onKeyDown(upd); me.onKeyUp(upd);
    me.onDidBlurEditorText(close);
    b.parentNode.insertBefore(e, b);
    D.suspendMenuKeys && D.suspendMenuKeys(true);
    me.focus();
  };
  const keyLabels = {
    Ctrl: '⌃',
    Shift: '⇧',
    Option: '⌥',
    Cmd: '⌘',
  };
  const keyHTML = (x) => {
    const keys = D.prfShcCore.splitStroke(x);
    const btns = keys.map((k) => (
      `<div class=shc_key_btn>${D.mac ? (keyLabels[k] || k) : k}</div>`
    )).join('+');
    return `<span class=shc_key><span class=shc_text title="${keys.join('+')}">${btns}</span>`
      + '<a href=# class=shc_del title="Remove shortcut">×</a></span> ';
  };
  const updSC = () => {
    const a = q.tbl_wr.querySelectorAll('tr');
    const s = q.sc.value.toLowerCase();
    let empty = 1;
    q.sc_clr.hidden = !s;
    for (let i = 0; i < a.length; i++) {
      let h = [...a[i].childNodes].map((n) => n.textContent).join(' ').toLowerCase().indexOf(s) < 0
        && !a[i].querySelectorAll('.shc_dup').length;
      if (q.defined.checked) {
        const v = a[i].querySelector('.shc_val');
        h = h || !a[i].querySelectorAll('.shc_key').length || (v && !v.value);
      }
      a[i].hidden = h;
      empty = empty && h;
    }
    q.no_res.hidden = !empty;
  };
  const loadFrom = (h) => {
    const { scrollTop } = q.tbl_wr;
    loadedKeys = { ...h };
    loadedEffective = D.effectiveKeys(h);
    let html = '<table>';
    const { cmds } = D;
    const pfKey = (c) => `<input class=shc_val id=shc_val_${c}`
      + ' placeholder="(<CMD>|text)*"'
      + ' title="Sequence of commands (command code in angle brackets) to execute and/or text to type">';
    for (let i = 0; i < cmds.length; i++) {
      const x = cmds[i];
      const [c, s] = x; // c:code,s:description
      html += `<tr data-code=${c}>`
        + `<td class=shc_code>${c}`
        // pfkeys show an <input> for the commands mapped to them
        + `<td>${s || pfKey(c)}`
        + `<td id=shc_itm_${c}>${loadedEffective[c].map(keyHTML).join('')}`
        + '<button class=shc_add title="Add shortcut"><span class="fas fa-plus"></span></button>'
        + `<td><button class=shc_rst title="Reset &quot;${c}&quot; to its defaults"><span class="fas fa-undo-alt"></span></button>`;
    }
    q.tbl_wr.innerHTML = `${html}</table>`;
    const a = D.prf.pfkeys();
    for (let i = 1; i <= 48; i++) document.getElementById(`shc_val_PF${i}`).value = a[i] || '';
    updDups();
    if (q.sc.value || q.defined.checked) updSC();
    q.tbl_wr.scrollTop = scrollTop;
  };
  const updKeys = (x) => {
    D.keyMap.dyalog = D.prfShcCore.invertKeys(D.effectiveKeys(x));
  };
  D.prf.keys(updKeys);
  // Editors bind their keys from this map when they are created.
  updKeys(D.prf.keys());

  D.prf_tabs.shc = {
    name: 'Shortcuts',
    prefs: ['keys', 'pfkeys'],
    init(t, changed) {
      q = J.shc;
      q.prnt.onclick = () => { D.prfPane.print(t); return !1; };
      t.onmouseover = (e) => {
        const u = e.target.closest('.shc_del');
        if (u) u.parentNode.className += ' shc_del_hvr';
      };
      t.onmouseout = (e) => {
        const u = e.target.closest('.shc_del');
        const p = u && u.parentNode;
        if (p) p.className = p.className.replace(/(^|\s+)shc_del_hvr($|\s+)/, ' ');
      };
      t.onclick = (e) => {
        let u = e.target.closest('.shc_del');
        let p = u && u.parentNode; // the [x] button next to a keystroke
        if (p) { p.parentNode.removeChild(p); changed(); return !1; }
        u = e.target.closest('.shc_add');
        p = u && u.parentNode; // the [+] button
        if (p) {
          getKeystroke(u, (k) => {
            if (!k) return;
            u.insertAdjacentHTML('beforebegin', keyHTML(k));
            changed();
          });
          return !1;
        }
        u = e.target.closest('.shc_rst');
        p = u && u.parentNode; // the [↶] button ("reset")
        if (p) {
          const tr = u.closest('tr');
          const c = tr.dataset.code;
          delete loadedKeys[c];
          for (let i = 0; i < D.cmds.length; i++) {
            if (D.cmds[i][0] === c) {
              const a = tr.getElementsByClassName('shc_key');
              for (let j = a.length - 1; j >= 0; j--) a[j].parentNode.removeChild(a[j]);
              tr.querySelector('.shc_add').insertAdjacentHTML('beforebegin', D.cmds[i][2].map(keyHTML).join(''));
            }
          }
          changed();
          return !1;
        }
        return true;
      };
      // Searching changes which rows are shown, and no preference.
      const search = (e) => { updSC(); e.stopPropagation(); };
      q.sc.onkeyup = updSC; q.sc.onchange = search;
      q.sc_clr.onclick = () => { // [x] button to clear search
        q.sc_clr.hidden = 1;
        q.sc.value = '';
        updSC();
        q.sc.focus();
        return !1;
      };
      q.defined.onchange = search;
    },
    load() { loadFrom(D.prf.keys()); },
    // A keystroke does one thing, so no shortcuts are saved while there are duplicates.
    save(el) {
      const texts = [''];
      for (let i = 1; i <= 48; i++) texts.push(document.getElementById(`shc_val_PF${i}`).value);
      D.prf.pfkeys(texts);
      updDups();
      const dup = q.tbl_wr.getElementsByClassName('shc_dup');
      if (dup.length) {
        return {
          msg: 'Duplicate shortcuts. Changes to shortcuts take effect once there are none.',
          el: q.tbl_wr,
          show() { dup[0].closest('tr').scrollIntoView({ block: 'center' }); },
        };
      }
      const edited = {};
      const a = $('[id^=shc_itm_]', q.tbl_wr);
      for (let i = 0; i < a.length; i++) {
        const cmdName = a[i].id.replace(/^shc_itm_/, '');
        edited[cmdName] = [...a[i].querySelectorAll('[class^=shc_text]')]
          .map((e) => D.canonicalShortcut(e.title));
      }
      const h = D.prfShcCore.overrides(edited, D.cmds, {
        loadedKeys, loadedEffective, mac: D.mac, canonical: D.canonicalShortcut,
      });
      D.prf.keys(h);
      // On macOS, a command without an override can have other shortcuts than the defaults shown.
      if (D.mac && !el) loadFrom(h);
      return null;
    },
    reset() { D.prf.keys({}); },
    activate() { q.sc.focus(); q.sc.select(); },
  };
}
