{
// a kitchen sink for small generic functions and jQuery plugins
  const dlgCb = {}; // dialog callbacks
  const helperDialogs = [];
  let activeHelperDialog;
  let zCtr = 100; // css z-index counter
  D.util = {
    dict(x) {
      const r = {};
      for (let i = 0; i < x.length; i++) {
        const [key, value] = x[i];
        r[key] = value;
      }
      return r;
    }, // dictionary from key-value pairs
    ESC: {
      '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;',
    },
    esc(s) { return s.replace(/[<>&'"]/g, (x) => D.util.ESC[x]); },
    // The text of a dialog: a string, or a list of strings and of { code } for names.
    dialogText(text) {
      return [].concat(text || '')
        .map((x) => (x.code === undefined ? D.util.esc(x) : `<span class=dlg_code>${D.util.esc(x.code)}</span>`))
        .join('');
    },
    dlg(d, opts) {
      let o = opts || {}; // .dlg(d) shows an element d in a movable dom-only dialog
      d.style.zIndex = zCtr;
      zCtr += 1;
      d.hidden = 0;
      d.style.left = `${Math.trunc((window.innerWidth - (o.w || d.clientWidth)) / 2)}px`;
      if (o.w) d.style.width = `${o.w}px`;
      d.style.top = `${Math.trunc((window.innerHeight - (o.h || d.clientHeight)) / 2)}px`;
      if (o.h) d.style.height = `${o.h}px`;
      I.dlg_modal_overlay.hidden = !o.modal;
      if (d.__dlg) return;
      d.__dlg = 1;
      const closeButton = d.querySelector('.dlg_close');
      if (closeButton) {
        $(d).on('keydown', (e) => {
          if (e.which === 27 && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
            closeButton.click();
            return !1;
          }
          return !0;
        });
      }
      o = null;
      d.onmousedown = () => { d.style.zIndex = zCtr; zCtr += 1; };
      d.onclick = (e) => {
        if (e.target.className === 'dlg_close') {
          d.hidden = 1;
          I.dlg_modal_overlay.hidden = 1;
          return !1;
        }
        return !0;
      };
      const t = d.querySelector('.dlg_title');
      if (t) {
        let dx;
        let dy; // dx,dy:dialog position corrected for mouse
        const move = (e) => {
          d.style.left = `${dx + e.clientX}px`;
          d.style.top = `${dy + e.clientY}px`;
          e.preventDefault();
          return !1;
        };
        t.onmousedown = (e) => {
          if (e.target.closest('.dlg_no_drag')) return !0;
          dx = d.offsetLeft - e.clientX;
          dy = d.offsetTop - e.clientY;
          t.style.cursor = 'move';
          $(document).on('mousemove', move);
          e.preventDefault();
          return !1;
        };
        t.onmouseup = () => {
          $(document).off('mousemove', move);
          t.style.cursor = '';
        };
      }
    },
    fmtKey(x) {
      return [
        x.ctrlKey ? 'Ctrl-' : '',
        x.altKey ? 'Alt-' : '',
        x.shiftKey ? 'Shift-' : '',
        x.metaKey ? 'Cmd-' : '',
        x.key || '',
      ].join('');
    },
    // Enter anywhere in dialog d presses its default button btn, except where
    // the focused element or a handler nearer to it uses Enter itself.
    enterClicks(d, btn) {
      d.addEventListener('keydown', (e) => {
        if (D.util.fmtKey(e) !== 'Enter' || e.isComposing) return;
        if (e.repeat) { e.target === btn && e.preventDefault(); return; }
        if (e.defaultPrevented || e.target.closest('a,button,textarea,.monaco-editor')) return;
        e.preventDefault();
        btn.focus(); // a field being edited fires its change event first
        btn.click();
      });
    },
    ucLength(s) {
      return window.punycode.ucs2.decode(s).length;
    },
    elastic(inp) { // make an <input> stretch when you type long text in it
      let m = inp.dataset.minSize;
      if (!m) {
        const f = () => { D.util.elastic(inp); };
        $(inp).on('keyup keypress change', f);
        m = +inp.size || 1;
        inp.dataset.minSize = m;
      }
      inp.size = Math.max(m, inp.value.length + 1);
    },
    insert(x, y) { // replace selection in an <input> or <textarea> x with the string y
      if (!x || (x.nodeName !== 'INPUT' && x.nodeName !== 'TEXTAREA') || x.readOnly || x.disabled) return;
      const i = x.selectionStart;
      const j = x.selectionEnd;
      const v = x.value;
      if (i != null && j != null) {
        x.value = v.slice(0, i) + y + v.slice(j);
        const d = i + y.length;
        x.selectionStart = d;
        x.selectionEnd = d;
      }
    },
    // The key after the prefix key in an <input> or <textarea> gives its APL character. e is the
    // keydown event of the field, and set gives the field its new text.
    prefixedKey(e, set) {
      const field = e.target;
      const { value, selectionStart: i } = field;
      if (value[i - 1] !== D.prf.prefixKey() || !D.bq[e.key]
        || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      set(value.slice(0, i - 1) + D.bq[e.key] + value.slice(i));
      field.setSelectionRange(i, i);
    },
    enclose(me, item) { // put each selection of the editor me, or its caret, inside a ribbon item
      const model = me.getModel();
      const parts = me.getSelections()
        .map((range) => ({ range, ...D.ribbonCore.typed(item, model.getValueInRange(range)) }));
      const edits = parts.map(({ range, text }) => ({ range, text }));
      me.pushUndoStop();
      me.executeEdits('D', edits, (undo) => undo.map(({ range }, i) => {
        const start = model.getOffsetAt(range.getStartPosition());
        return monaco.Selection.fromPositions(
          model.getPositionAt(start + parts[i].from),
          model.getPositionAt(start + parts[i].to),
        );
      }));
      me.pushUndoStop();
    },
    optionsDialog(x, f) {
      let text = typeof x.text === 'string' ? x.text : x.text.join('\n');
      if (D.el) {
        const { bwId } = D.ide.focusedWin;
        const bw = (bwId ? D.wm.get(bwId) : D.wm.main()).native;
        const options = {
          message: text,
          title: x.title || '',
          buttons: x.options || [''],
          cancelId: window.__RIDE__ ? (x.options || []).findIndex((label) => /^cancel$/i.test(label)) : -1,
          type: ['warning', 'info', 'question', 'error'][x.type - 1],
        };
        if (window.__RIDE__) {
          return D.el.dialog.showMessageBox(bw, options).then((result) => f(result.response));
        }
        f(D.el.dialog.showMessageBoxSync(bw, options));
      } else {
        text = D.util.esc(text).replace(/\r?\n/g, '<br>');
        I.gd_title_text.textContent = x.title || '';
        I.gd_content.innerHTML = text;
        I.gd_icon.style.display = 'none';
        I.gd_footer.hidden = true;
        // I.gd_icon.className = `dlg_icon_${['warn', 'info', 'query', 'error'][x.type - 1]}`;
        I.gd_btns.innerHTML = (x.options || []).map((y) => `<button>${D.util.esc(y)}</button>`).join('');
        const b = I.gd_btns.querySelector('button');
        const ret = (r) => {
          I.gd_btns.onclick = null;
          I.gd_close.onclick = null;
          I.gd.hidden = 1;
          I.dlg_modal_overlay.hidden = 1;
          f(r);
          D.ide.focusedWin.focus();
        };
        I.gd_close.onclick = () => ret(-1);
        I.gd_btns.onclick = (e) => {
          if (e.target.nodeName === 'BUTTON') {
            let i = -1;
            let t = e.target;
            while (t) { t = t.previousSibling; i += 1; }
            ret(i);
          }
        };
        D.util.dlg(I.gd, { w: 400, modal: true });
        setTimeout(() => { b.focus(); }, 1);
      }
      return undefined;
    },
    stringDialog(x, f) {
      if (D.ensureHelper) {
        D.util.queueDialog(x, f, x.defaultValue || null);
        return;
      }
      const value = x.defaultValue || null;
      I.gd_title_text.textContent = x.title || '';
      I.gd_content.innerHTML = D.util.dialogText(x.text).replace(/\r?\n/g, '<br>');
      I.gd_icon.style.display = 'none';
      I.gd_footer.hidden = true;
      I.gd_content.insertAdjacentHTML('beforeend', `<br><input ${x.code ? 'class=dlg_code' : ''}>`);
      const inp = I.gd_content.querySelector('input');
      inp.value = x.initialValue || '';
      I.gd_btns.innerHTML = '<button>OK</button><button>Cancel</button>';
      const lb = I.gd_btns.children[1];
      const ret = (r) => {
        I.gd_btns.onclick = null;
        I.gd_close.onclick = null;
        I.gd.hidden = 1;
        I.dlg_modal_overlay.hidden = 1;
        f(r);
        D.ide.focusedWin.focus();
      };
      I.gd_close.onclick = () => { ret(value); };
      I.gd_btns.onclick = (e) => {
        if (e.target.nodeName === 'BUTTON') {
          ret(e.target.previousSibling ? value : inp.value);
        }
      };
      inp.onkeydown = (e) => {
        if (e.which === 13) {
          e.preventDefault();
          ret(inp.value);
        } else if (e.which === 27) {
          e.preventDefault();
          ret(value);
        } else if ((e.which === 9 && e.shiftKey)) {
          e.preventDefault();
          lb.focus();
        }
      };
      lb.onkeydown = (e) => {
        if ((e.which === 9 && !e.shiftKey)) {
          e.preventDefault();
          inp.focus();
        }
      };
      D.util.dlg(I.gd, { w: 400, modal: true });
      setTimeout(() => { inp.focus(); }, 1);
    },
    replyDialog(t, r) {
      if (activeHelperDialog && activeHelperDialog.x.token !== t) return;
      const f = dlgCb[t];
      if (f) {
        if (r.questionkey) {
          const conf = D.prf.confirmations();
          conf[r.questionkey] = r.index;
          D.prf.confirmations(conf);
        }
        delete dlgCb[t];
        activeHelperDialog = null;
        try { f(r.index); } finally { D.util.nextDialog(); }
      }
    },
    isCurrentDialog(t) { return !!(activeHelperDialog && activeHelperDialog.x.token === t); },
    queueDialog(x, f, cancel) {
      helperDialogs.push({
        x, f, cancel, owner: D.ide && !D.ide.dead ? D.ide : null,
      });
      D.util.nextDialog();
    },
    nextDialog() {
      if (activeHelperDialog || !helperDialogs.length) return;
      const request = helperDialogs.shift();
      activeHelperDialog = request;
      // A reply hides the window through its queue (src/wm.js); the page
      // sizes and shows itself, so it waits for that hide to finish first.
      D.ensureHelper('dialog').then((helper) => helper.win.settled().then(() => helper)).then(async (helper) => {
        // Tauri does not centre a window created without a position; the dialog
        // centres itself over these bounds.
        let owner = null;
        try {
          owner = window.__RIDE__ && D.wm && await D.wm.main().contentBounds();
        } catch {
          // Without the bounds the dialog opens where the platform puts it.
        }
        if (activeHelperDialog !== request) return;
        if (request.owner && (request.owner.dead || D.ide !== request.owner)) {
          activeHelperDialog = null;
          D.util.nextDialog();
          return;
        }
        dlgCb[request.x.token] = request.f;
        D.ipc.server.emit(helper.socket, 'show', owner ? { ...request.x, owner } : request.x);
        // Tauride's dialog shows itself once it has its size (dialog.html).
        if (!window.__RIDE__) helper.win.show();
      }).catch((error) => {
        if (activeHelperDialog !== request) return;
        activeHelperDialog = null;
        delete dlgCb[request.x.token];
        const live = !request.owner || (!request.owner.dead && D.ide === request.owner);
        try {
          if (live) request.f(request.cancel);
        } finally {
          try { if (live) $.err(error.message, 'Dialog'); } finally { D.util.nextDialog(); }
        }
      });
    },
    cancelDialogs(owner) {
      for (let i = helperDialogs.length - 1; i >= 0; i -= 1) {
        if (helperDialogs[i].owner === owner) helperDialogs.splice(i, 1);
      }
      if (activeHelperDialog && activeHelperDialog.owner === owner) {
        delete dlgCb[activeHelperDialog.x.token];
        activeHelperDialog = null;
        D.dlg_bw && D.dlg_bw.win.hide();
        D.util.nextDialog();
      }
    },
    taskDialog(x, f) {
      const conf = D.prf.confirmations();
      const response = x.questionkey && conf[x.questionkey];
      if (response) {
        f(response);
        return;
      }
      if (D.el && D.win) {
        const { bwId } = D.ide.focusedWin;
        const bw = (bwId ? D.wm.get(bwId) : D.wm.main()).native;
        D.el.dialog.showMessageBox(bw, {
          message: [x.text, x.subtext].filter(Boolean).join('\n'),
          title: x.title || '',
          buttons: x.options.concat(x.buttonText) || [''],
          checkboxLabel: x.questionlabel,
          checkboxChecked: false,
          type: 'question',
        }).then((result) => {
          const r = result.response;
          const index = r < x.options.length ? r : 100 + (r - x.options.length);
          if (result.checkboxChecked) {
            conf[x.questionkey] = index;
            D.prf.confirmations(conf);
          }
          f(index);
        });
        return;
      } if (D.ensureHelper) {
        D.util.queueDialog(x, f, -1);
        return;
      }
      const { esc } = D.util;
      I.gd_title_text.textContent = x.title || 'Task';
      I.gd_icon.style.display = 'none';
      I.gd_footer.hidden = false;
      I.gd_content.innerHTML = D.util.dialogText(x.text) + (x.subtext ? `<div class=task_subtext>${esc(x.subtext)}</div>` : '');
      let content = (x.buttonText || []).map((y, i) => {
        const [caption, ...details] = esc(y).split('\n');
        const icon = x.buttonIcons
          ? `<span class=btn_char aria-hidden=true>${esc(x.buttonIcons[i])}</span>`
          : '<span class="fas fa-chevron-circle-right"></span>';
        return `<button class=task><div class=btn_icon>${icon}</div>`
          + `<div>${caption}<div class=task_detail>${details.join('<br>')}</div></div></button>`;
      }).join('');
      content += (x.footer ? `<div class=task_footer>${esc(x.footer)}</div>` : '');
      I.gd_btns.innerHTML = content;
      I.gd_footer_btns.innerHTML = x.options.map((y) => `<button>${esc(y)}</button>`).join('');
      // The remember-this-answer box only for a request that has a key to remember.
      I.gd_footer_qn.hidden = !x.questionkey;
      I.gd_footer_qn_lbl.hidden = !x.questionkey;
      I.gd_footer_qn_lbl.textContent = x.questionlabel || '';
      I.gd_footer_qn.checked = false;

      const ret = (r) => {
        I.gd_btns.onclick = null;
        I.gd_footer_btns.onclick = null;
        I.gd_close.onclick = null;
        I.gd.hidden = 1;
        I.dlg_modal_overlay.hidden = 1;
        f(r);
        D.ide.focusedWin.focus();
      };
      const btns = $(I.gd_btns).find('button');
      const fb = btns.first();
      const lb = btns.last();
      lb.on('keydown', (e) => {
        if ((e.which === 9 && !e.shiftKey)) {
          e.preventDefault();
          fb.focus();
        }
      });
      fb.on('keydown', (e) => {
        if ((e.which === 9 && e.shiftKey)) {
          e.preventDefault();
          lb.focus();
        }
      });
      I.gd_close.onclick = () => { ret(-1); };
      const clickCb = (e) => {
        let t = e.currentTarget === I.gd_footer_btns ? e.target : e.currentTarget;
        let i = e.currentTarget === I.gd_footer_btns ? -1 : 99;
        while (t) { t = t.previousSibling; i += 1; }
        if (I.gd_footer_qn.checked) {
          conf[x.questionkey] = i;
          D.prf.confirmations(conf);
        }
        ret(i);
      };
      btns.on('click', clickCb);
      I.gd_footer_btns.onclick = clickCb;
      D.util.dlg(I.gd, { w: 400, modal: true });
      setTimeout(() => { fb.focus(); }, 1);
    },
  };
  $.alert = (m, t, f) => {
    const options = { message: m, title: t, buttons: ['OK'] };
    if (D.el && window.__RIDE__) {
      return D.el.dialog.showMessageBox(D.wm.current().native, options).then(() => { f && f(); });
    }
    if (D.el) {
      D.el.dialog.showMessageBoxSync(D.wm.current().native, options);
      f && f();
      return undefined;
    }
    // window.alert stops the page, so the changes that the message is about are drawn first.
    requestAnimationFrame(() => setTimeout(() => {
      // eslint-disable-next-line no-alert -- the browser build has no native dialog
      window.alert(m);
      f && f();
    }));
    return undefined;
  };
  $.err = (m, titleOrCallback, callback) => {
    const t = typeof titleOrCallback === 'function' ? '' : titleOrCallback;
    const f = typeof titleOrCallback === 'function' ? titleOrCallback : callback;
    const options = {
      type: 'error', message: m, title: t || 'Error', buttons: ['OK'],
    };
    if (D.el && window.__RIDE__) {
      return D.el.dialog.showMessageBox(D.wm.current().native, options).then(() => { f && f(); });
    }
    // eslint-disable-next-line no-alert -- the browser build has no native dialog
    D.el ? D.el.dialog.showMessageBoxSync(D.wm.current().native, options) : window.alert(m);
    f && f();
    return undefined;
  };
  $.confirm = (m, t, f) => {
    const options = {
      message: m, title: t, type: 'question', buttons: ['Yes', 'No'], cancelId: 1,
    };
    if (D.el && window.__RIDE__) {
      return D.el.dialog.showMessageBox(D.wm.main().native, options).then((result) => {
        const answer = +(result.response === 0);
        f && f(answer);
        return answer;
      });
    }
    const answer = D.el
      ? +(D.el.dialog.showMessageBoxSync(D.wm.main().native, options) === 0)
      // eslint-disable-next-line no-alert -- the browser build has no native dialog
      : +window.confirm(m);
    f && f(answer);
    return answer;
  };
}
