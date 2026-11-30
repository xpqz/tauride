/* eslint-disable no-plusplus */
// represents the main screen of a connected Ride
// holds refs to the session (.win[0]), editors/tracers (.win[i])
// and an instance of the workspace explorer (.wse) defined in wse.js
// manages the language bar, its tooltips, and the insertion of characters
// processes incoming Ride protocol messages
D.IDE = function IDE(opts = {}) {
  const ide = this;
  I.cn.hidden = 1;
  this.lbarRecreate();
  D.ide = ide;
  ide.dom = I.ide; I.ide.hidden = 0;
  ide.floating = opts.floating;
  ide.hadErr = -1;
  ide.ipc = opts.ipc;
  // lines to execute: AtInputPrompt consumes one item from the queue, HadError empties it
  ide.valueTipRequests = {};
  ide.valueTipToken = 0;
  ide.pending = [];
  ide.promptType = 1;
  ide.promptReceived = false;
  ide.hasSubscribe = true;
  ide.saveRequests = new Map();
  ide.pasteSources = new Set();
  ide.pasteFinishes = new Map();
  ide.pasteStarts = new Map();
  if (!ide.floating) {
    const send = D.send.sessionSend || D.send;
    ide.rawSend = send;
    // Until Ride has handled every interpreter message it has received, its
    // prompt type can still say busy after the interpreter is ready, as while a
    // window opens. A message the busy check would drop waits for those to be
    // handled, and is then sent or dropped on the up-to-date prompt type.
    const held = [];
    const sendToIde = (name, payload) => {
      if (!ide.promptType && !ide.quiescent() && D.sendableWhileBusy
        && !D.sendableWhileBusy(name)) {
        held.push([name, payload]);
        return;
      }
      if (name === 'Execute') {
        if (ide.promptType === 0) return;
        const inspection = /^\s*\]it\.([a-z]+)(?:\s+-aplan)?\s*$/i.exec(payload.text);
        const aspect = inspection && ide.inlineInspectionKind(inspection[1]);
        if (!payload.trace && aspect && ide.canInspectInline()) {
          ide.inlineInspection = aspect;
          ide.wins[0].preserveDraft = true;
        }
        ide.inputOperation = {};
        ide.refreshInlineInspectionState();
        if (payload.text === ide.pasteCleanup) {
          ide.pasteSources.clear(); ide.pasteCleanup = null;
        }
        const started = ide.pasteStarts.get(payload.text);
        if (started) { ide.pasteSources.add(started); ide.pasteStarts.delete(payload.text); }
        const source = ide.pasteFinishes.get(payload.text);
        if (source) { ide.pasteSources.delete(source); ide.pasteFinishes.delete(payload.text); }
      }
      if (name === 'TracePrimitive') {
        if (!ide.connected || ide.dead || ide.promptType !== 1 || ide.inputOperation
          || ide.inlineInspection || ide.pending.length) return;
        ide.inputOperation = {};
        ide.refreshInlineInspectionState();
      }
      if (name === 'SaveChanges') ide.saveRequests.set(payload.win, { explained: false });
      send(name, payload);
    };
    // Commands held before a disconnect are not sent to a later session.
    ide.sendHeld = () => {
      const pending = held.splice(0);
      if (!ide.dead) pending.forEach(([name, payload]) => sendToIde(name, payload));
    };
    D.send = sendToIde;
    D.send.sessionSend = send;
  }
  // The interpreter's ∇Name header form is refused with "defn error" when Name already
  // exists, so a pasted ⎕VR-style definition is fixed with ⎕FX instead, which also
  // redefines. Anything not clearly such a listing is left to the interpreter as typed.
  const fxDefns = (a) => {
    const r = [];
    for (let i = 0; i < a.length; i++) {
      const j = /^\s*∇\s*[^\s[]+[^[]*$/.test(a[i]) ? a.findIndex((l, k) => k > i && /^\s*∇\s*$/.test(l)) : -1;
      const body = j < 0 ? [] : a.slice(i + 1, j);
      if (j < 0 || !body.every((l) => /^\s*\[\d+\]/.test(l))) r.push(a[i]);
      else {
        const lines = [a[i].replace(/^\s*∇\s*/, ''), ...body.map((l) => l.replace(/^\s*\[\d+\] ?/, ''))];
        const name = `ridePaste${window.crypto.randomUUID().replace(/-/g, '')}`;
        const variable = `⎕SE.${name}`;
        const start = `${variable}←⍬`;
        r.push(start);
        ide.pasteStarts.set(`${start}\n`, name);
        // Keep generated inputs below 450 UTF-8 bytes, including quoting and prefixes.
        const encoder = new window.TextEncoder();
        let batch = [];
        let batchBytes = 0;
        const flush = () => {
          if (batch.length) r.push(`${variable},←,${batch.join(',')}`);
          batch = [];
          batchBytes = 0;
        };
        lines.forEach((line) => {
          const quoted = `(⊂,'${line.replace(/'/g, "''")}')`;
          const quotedBytes = encoder.encode(quoted).length;
          if (quotedBytes < 300) {
            if (batchBytes + quotedBytes > 300) flush();
            batch.push(quoted);
            batchBytes += quotedBytes + 1;
          } else {
            flush();
            r.push(`${variable},←⊂,''`);
            const characters = Array.from(line);
            for (let k = 0; k < characters.length; k += 50) {
              const chunk = characters.slice(k, k + 50).join('').replace(/'/g, "''");
              const last = `${variable}[¯1+⎕IO+≢${variable}]`;
              r.push(`${last}←⊂(⊃${last}),'${chunk}'`);
            }
          }
        });
        flush();
        const finish = `{''≡0⍴⍵:_←0 ⋄ ⎕←'defn error'}⎕FX {_←⎕SE.⎕EX '${name}' ⋄ ⍵}${variable}`;
        r.push(finish);
        ide.pasteFinishes.set(`${finish}\n`, name);
        i = j;
      }
    }
    return r;
  };
  ide.exec = (a, tc) => {
    if (ide.promptType === 0) return;
    if (a && a.length) {
      let cleanup;
      if (!tc) {
        if (ide.pasteSources.size) cleanup = `⍬⊣⎕SE.⎕EX ${[...ide.pasteSources].map((name) => `'${name}'`).join(' ')}`;
        ide.pasteStarts.clear();
        ide.pasteFinishes.clear();
      }
      const es = tc || !window.__RIDE__ ? a.slice() : fxDefns(a);
      if (cleanup) { ide.pasteCleanup = `${cleanup}\n`; es.unshift(cleanup); }
      tc || (ide.pending = es.slice(1));
      D.send('Execute', { trace: tc, text: `${es[0]}\n` });
      ide.getStats();
    }
  };
  ide.host = ''; ide.port = ''; ide.wsid = '';
  ide.wins = {};
  if (ide.floating) {
    ide.connected = 1;
    ide.updateInputState();
    this._focusedWin = null;
    ide.ipc.emit('getSyntax');
    Object.defineProperty(ide, 'focusedWin', {
      set(w) {
        ide.ipc.emit('focusedWin', w.id);
        this._focusedWin = w;
      },
      get() { return this._focusedWin; },
    });
    ide.switchWin = (x) => { ide.ipc.emit('switchWin', x); };
  } else {
    ide.updateInputState();
    I.sb_ml.hidden = !1;
    I.sb_io.hidden = !1;
    I.sb_trap.hidden = !1;
    I.sb_dq.hidden = !1;
    I.sb_sis.hidden = !1;
    I.sb_threads.hidden = !1;
    ide.showCCGC = (x) => {
      I.sb_cc.hidden = !x;
      I.sb_gc.hidden = I.sb_cc.hidden;
    };
    D.prf.showCCGC(ide.showCCGC);
    ide.showCCGC(D.prf.showCCGC());
    ide.wins[0] = new D.Se(ide);
    D.wins = ide.wins;
    D.send('GetSyntaxInformation', {});
    D.send('GetLanguageBar', {});
    D.send('GetConfiguration', { names: ['AUTO_PAUSE_THREADS'] });

    ide.focusedWin = ide.wins['0']; // last focused window, it might not have the focus right now
    ide.switchWin = (x) => { // x: +1 or -1
      const a = [];
      let i = -1;
      const { wins } = D.ide;
      Object.keys(wins).forEach((k) => {
        wins[k].hasFocus() && (i = a.length);
        a.push(wins[k]);
      });
      const j = i < 0 ? 0 : (i + a.length + x) % a.length;
      const w = a[j];
      if (!w.bwId) D.wm.main().focus();
      w.focus(); return !1;
    };
    D.el && D.prf.floating() && D.IPC_CreateWindow(1);
  }
  // We need to be able to temporarily block the stream of messages coming from socket.io
  // Creating a floating window can only be done asynchronously and it's possible that a message
  // for it comes in before the window is ready.
  const mq = []; // mq:message queue
  // Our Execute bypasses the IDE's send, whose bookkeeping (inputOperation,
  // pending lines) belongs to the user's input; the user's sends go through
  // silex so they wait while a silent execute is in flight.
  const ideSend = D.send;
  const silex = D.silexCore ? D.silexCore.create({
    send: ide.rawSend || ideSend,
    forward: ideSend,
    prompt: () => ide.promptType || 0,
    changed: () => { ide.updateInputState(); ide.refreshOutputCommandState(); },
    supported: () => D.silexCore.supports(D.remoteIdentification),
  }) : {
    run: null, filter: () => false, busy: () => false, cancel() {},
  };
  ide.silex = silex;
  if (!ide.floating && silex.run) D.silexClaims = silex.claims;
  if (!ide.floating && silex.run) {
    D.send = silex.send;
    if (ideSend.sessionSend) D.send.sessionSend = ideSend.sessionSend;
  }
  // Run an APL expression without trace in the session; resolves its value
  // (as ⎕JSON sees it), rejects with the APL error (#185).
  D.silex = silex.run;
  // A menu's =SILEX(expr): floating editors hand it to the main window,
  // which owns the session traffic.
  D.runSilex = (expr) => {
    if (ide.floating) { D.ipc.of.ride_master.emit('runSilex', expr); return; }
    if (!silex.run) return;
    // Older or Classic interpreters run a menu's expression visibly.
    if (!D.silexCore.supports(D.remoteIdentification)) { ide.exec([`      ${expr}\n`], 0); return; }
    silex.run(expr).catch((e) => toastr.error(e.message, expr));
  };
  let blk = 0; // blk:blocked?
  let tid = 0; // tid:timeout id
  let last = 0; // last:when last rundown finished
  const pfq = []; // pfkey queue
  let pfqtid = 0; // pfkey timeout id
  // pfkeys
  const pfKeyStep = (w, { text, cmd, silex: expr }) => {
    if (expr != null) D.runSilex(expr);
    else if (w && text) w.insert(text);
    else if (w) w.execCommand(cmd);
  };
  function pfKeyRun() {
    if (pfq.length && ide.wins[0].promptType && !blk) {
      const step = pfq.shift();
      pfKeyStep(ide.wins[step.win] || D.ide.focusedWin, step);
    }
    if (pfq.length) pfqtid = setTimeout(pfKeyRun, D.prf.floating() ? 100 : 20);
    else pfqtid = 0;
  }
  // Queues steps of a pf key pressed in window `win`; they act on that window.
  ide.pfKeySteps = (steps, win) => {
    pfq.push(...steps.map((step) => ({ ...step, win })));
    pfqtid = pfqtid || setTimeout(pfKeyRun, 1);
  };
  // A pf key's steps act on the window where it was pressed. When the queue
  // would run its first step next anyway (the interpreter is ready, the message
  // queue is not blocked and no earlier steps wait), that step acts at once, so
  // that keys pressed after the pf key cannot act first. Otherwise every step
  // waits in the queue as before. A floating editor judges readiness by the
  // last prompt type it heard; the main window's queue is not visible to it.
  ide.pfKey = (x) => {
    const steps = D.silexCore.pfKeySteps(D.prf.pfkeys()[x] || '');
    const w = ide.focusedWin;
    const ready = ide.floating ? !!(w && w.promptType)
      : !pfq.length && !!ide.wins[0].promptType && !blk;
    if (ready && w && steps.length && steps[0].silex == null) pfKeyStep(w, steps.shift());
    if (!steps.length) return;
    if (ide.floating) ide.ipc.emit('pfKeySteps', { steps, win: w && w.id });
    else ide.pfKeySteps(steps, w && w.id);
  };
  function rd() { // run down the queue
    try {
      while (mq.length && !blk) {
        const a = mq.shift(); // a[0]:command name, a[1]:command args
        if (!silex.filter(a[0], a[1])) {
          if (a[0] === 'AppendSessionOutput') { // special case: batch sequences of AppendSessionOutput together
            const so = a[1];
            const s = [{ text: so.result, group: so.group || 0, type: so.type || 0 }];
            const nq = Math.min(mq.length, 256);
            let i;
            for (i = 0; i < nq && mq[i][0] === 'AppendSessionOutput' && !silex.busy(); i++) {
              const r = mq[i][1];
              s.push({ text: r.result, group: r.group || 0, type: r.type || 0 });
            }
            const batched = i ? mq.splice(0, i) : [];
            ide.wins[0].add(s);
            if (D.nb) { D.nb.recv(a[0], a[1]); batched.forEach((m) => D.nb.recv(m[0], m[1])); }
          } else {
            const f = ide.handlers[a[0]];
            f ? f.apply(ide, a.slice(1)) : D.send('UnknownCommand', { name: a[0] });
            D.nb && D.nb.recv(a[0], a[1]);
          }
          if (pfqtid) {
            clearTimeout(pfqtid);
            pfqtid = setTimeout(pfKeyRun, 100);
          }
        }
      }
    } finally {
      last = +new Date(); tid = 0;
      if (!mq.length && !blk) {
        ide.sendHeld && ide.sendHeld();
        ide.refreshInlineInspectionState();
      }
      if (mq.length && !blk) tid = setTimeout(rd, 20);
    }
  }
  function rrd() { // request rundown
    tid || (new Date() - last < 20 ? (tid = setTimeout(rd, 20)) : rd());
  }
  D.recv = (x, y) => { mq.push([x, y]); rrd(); };
  ide.block = () => { blk += 1; };
  ide.unblock = () => { (blk -= 1) || rrd(); };
  // Whether every message received so far has been handled. The agent tap
  // (src/integration.js) sees messages at D.recv, ahead of this queue, and acts on
  // ide.promptType and ide.wins only once they have caught up.
  ide.quiescent = () => !mq.length && !blk;
  ide.tracer = () => ide.getMRUWin(1);
  [{ comp_name: 'wse', prop_name: 'WSEwidth' }, { comp_name: 'dbg', prop_name: 'DBGwidth' }].forEach((obj) => {
    Object.defineProperty(ide, obj.prop_name, {
      get() {
        const comp = this.gl.root.getComponentsByName(obj.comp_name)[0];
        return comp && comp.container && comp.container.width;
      },
      set(w) {
        const comp = this.gl.root.getComponentsByName(obj.comp_name)[0];
        comp && comp.container && comp.container.setSize(w);
      },
    });
  });

  // language bar
  let ttid; // tooltip timeout id
  let tthide = 0;
  let lbDragged;
  const reqTip = (x, desc, text, t) => { // request tooltip, x:event
    clearTimeout(tthide); tthide = 0;
    clearTimeout(ttid);
    ttid = setTimeout(() => {
      ttid = 0;
      I.lb_tip_desc.textContent = desc;
      I.lb_tip_text.textContent = text;
      I.lb_tip.hidden = 0;
      const s = I.lb_tip.style;
      const x0 = t.offsetLeft - 21;
      const x1 = x0 + I.lb_tip.offsetWidth;
      const y0 = (t.offsetTop + t.offsetHeight) - 3;
      s.top = `${y0}px`;
      const maxHeight = window.innerHeight - (I.lb_tip_body.getBoundingClientRect().top + 30);
      I.lb_tip_body.style.maxHeight = `${maxHeight}px`;
      if (x1 > document.body.offsetWidth) {
        s.left = ''; s.right = '0';
      } else {
        s.left = `${Math.max(0, x0)}px`;
        s.right = '';
      }
    }, 20);
  };
  I.lb.onclick = (x) => {
    const s = x.target.textContent;
    if (lbDragged || x.target.nodeName !== 'B' || /\s/.test(s)) return !1;
    const w = ide.focusedWin;
    const fw = (w.me._overlayWidgets['editor.contrib.findWidget'] || {}).widget;
    if (w.hasFocus() || !fw) {
      w.insert(s);
    } else { // find widget exists
      const ae = document.activeElement;
      const fi = fw._findInput;
      const fr = fw._replaceInput.inputBox;
      // find or replace fields focused?
      if (ae === fi.inputBox.inputElement || ae === fr.inputElement) {
        D.util.insert(ae, s);
        ae.dispatchEvent(new Event('input', { bubbles: true }));
      } else { // something else has focus, insert into window
        w.insert(s);
      }
    }
    return !1;
  };
  function hideTT() { I.lb_tip.hidden = 1; tthide = 0; }
  I.lb.onmouseout = (x) => {
    if (x.target.nodeName === 'B') {
      clearTimeout(ttid); ttid = 0;
      tthide = tthide || setTimeout(hideTT, 200);
    }
  };
  I.lb_tip.onmouseover = () => {
    clearTimeout(tthide); tthide = 0;
  };
  I.lb_tip.onmouseout = () => {
    clearTimeout(tthide);
    tthide = setTimeout(hideTT, 200);
  };
  I.lb.onmouseover = (x) => {
    if (lbDragged || x.target.nodeName !== 'B') return;
    const c = x.target.textContent;
    const k = D.getBQKeyFor(c);
    const s = k && c.charCodeAt(0) > 127 ? `Keyboard: ${D.prf.prefixKey()}${k}\n\n` : '';
    if (/\S/.test(c)) { const h = D.lb.tips[c] || [c, '']; reqTip(x, h[0], s + h[1], x.target); }
  };
  I.lb_prf.onmouseover = (x) => {
    const h = D.prf.keys();
    const pfk = D.prf.pfkeys();
    let s = '';
    for (let i = 0; i < D.cmds.length; i++) {
      const cmd = D.cmds[i];
      const [c, desc, df] = cmd; // c:code, d:description, df:defaults
      const shc = (h[c] || df).slice(-1)[0];
      const code = `${c}  `.slice(0, 4);
      const d = desc || c.replace(/PF(\d+)/, (_, n) => pfk[n]);
      shc && d && (s += `${code}: ${d}:${' '.repeat(Math.max(1, 25 - d.length))}${shc}\n`);
    }
    reqTip(x, 'Keyboard Shortcuts', s, x.currentTarget);
  };
  I.lb_prf.onmouseout = I.lb_tip.onmouseout;
  I.lb_prf.onmousedown = () => { D.prf_ui('shc'); return !1; };
  I.lb_prf.onclick = () => !1; // prevent # from appearing in the URL bar
  $(I.lb_inner).sortable({
    forcePlaceholderSize: 1,
    placeholder: 'lb_placeholder',
    revert: 1,
    distance: 8,
    start() { lbDragged = 1; },
    stop() { D.prf.lbarOrder(I.lb_inner.textContent); lbDragged = 0; },
  });
  D.prf.lbarOrder(this.lbarRecreate);

  const eachWin = (f) => { Object.keys(ide.wins).forEach((k) => { f(ide.wins[k]); }); };
  const gl = new GoldenLayout({
    settings: { showPopoutIcon: 0 },
    dimensions: { borderWidth: 7, headerHeight: 25 },
    labels: { minimise: 'unmaximise' },
    content: [ide.floating ? { type: 'stack' } : {
      title: 'Session',
      type: 'component',
      componentName: 'win',
      componentState: { id: 0 },
    }],
  }, $(ide.dom));
  ide.gl = gl;
  function Win(c, h) {
    const w = ide.wins[h.id];
    w.container = c;
    c.getElement().append(w.dom);
    c.on('tab', (tab) => {
      tab.element.click(() => {
        w.me && w.me.focus();
        w.focus();
      });
    });
    c.on('open', () => {
      $(c.getElement()).closest('.lm_item').find('.lm_maximise').onFirst('click', () => {
        w.saveScrollPos();
      });
    });
    if (ide.ipc) {
      w.me_ready.then(() => ide.ipc.emit('mounted', h.id));
    } else {
      ide.hadErr > 0 && (ide.hadErr -= 1);
      setTimeout(() => ide.focusWin(w), 10);
    }
    return w;
  }
  function WSE(c) {
    const u = ide.wse || new D.WSE();
    ide.wse = u;
    u.container = c;
    c.on('tab', (tab) => {
      tab.element.click(() => {
        u.focus();
      });
    });
    c.getElement().append(u.dom);
    ide.DBGwidth = ide.dbgw;
    return u;
  }
  function DBG(c) {
    const u = new D.DBG();
    ide.dbg = u;
    u.container = c;
    c.getElement().append(u.dom);
    ide.WSEwidth = ide.wsew;
    return u;
  }
  // A maximised item is detached from its parent's layout, but adding or removing a sibling makes
  // the parent resize it to its unmaximised slot. Refit it to the viewport, as GoldenLayout does
  // on a window resize.
  ide.fitMaximised = () => {
    const m = gl._maximisedItem;
    if (!m) return;
    m.element.width(gl.container.width());
    m.element.height(gl.container.height());
    m.callDownwards('setSize');
  };
  gl.registerComponent('win', Win);
  gl.registerComponent('wse', WSE);
  gl.registerComponent('dbg', DBG);
  function NB(c, state) { return D.nb.mount(c, state); }
  gl.registerComponent('nb', NB);
  // A pane drop or a maximise/restore click re-parents DOM and drops the keyboard focus to
  // body. Put it back on the element that held it, only if nothing else has taken it since.
  const focusLost = () => {
    const a = document.activeElement;
    return document.hasFocus() && (!a || a === document.body);
  };
  let maximiseFocus = null; // element focused when a maximise or restore button was pressed
  const watch = (type, f) => ide.dom.addEventListener(type, f, true);
  watch('mousedown', (e) => {
    const a = document.activeElement;
    maximiseFocus = e.target.closest && e.target.closest('.lm_maximise') && a && ide.dom.contains(a) ? a : null;
  });
  document.addEventListener('mouseup', (e) => {
    e.target.closest && !e.target.closest('.lm_maximise') && (maximiseFocus = null);
  }, true);
  watch('focusin', () => { maximiseFocus = null; });
  let sctid; // stateChanged timeout id
  gl.on('stateChanged', () => {
    const el = maximiseFocus;
    maximiseFocus = null;
    const m = gl._maximisedItem;
    // Not an element hidden behind a stack that this click maximised.
    el && el.isConnected && (!m || m.element[0].contains(el)) && focusLost() && el.focus();
    clearTimeout(sctid);
    sctid = setTimeout(() => {
      eachWin((w) => { w.stateChanged(); });
    }, 50);
    ide.wsew = ide.WSEwidth;
    ide.dbgw = ide.DBGwidth;
  });
  gl.on('itemDropped', (x) => {
    const w = ide.wins[x.config.componentState && x.config.componentState.id];
    // Monaco's own focus() does nothing here: it still counts the re-parented editor as focused.
    const input = w && w.me && w.me.getDomNode().querySelector('textarea');
    input && focusLost() && input.focus();
  });
  gl.on('itemDestroyed', () => { ide.wins[0] && ide.wins[0].saveScrollPos(); });
  gl.on('tabCreated', (x) => {
    x.element.off('mousedown', x._onTabClickFn); // remove default binding
    x.element.on('mousedown', (e) => {
      if (e.button === 0 || e.type === 'touchstart') {
        x.header.parent.setActiveContentItem(x.contentItem);
        x.element.click();
      } else if (e.button === 1 && x.contentItem.config.isClosable) {
        if (x.middleClick) x.middleClick();
        else x._onTabClick(e);
      }
    });
    const cls = x.closeElement;
    switch (x.contentItem.componentName) {
      case 'dbg':
        x.middleClick = D.prf.dbg.toggle;
        cls.off('click').click(D.prf.dbg.toggle);
        break;
      case 'wse':
        x.middleClick = D.prf.wse.toggle;
        cls.off('click').click(D.prf.wse.toggle);
        break;
      case 'win': {
        const { id } = x.contentItem.config.componentState;
        if (id) {
          const ep = (e) => {
            e.preventDefault();
            e.stopPropagation();
            ide.wins[id].onClose();
          };
          x.middleClick = ep;
          cls.off('click').click(ep);
        } else {
          x.contentItem.parent.header.position(false);
        }
      }
        break;
      default:
    }
  });
  gl.init();

  let statsTid = 0;
  ide.getStats = $.debounce(100, () => {
    if (ide.floating) ide.ipc.emit('getStats');
    else if (statsTid) {
      D.send('GetSIStack', {});
      D.send('GetThreads', {});
    }
  });
  const toggleStats = () => {
    if (ide.floating) return;
    const statusFields = D.prf.sbar() || /\{TID\}/i.test(D.prf.title());
    if ((!statusFields || !ide.hasSubscribe) && ide.threadId !== undefined) {
      ide.threadId = undefined;
      ide.updTitle();
    }
    // (un)subscribe to status here
    if (ide.hasSubscribe) {
      // New code for interpreters that support the Subscribe message
      const sbarFields = [
        ...(statusFields ? ['statusfields'] : []),
        ...(D.prf.dbg() ? ['stack', 'threads'] : []),
      ];
      const sbarReq = { status: sbarFields }; // Heartbeat not currently used.
      D.send('Subscribe', sbarReq);
    } else if (statsTid && !D.prf.dbg() && !D.prf.sbar()) { // Fallback code
      clearInterval(statsTid); statsTid = 0;
    } else if (!statsTid && !ide.hasSubscribe && (D.prf.dbg() || D.prf.sbar())) {
      ide.getStats();
      statsTid = statsTid || setInterval(ide.getStats, 5000);
    }
  };
  if (!ide.floating) D.prf.title(() => { toggleStats(); ide.updTitle(); });
  toggleStats();
  const updTopBtm = $.debounce(100, () => {
    // the html menu (browser and Tauri builds, see menu.js) takes 23px;
    // Tauri on macOS has the native menu bar instead
    const htmlMenu = !D.el || (window.__RIDE__ && !D.mac);
    ide.dom.style.top = `${(D.prf.lbar() ? I.lb.offsetHeight : 0) + (htmlMenu ? 23 : 0)}px`;
    ide.dom.style.bottom = `${I.sb.offsetHeight}px`;
    gl.updateSize(ide.dom.clientWidth, ide.dom.clientHeight);
    ide.updPW();
  });
  I.lb.hidden = !D.prf.lbar();
  I.sb.hidden = !D.prf.sbar();
  updTopBtm();
  $(window).resize(updTopBtm);
  const updMenu = () => {
    if (D.ide.floating) return;
    const onError = (e) => {
      $.err('Invalid menu configuration -- the default menu will be used instead');
      // eslint-disable-next-line no-console -- reported in the webview log
      console.error(e);
    };
    D.installMenu(
      D.menuDsl.parseOrDefault(D.parseMenuDSL, D.prf.menu(), D.prf.menu.getDefault(), onError),
    );
  };
  ide.updMenu = updMenu;
  D.prf.lbar((x) => {
    I.lb.hidden = !x;
    updTopBtm();
    updMenu();
  });
  D.prf.sbar((x) => {
    toggleStats();
    I.sb.hidden = !x; updTopBtm();
    updMenu();
  });
  D.prf.statusWindow(0);
  D.prf.statusWindow((x) => {
    // Only the main window owns the status window.
    if (x && D.ensureHelper) {
      D.ensureHelper('status').then((helper) => {
        if (D.ide === ide && !ide.dead && D.prf.statusWindow()) helper.win.show();
      }).catch((error) => $.err(error.message, 'Status Output'));
    } else if (D.stw_bw) {
      x ? D.stw_bw.win.show() : D.stw_bw.win.hide();
    }
    D.ide && D.ide.focusMRUWin();
    updMenu();
  });
  D.prf.menu(updMenu);
  D.prf.keys(updMenu);
  if (window.__RIDE__) {
    D.prf.agent(updMenu);
    D.prf.agentControl(updMenu);
    D.prf.agentConfirm(updMenu);
  }
  !ide.floating && setTimeout(updMenu, 100);
  D.prf.autoPW((x) => { x && ide.updPW(1); });
  D.prf.autoCloseBrackets((x) => { eachWin((w) => { !w.bwId && w.autoCloseBrackets(!!x); }); });
  D.prf.ilf((x) => {
    const i = x ? -1 : D.prf.indent();
    eachWin((w) => { !w.bwId && w.id && w.indent(i); });
  });
  D.prf.indent((x) => {
    const i = D.prf.ilf() ? -1 : x;
    eachWin((w) => { !w.bwId && w.id && w.indent(i); });
  });
  D.prf.fold((x) => {
    eachWin((w) => { w.id && !w.bwId && w.fold(!!x); });
    updMenu();
  });
  D.prf.matchBrackets((x) => { eachWin((w) => { !w.bwId && w.matchBrackets(!!x); }); });
  const togglePanel = (on, compName, compTitle, left) => {
    if (!on) {
      gl.root.getComponentsByName(compName).forEach((x) => { x.container.close(); });
      return;
    }
    // var si=D.ide.wins[0].cm.getScrollInfo() //remember session scroll position
    let p = gl.root.contentItems[0];
    if (p.type !== 'row') {
      const row = gl.createContentItem({ type: 'row' }, p);
      p.parent.replaceChild(p, row);
      row.addChild(p, 0, true); row.callDownwards('setSize');
      p = row;
    }
    p.addChild({
      type: 'component',
      componentName: compName,
      title: compTitle,
      fixedSize: true,
    }, left ? 0 : p.contentItems.length);
    // // D.ide.wins[0].me.scrollTo(si.left,si.top)
    const w = left ? 200 : 300;
    D.ide[`${compName.toUpperCase()}width`] = w;
    D.ide[`${compName}w`] = w;
    D.ide.focusMRUWin();
  };
  const toggleWSE = (x) => {
    togglePanel(x, 'wse', 'Workspace Explorer', 1);
    ide.wse.refresh();
    updMenu();
  };
  const toggleDBG = (x) => {
    toggleStats();
    togglePanel(x, 'dbg', 'Debug', 0);
    updMenu();
  };
  if (!ide.floating) {
    D.prf.wse(toggleWSE);
    D.prf.dbg(toggleDBG);
    D.prf.wse() && setTimeout(() => toggleWSE(D.prf.wse()), 500);
    D.prf.dbg() && setTimeout(() => toggleDBG(D.prf.dbg()), 500);
  }
  // Restore editor focus only while this native window is still active.
  D.mac && !ide.floating && setTimeout(async () => {
    if (D.wm) {
      try {
        if (!await D.wm.main().isFocused()) return;
      } catch { return; } // The window may have closed before the timer fires.
    } else if (!document.hasFocus()) return;
    const focused = ide.focusedWin;
    const w = focused && ide.wins[focused.id] === focused ? focused : ide.getMRUWin();
    w && w.focus();
  }, 500);
  D.prf.lineNums((x) => {
    eachWin((w) => w.setLN && w.setLN(x));
    updMenu();
  });
  D.prf.breakPts((x) => {
    eachWin((w) => w.setBP && w.setBP(x));
    updMenu();
  });
  D.prf.wrap(() => { updMenu(); });
  D.prf.blockCursor((x) => { eachWin((w) => !w.bwId && w.blockCursor(!!x)); });
  D.prf.cursorBlinking((x) => { eachWin((w) => !w.bwId && w.cursorBlinking(x)); });
  D.prf.renderLineHighlight((x) => { eachWin((w) => !w.bwId && w.renderLineHighlight(x)); });
  D.prf.autocompletion((x) => { eachWin((w) => !w.bwId && w.autocompletion(x === 'classic')); });
  D.prf.autocompletionDelay((x) => { eachWin((w) => !w.bwId && w.autocompletionDelay(x)); });
  D.prf.minimapEnabled((x) => { eachWin((w) => !w.bwId && w.minimapEnabled(!!x)); });
  D.prf.minimapRenderCharacters((x) => {
    eachWin((w) => !w.bwId && w.minimapRenderCharacters(!!x));
  });
  D.prf.minimapShowSlider((x) => { eachWin((w) => !w.bwId && w.minimapShowSlider(x)); });
  D.prf.pauseOnError((x) => {
    D.send('SetConfiguration', {
      configurations: [{ name: 'AUTO_PAUSE_THREADS', value: x ? '1' : '0' }],
    });
  });
  D.prf.selectionHighlight((x) => { eachWin((w) => !w.bwId && w.selectionHighlight(x)); });
  D.prf.showSessionMargin((x) => { !ide.floating && ide.wins['0'].showSessionMargin(x); });
  D.prf.showEditorToolbar((x) => {
    $('.ride_win.edit_trace').toggleClass('no-toolbar', !x);
    updTopBtm();
    updMenu();
  });
  D.prf.snippetSuggestions((x) => { eachWin((w) => !w.bwId && w.snippetSuggestions(x)); });
  D.prf.zoom(ide.zoom.bind(ide));

  ide.handlers = { // for Ride protocol messages
    Identify(x) {
      D.remoteIdentification = x;
      D.apiVersion = x.apiVersion || 0;
      D.isClassic = x.arch[0] === 'C';
      if (D.isClassic) {
        Object.keys(D.bq).forEach((k) => {
          const sysfn = `u${D.bq[k].codePointAt(0).toString(16)}`;
          if (D.syntax.sysfns_classic.includes(sysfn)) D.bq[k] = `⎕${sysfn}`;
        });
        D.bqbqc.forEach((p) => {
          const sysfn = `u${p.text.codePointAt(0).toString(16)}`;
          if (D.syntax.sysfns_classic.includes(sysfn)) p.text = `⎕${sysfn}`;
        });
      }
      D.InitHelp(x.version);
      ide.updTitle();
      ide.connected = 1;
      ide.updateInputState();
      ide.updPW();
      clearTimeout(D.tmr);
      delete D.tmr;
      if (D.apiVersion > 0) {
        D.send('GetLog', { format: 'json' });
      }
    },
    ReplyIdentify(x) { ide.handlers.Identify(x); },
    InvalidSyntax() { $.err('Invalid syntax.', 'Interpreter error'); },
    Disconnect(x) {
      const m = x.message.toLowerCase(); ide.die();
      if (m === 'dyalog session has ended') {
        ide.connected = 0; window.close();
        ide.w3500 && ide.w3500.close();
      } else { $.err(x.message, 'Interpreter disconnected'); }
    },
    SysError(x) { $.err(x.text, 'SysError'); ide.die(); },
    InternalError(x) { $.err(`An error (${x.error_text || x.error}) occurred processing ${x.message}`, 'Internal Error'); },
    NotificationMessage(x) { $.alert(x.message, 'Notification'); },
    UpdateDisplayName(x) {
      ide.wsid = x.displayName;
      ide.updTitle();
      ide.wse && ide.wse.refresh();
    },
    UpdateSessionCaption(x) {
      ide.sessionCaption = x.text;
      ide.updTitle();
      ide.wse && ide.wse.refresh();
    },
    EchoInput(x) {
      ide.wins[0].add([{ text: x.input, group: x.group || 0, type: x.type || 14 }], 1);
    },
    SetPromptType(x) {
      const t = x.type;
      if (t) ide.inputOperation = null;
      ide.promptType = t;
      ide.promptReceived = true;
      ide.updateInputState();
      if (t && ide.pending.length) {
        D.send('Execute', { trace: 0, text: `${ide.pending.shift()}\n` });
        ide.wins[0].prompt(t);
      } else eachWin((w) => { w.prompt(t); });
      if (t) {
        ide.wins[0].preserveDraft = false;
        ide.inlineInspection = null;
      }
      ide.refreshInlineInspectionState();
      (t === 2 || t === 4) && ide.wins[0].focus(); // ⎕ / ⍞ input
      if (t === 1) {
        ide.getStats();
        ide.wse && ide.wse.refresh();
      }
      if (t === 1 && ide.bannerDone === 0) {
        // arrange for the banner to appear at the top of the session window
        ide.bannerDone = 1;
        const { me } = ide.wins[0];
        // The log can arrive after the first prompt, so this prompt may come
        // while a window opened since then has the focus.
        if (ide.focusedWin === ide.wins[0]) me.focus();
        if (!D.spawned) return;
        const txt = me.getValue().split('\n');
        let i = txt.length;
        while (--i) { if (/^Dyalog APL/.test(txt[i])) break; }
        setTimeout(() => {
          me.revealRangeAtTop(new monaco.Range(i + 1, 1, i + 1, 1));
          me.setPosition({ ...me.getPosition(), column: 7 });
        }, 1);
      }
    },
    HadError() {
      // On error interpreter may open a new tracer window within a goldenlayout container
      // and if configured, code formatted by interpretter.
      // Each of these will set the focus on the new window,
      // but on error we want focus on SE.
      ide.pending.splice(0, ide.pending.length);
      if (ide.pasteSources.size) {
        const names = [...ide.pasteSources].map((name) => `'${name}'`).join(' ');
        const cleanup = `⍬⊣⎕SE.⎕EX ${names}`;
        ide.pending.push(cleanup);
        ide.pasteCleanup = `${cleanup}\n`;
      }
      ide.pasteFinishes.clear();
      ide.pasteStarts.clear();
      const se = ide.wins['0'];
      se.focus();
      // set timer in case no new window is opened
      se.hadErrTmr = setTimeout(() => { ide.hadErr = -1; delete se.hadErrTmr; }, 100);
      ide.hadErr = 0; // initialise counter to delay setting focus on session
    },
    GotoWindow(x) {
      const w = ide.wins[x.win];
      w && w.focus();
    },
    WindowTypeChanged(x) {
      ide.wins[x.win].setTC(x.tracer);
      ide.refreshInlineInspectionState();
    },
    ReplyGetAutocomplete(x) { const w = ide.wins[x.token]; w && w.processAutocompleteReply(x); },
    ReplyGetHelpInformation(x) {
      if (x.url.length === 0) ide.getHelpExecutor.reject({ supported: true, msg: 'No help found' });
      else ide.getHelpExecutor.resolve(x.url);
    },
    ReplyGetLanguageBar(x) {
      const { entries } = x;
      D.lb.order = entries.map((k) => k.avchar || ' ').join('');
      entries.forEach((k) => {
        if (k.avchar) {
          D.lb.tips[k.avchar] = [
            `${k.name} (${k.avchar})`,
            k.helptext.join('\n'),
          ];
          D.sqglDesc[k.avchar] = k.name;
        }
      });
      ide.lbarRecreate();
    },
    ReplyGetSyntaxInformation(x) {
      D.parseSyntaxInformation(x);
      D.ipc && D.ipc.server.broadcast('syntax', D.syntax);
    },
    ValueTip(x) {
      const req = ide.valueTipRequests[x.token];
      if (!req) return;
      if (req.source === 'monaco') {
        ide.wins[req.id].ValueTip(x);
      } else if (req.source === 'wse') {
        ide.wse.valueTip(req.id, x);
      } else {
        // eslint-disable-next-line no-console -- reported in the webview log
        console.log(`unknown source: ${req.source}`);
      }
      delete ide.valueTipRequests[x.token];
    },
    SetHighlightLine(x) {
      const w = D.wins[x.win];
      w.HIGHLIGHT = {
        lineStart: x.line + 1,
        lineEnd: x.end_line + 1,
        colStart: x.start_col + 1,
        colEnd: x.end_col + 1,
      };
      w.SetHighlightLine(ide.hadErr, x.line + 1, x.end_line + 1, x.start_col + 1, x.end_col + 1);
      ide.hadErr > 0 && (ide.hadErr -= 1);
      D.prf.wse() && ide.wse.refresh();
      ide.focusWin(w);
    },
    UpdateWindow(x) {
      const w = ide.wins[x.token];
      if (w) {
        w.entityType = x.entityType;
        w.specialWindow = x.special_window;
        w.update(x);
        ide.refreshInlineInspectionState();
      }
    },
    ReplySaveChanges(x) {
      const request = ide.saveRequests.get(x.win);
      ide.saveRequests.delete(x.win);
      const w = ide.wins[x.win];
      w && w.saved(x.err, !!(request && request.explained));
    },
    CloseWindow(x) {
      ide.saveRequests.delete(x.win);
      const w = ide.wins[x.win];
      if (!w) return;
      if (w.bwId) {
        ide.block();
        w.close();
        w.id = -1;
      } else if (w) {
        // Blur while connected so Monaco clears focus before GoldenLayout removes its DOM.
        document.activeElement.blur();
        const model = w.me.getModel();
        w.me.dispose();
        model.dispose();
        w.container && w.container.close();
      }
      delete ide.wins[x.win]; ide.focusMRUWin();
      ide.refreshInlineInspectionState();
      ide.WSEwidth = ide.wsew; ide.DBGwidth = ide.dbgw;
      ide.fitMaximised();
      w.tc && ide.getStats();
    },
    OpenWindow(ee) {
      if (!ee.debugger && D.el && process.env.RIDE_EDITOR) {
        const fs = nodeRequire('fs');
        const os = nodeRequire('os');
        const cp = nodeRequire('child_process');
        const d = `${os.tmpdir()}/dyalog`;
        fs.existsSync(d) || fs.mkdirSync(d, 7 * 8 * 8); // rwx------
        const f = `${d}/${ee.name}.dyalog`;
        fs.writeFileSync(f, ee.text.join('\n'), { encoding: 'utf8', mode: 6 * 8 * 8 }); // rw-------
        const p = cp.spawn(
          process.env.RIDE_EDITOR,
          [f],
          { env: $.extend({}, process.env, { LINE: `${1 + (ee.currentRow || 0)}` }) },
        );
        p.on('error', (x) => { $.err(x); });
        p.on('exit', () => {
          const s = fs.readFileSync(f, 'utf8'); fs.unlinkSync(f);
          D.send('SaveChanges', {
            win: ee.token,
            text: s.split('\n'),
            stop: ee.stop,
            trace: ee.trace,
            monitor: ee.monitor,
          });
          D.send('CloseWindow', { win: ee.token });
        });
        return;
      }
      if (ide.wins[0].hadErrTmr) {
        clearTimeout(ide.wins[0].hadErrTmr);
        // gl mounted + SetHighlightLine + [ReplyFormatCode]
        ide.hadErr += 2 + (D.prf.ilf() && D.prf.indentOnOpen());
      }
      const w = ee.token;
      let done;
      const editorOpts = {
        id: w,
        name: ee.name,
        tc: ee.debugger,
        entityType: ee.entityType,
        specialWindow: ee.special_window,
        promptType: ide.promptType,
      };
      !editorOpts.tc && (ide.hadErr = -1);
      ide.block(); // unblock the message queue once monaco ready
      if (D.el && D.prf.floating() && !ide.dead) {
        D.IPC_LinkEditor({ editorOpts, ee });
        done = 1;
      } else if (D.wm) D.wm.main().focus();
      if (done) return;
      // Clear Monaco focus before creating an editor and reparenting the focused DOM.
      document.activeElement.blur();
      const ed = new D.Ed(ide, editorOpts);
      ed.focusTS = +new Date();
      ide.wins[w] = ed;
      ed.me_ready.then(() => {
        ed.open(ee);
        ide.unblock();
        ide.refreshInlineInspectionState();
      });
      // add to golden layout:
      const tc = !!ee.debugger;
      const bro = gl.root.getComponentsByName('win').filter((x) => x.id && tc === !!x.tc)[0]; // existing editor
      let p;
      if (bro) { // add next to existing editor
        p = bro.container.parent.parent;
      } else { // add to the right
        [p] = gl.root.contentItems;
        const t0 = tc ? 'column' : 'row';
        if (p.type !== t0) {
          const q = gl.createContentItem({ type: t0 }, p);
          p.parent.replaceChild(p, q);
          q.addChild(p); q.callDownwards('setSize'); p = q;
        }
      }
      const ind = p.contentItems.length - !(editorOpts.tc || !!bro || !D.prf.dbg());
      p.addChild({
        type: 'component',
        componentName: 'win',
        componentState: { id: w },
        title: ee.name,
      }, ind);
      ide.WSEwidth = ide.wsew; ide.DBGwidth = ide.dbgw;
      ide.fitMaximised();
      if (tc) {
        ide.getStats();
        ide.wins[0].scrollCursorIntoView();
      }
    },
    ShowHTML(x) {
      if (D.nb && D.nb.claimsHTML()) return;
      if (D.el) {
        const fs = nodeRequire('fs');
        const path = nodeRequire('path');
        const file = path.join(D.el.app.getPath('temp'), 'ib3500.html');
        fs.existsSync(file) && fs.rmSync(file, { force: true });
        const html = `<?xml version="1.0" encoding="UTF-8"?>${x.html}`;
        fs.writeFileSync(file, html, { encoding: 'utf8' });
        let w = ide.w3500;
        if (w) {
          w.navigate(`file://${file}`);
        } else {
          w = D.wm.create({
            width: 800,
            height: 500,
            webPreferences: {
              contextIsolation: true,
              nodeIntegration: false,
            },
          }, `file://${file}`);
          ide.w3500 = w;
          w.onClosed(() => { if (ide.w3500 === w) delete ide.w3500; });
        }
        w.setTitle(x.title || '3500 I-beam');
      } else {
        const init = () => {
          ide.w3500.document.body.innerHTML = x.html;
          ide.w3500.document.getElementsByTagName('title')[0].innerHTML = D.util.esc(x.title || '3500⌶');
        };
        if (ide.w3500 && !ide.w3500.closed) {
          ide.w3500.focus(); init();
        } else {
          ide.w3500 = window.open('empty.html', '3500 I-beam', 'width=800,height=500');
          ide.w3500.onload = init;
        }
      }
    },
    OptionsDialog(x) {
      if (x.text === "Can't Fix" && x.type === 4 && x.options.length === 1
        && x.options[0] === 'OK' && ide.saveRequests.size === 1) {
        [...ide.saveRequests.values()][0].explained = true;
      }
      const input = x.text === 'INPUT LIMIT' && x.type === 4
        && x.options.length === 1 && x.options[0] === 'OK' && ide.inputOperation;
      if (input && input.reply !== undefined) {
        D.send('ReplyOptionsDialog', { index: input.reply, token: x.token });
        return;
      }
      D.util.optionsDialog(x, (r) => {
        if (D.ide !== ide || !ide.connected || ide.dead
          || (input && ide.inputOperation !== input)) {
          return;
        }
        if (input) input.reply = r;
        D.send('ReplyOptionsDialog', { index: r, token: x.token });
      });
    },
    StringDialog(x) {
      D.util.stringDialog(x, (r) => {
        D.send('ReplyStringDialog', { value: r, token: x.token });
      });
    },
    TaskDialog(x) {
      D.util.taskDialog(x, (r) => {
        if (D.ide !== ide || !ide.connected || ide.dead) return;
        D.send('ReplyTaskDialog', { index: r, token: x.token });
      });
    },
    ReplyClearTraceStopMonitor(x) {
      Object.keys(ide.wins).filter((id) => +id)
        .forEach((id) => ide.wins[id].clearAllStops());
      ide.clearingStops = false;
      x.stops += ide.unsavedStops || 0;
      ide.unsavedStops = 0;
      $.alert(`The following items were cleared:
      ${x.traces} traces
      ${x.stops} stops
      ${x.monitors} monitors`, 'Clear all trace/stop/monitor');
    },
    ReplyGetSIStack(x) {
      const l = x.stack.length;
      I.sb_sis.innerText = `⎕SI: ${l}`;
      I.sb_sis.classList.toggle('active', l > 0);
      ide.dbg && ide.dbg.sistack.render(x.stack);
    },
    ReplyGetThreads(x) {
      const l = x.threads.length;
      I.sb_threads.innerText = `&: ${l}`;
      I.sb_threads.classList.toggle('active', l > 1);
      ide.dbg && ide.dbg.threads.render(x.threads);
    },
    InterpreterStatus(x) {
      if (ide.dead) return;
      if (ide.hasSubscribe && (D.prf.sbar() || /\{TID\}/i.test(D.prf.title()))
        && Object.prototype.hasOwnProperty.call(x, 'TID')) {
        const threadId = Number.isInteger(x.TID) && x.TID >= 0 ? x.TID : undefined;
        if (threadId !== ide.threadId) {
          ide.threadId = threadId;
          ide.updTitle();
        }
      }
      // update status bar fields here
      I.sb_ml.innerText = `⎕ML: ${x.ML}`;
      I.sb_io.innerText = `⎕IO: ${x.IO}`;
      I.sb_sis.innerText = `⎕SI: ${x.SI}`;
      // I.sb_trap.innerText = `⎕TRAP: ${x.TRAP}`; // TRAP doesn't display a value
      I.sb_dq.innerText = `⎕DQ: ${x.DQ}`;
      I.sb_threads.innerText = `&: ${x.NumThreads}`;
      I.sb_cc.innerText = `CC: ${x.CompactCount}`;
      I.sb_gc.innerText = `GC: ${x.GarbageCount}`;
      // Eventually we would like to read the default values from the interpreter.
      I.sb_ml.classList.toggle('active', x.ML !== 1);
      I.sb_io.classList.toggle('active', x.IO !== 1);
      I.sb_sis.classList.toggle('active', x.SI > 0);
      I.sb_trap.classList.toggle('active', x.TRAP !== 0);
      I.sb_dq.classList.toggle('active', x.DQ !== 0);
      I.sb_threads.classList.toggle('active', x.NumThreads > 1);
    },
    ReplyFormatCode(x) {
      const w = D.wins[x.win];
      w.ReplyFormatCode(x.text);
      ide.hadErr > 0 && (ide.hadErr -= 1);
      if (!ide.isInlineInspection(w)) ide.focusWin(w);
    },
    ReplyGetConfiguration(x) {
      x.configurations.forEach((c) => {
        if (c.name === 'AUTO_PAUSE_THREADS') D.prf.pauseOnError(c.value === '1');
      });
    },
    ReplyTreeList(x) { ide.wse.replyTreeList(x); },
    StatusOutput(x) {
      if (!D.el) return;
      const ready = D.ensureHelper ? D.ensureHelper('status') : Promise.resolve(D.stw_bw);
      ready.then((helper) => {
        if (D.ide === ide && !ide.dead) D.ipc.server.emit(helper.socket, 'add', x);
      }).catch((error) => $.err(error.message, 'Status Output'));
      !D.prf.statusWindow() && D.prf.autoStatus() && D.prf.statusWindow(1);
    },
    ReplyGetLog(x) {
      let lines;
      if (typeof x.result[0] === 'string') {
        lines = x.result.map((t) => ({ text: `${t}\n`, group: 0, type: 0 }));
        if (lines[lines.length - 1].text === '\n') lines.pop();
      } else {
        lines = x.result.map((l) => ({ text: `${l.text}\n`, group: l.group, type: l.type }));
      }
      ide.wins[0].add(lines, 2);
      ide.bannerDone = 0;
    },
    SetSessionLineGroup(x) {
      ide.wins[0].setLineGroup(x.line_offset, x.group);
    },
    UnknownCommand(x) {
      if (x.name === 'ClearTraceStopMonitor') {
        ide.clearingStops = false;
        ide.unsavedStops = 0;
        toastr.warning('Clear all trace/stop/monitor not supported by the interpreter');
      } else if (x.name === 'GetHelpInformation') {
        ide.getHelpExecutor.reject({ supported: false, msg: 'GetHelpInformation not implemented on remote interpreter' });
      } else if (x.name === 'Subscribe') {
        // flag to fallback for status updates.
        ide.hasSubscribe = false;
        ide.threadId = undefined;
        ide.updTitle();
        I.sb_ml.hidden = true;
        I.sb_io.hidden = true;
        I.sb_trap.hidden = true;
        I.sb_dq.hidden = true;
        I.sb_cc.hidden = true;
        I.sb_gc.hidden = true;
        toggleStats();
      } else if (x.name === 'GetConfiguration') {
        D.get_configuration_na = 1;
        updMenu();
      }
    },
  };
};
D.IDE.prototype = {
  isInlineInspection(w) {
    return !!w && w.specialWindow >= 16 && w.specialWindow <= 24;
  },
  inlineTracer() {
    return Object.values(this.wins).find((w) => {
      const h = w.HIGHLIGHT;
      return w.tc && h && h.colStart > 0 && h.colEnd > 0
        && (h.lineEnd > h.lineStart || h.colEnd > h.colStart);
    });
  },
  canRunOutputCommand() {
    if (this.floating) return !!(this.connected && !this.dead && this.outputCommandAvailable);
    return !!(this.connected && !this.dead && this.promptReceived && this.promptType === 1
      && !this.inputOperation && !this.inlineInspection && !this.pending.length && this.quiescent()
      && !(this.silex && this.silex.busy()));
  },
  runOutputCommand(code, me) {
    if (!Object.prototype.hasOwnProperty.call(D.outputCommands, code)) return;
    const w = (me && me.dyalogCmds) || this.focusedWin;
    if (!w || this.wins[w.id] !== w) return;
    if (this.floating) {
      this.ipc.emit('runOutputCommand', [code, w.id]);
      return;
    }
    if (!this.canRunOutputCommand()) return;
    this.wins[0].preserveDraft = true;
    D.send('Execute', { text: `${D.outputCommands[code]}\n`, trace: 0 });
  },
  refreshOutputCommandState() {
    const available = this.canRunOutputCommand();
    if (this.lastOutputCommandState === available) return;
    this.lastOutputCommandState = available;
    if (!this.floating && D.ipc && D.ipc.server) {
      D.ipc.server.broadcast('outputCommandState', available);
    }
    D.refreshOutputCommandMenu && D.refreshOutputCommandMenu();
  },
  canInspectInline() {
    if (this.floating) return !!this.inlineInspectionAvailable;
    return !!(this.canRunOutputCommand() && this.inlineTracer());
  },
  refreshInlineInspectionState() {
    this.refreshOutputCommandState();
    const available = this.canInspectInline();
    if (this.lastInlineInspectionState === available) return;
    this.lastInlineInspectionState = available;
    if (!this.floating && D.ipc && D.ipc.server) {
      D.ipc.server.broadcast('inlineInspectionState', available);
    }
    D.refreshInlineTracingMenu && D.refreshInlineTracingMenu();
  },
  inlineInspectionKind(aspect) {
    const aspects = {
      left: 16,
      right: 17,
      axis: 18,
      function: 19,
      pleft: 20,
      pright: 21,
      result: 22,
      paxis: 23,
      pfunction: 24,
    };
    const key = typeof aspect === 'string' ? aspect.toLowerCase() : '';
    return Object.prototype.hasOwnProperty.call(aspects, key) ? aspects[key] : undefined;
  },
  openInlineInspection(aspect, me) {
    const kind = this.inlineInspectionKind(aspect);
    if (!kind) return;
    if (this.floating) {
      this.ipc.emit('openInlineInspection', [aspect, me && me.dyalogCmds.id]);
      return;
    }
    if (!this.canInspectInline()) return;
    this.inlineInspection = kind;
    this.wins[0].preserveDraft = true;
    D.send('Execute', { text: `]IT.${aspect}\n`, trace: 0 });
    this.refreshInlineInspectionState();
  },
  stepInline(me) {
    const w = (me && me.dyalogCmds) || this.focusedWin;
    if (!w) return;
    if (this.isInlineInspection(w)) {
      if (this.floating) this.ipc.emit('stepInline', w.id);
      else if (this.canInspectInline()) {
        const tracer = this.inlineTracer();
        tracer.focus(); tracer.execCommand('IT');
      }
    } else if (this.connected && !this.dead) w.execCommand('IT');
  },
  updateInputState() {
    const ide = this;
    I.sb_busy.hidden = !!ide.floating;
    if (ide.floating) return;
    let text = 'Interpreter unavailable';
    if (ide.dead) text = 'Disconnected';
    else if (ide.connected && ide.promptReceived) {
      text = ide.silex && ide.silex.busy() ? 'Busy' : ['Busy', 'Ready', 'Enter expression (⎕)', 'Multiline input',
        'Enter text (⍞)', 'Awaiting input'][ide.promptType] || 'Input status unknown';
    }
    I.sb_input_state.textContent = text;
    I.sb_busy.title = text;
    I.sb_busy_icon.hidden = text !== 'Busy';
  },
  getValueTip(source, id, request) {
    const ide = this;
    if (this.floating) {
      this.ipc.emit('getValueTip', [source, id, request]);
    } else {
      request.token = ide.valueTipToken++;
      ide.valueTipRequests[request.token] = { id, source };
      D.send('GetValueTip', request);
    }
  },
  setConnInfo(x, y, z) {
    const ide = this;
    ide.host = x;
    ide.port = y;
    ide.profile = z;
    ide.updTitle();
  },
  setCursorPosition(p, lc) {
    I.sb_cp.innerText = `Pos: ${p.lineNumber - 1}/${lc},${p.column - 1}`;
  },
  cword(me, position) { // apl identifier under cursor
    const p = position || me.getPosition();
    const c = p.column - 1;
    const s = me.getModel().getLineContent(p.lineNumber);
    const [loc] = RegExp(`⎕?${D.syntax.name}?$`).exec(s.slice(0, c)); // match left of cursor
    const [roc] = RegExp(`^⎕?[${D.syntax.letter}\\d]*`).exec(s.slice(c)); // match right of cursor
    return (RegExp(`^(${D.syntax.sysvar}|${D.syntax.name})?\\b`, 'i').exec(loc + roc) || [''])[0];
  },
  die() { // don't really, just pretend
    D.agent && D.agent.clearErrorContext && D.agent.clearErrorContext();
    const ide = this;
    if (ide.dead) return;
    ide.dead = 1;
    ide.silex && ide.silex.cancel('disconnected');
    D.util && D.util.cancelDialogs && D.util.cancelDialogs(ide);
    ide.connected = 0;
    D.nb && D.nb.disconnected();
    ide.threadId = undefined;
    if (!ide.floating) ide.updTitle();
    ide.updateInputState();
    ide.clearingStops = false;
    ide.unsavedStops = 0;
    ide.saveRequests.clear();
    ide.inputOperation = null;
    ide.inlineInspection = null;
    if (ide.wins[0]) ide.wins[0].preserveDraft = false;
    ide.refreshInlineInspectionState();
    ide.pasteSources.clear();
    ide.pasteFinishes.clear();
    ide.pasteStarts.clear();
    ide.dom.classList.add('disconnected');
    Object.keys(ide.wins).forEach((k) => { ide.wins[k].die(); });
  },
  updPW(x) { this.wins[0] && this.wins[0].updPW(x); },
  updTitle() { // change listener for D.prf.title
    const ide = this;
    const ri = D.remoteIdentification || {};
    const [ch, bits] = (ri.arch || '').split('/');
    const [va, vb, vc] = (ri.version || '').split('.');
    const v = D.versionInfo || {};
    const [rva, rvb, rvc] = (v.version || '').split('.');
    const m = {
      '{CAPTION}': ide.sessionCaption || ide.wsid,
      '{WSID}': ide.wsid,
      '{HOST}': ide.host,
      '{PORT}': ide.port,
      '{VER_A}': va,
      '{VER_B}': vb,
      '{VER_C}': vc,
      '{VER}': ri.version,
      '{PROFILE}': ide.profile,
      '{PID}': ri.pid,
      '{TID}': ide.threadId === undefined ? '?' : String(ide.threadId),
      '{CHARS}': ch,
      '{BITS}': bits,
      '{RIDE_PID}': D.el ? D.el.process.pid : '?',
      '{RIDE_VER_A}': rva,
      '{RIDE_VER_B}': rvb,
      '{RIDE_VER_C}': rvc,
      '{RIDE_VER}': v.version,
    };
    ide.caption = D.prf.title().replace(/\{\w+\}/g, (x) => m[x.toUpperCase()] || x) || 'Dyalog';
    D.ipc && D.ipc.server.broadcast('caption', ide.caption);
    document.title = ide.caption;
  },
  focusWin(w) {
    if (this.hadErr === 0) {
      // A floating window that is still being shown takes the OS focus when it appears, so the
      // session asks for it afterwards.
      const focus = () => { D.wm && D.wm.main().focus(); this.wins[0].focus(); };
      D.ipcShown ? D.ipcShown.then(focus, focus) : focus();
      delete this.wins[0].hadErrTmr;
      this.hadErr = -1;
    } else if (this.hadErr < 0) { w && w.focus(); } // w may have closed
  },
  focusMRUWin() { // most recently used
    const w = this.getMRUWin();
    if (!w) return; // a floating editor window with no editor left
    D.wm && !w.bwId && D.wm.main().focus();
    w.focus();
  },
  getMRUWin(tracer) { // most recently focused window (filtered by tracer if set)
    const { wins } = this;
    let t = 0;
    let w = wins[0];
    Object.keys(wins).forEach((k) => {
      const x = wins[k];
      if (x.id && (!tracer || !!x.tc) && t <= x.focusTS) {
        w = x;
        t = x.focusTS;
      }
    });
    return (!tracer || !!w.tc) && w;
  },
  zoom(z) {
    const b = this.dom.ownerDocument.body;
    b.className = `zoom${z} ${b.className.split(/\s+/).filter((s) => !/^zoom-?\d+$/.test(s)).join(' ')}`;
    this.gl.container.resize();
    if (this.floating) {
      D.ipc.of.ride_master.emit('zoom', z);
      return;
    }
    const { wins } = this;
    const se = wins['0'];
    Object.keys(wins).forEach((x) => { wins[x].zoom(z); });
    se && se.restoreScrollPos();
  },
  ASW: D.prf.autoStatus.toggle,
  LBR: D.prf.lbar.toggle,
  TTB: D.prf.showEditorToolbar.toggle,
  SBR: D.prf.sbar.toggle,
  SSW: D.prf.statusWindow.toggle,
  FLT: D.prf.floating.toggle,
  WRP: D.prf.wrap.toggle,
  TVB: D.prf.breakPts.toggle,
  LN: D.prf.lineNums.toggle,
  TVO: D.prf.fold.toggle,
  CVH() {
    if (this.floating) this.ipc.emit('CVH');
    else this.wins[0].CVH();
  },
  UND() { this.focusedWin.me.trigger('D', 'undo'); },
  RDO() { this.focusedWin.me.trigger('D', 'redo'); },
  Edit(data) {
    if (this.floating) { this.ipc.emit('Edit', data); return; }
    D.pendingEdit = D.pendingEdit || data;
    D.pendingEdit.unsaved = D.pendingEdit.unsaved || {};
    const u = D.pendingEdit.unsaved;
    let v;
    let w;
    let bws = 0;
    Object.keys(this.wins).forEach((k) => {
      w = this.wins[k];
      v = +k && (w.getUnsaved ? w.getUnsaved() : -1);
      if (v) u[k] = v;
      bws = bws || v === -1;
    });
    if (bws && D.ipc.server) {
      D.ipc.server.broadcast('getUnsaved');
    } else {
      D.send('Edit', D.pendingEdit);
      delete D.pendingEdit;
    }
  },
  getUnsaved() {
    const r = {};
    Object.keys(this.wins).forEach((k) => {
      r[k] = this.wins[k].getUnsaved();
    });
    return r;
  },
  _disconnected() { this.die(); }, // invoked from cn.js
  lbarRecreate() {
    const d = D.lb.order; // d:default order
    const u = D.prf.lbarOrder(); // u:user's order
    let r = '';
    if (d !== u) {
      for (let i = 0; i < d.length; i++) {
        if (!u.includes(d[i]) && /\S/.test(d[i])) r += d[i]; // r:set difference between d and u
      }
    }
    I.lb_inner.innerHTML = D.prf.lbarOrder()
      .replace(/\s*$/, `\xa0${r}${r && '\xa0'}`) // replace any trailing spaces with missing glyphs and final nbs
      .replace(/\s+/g, '\xa0').replace(/(.)/g, '<b>$1</b>'); // replace white spaces with single nbs and markup
  },
  onbeforeunload(e) { // called when the user presses [X] on the OS window
    const ide = this;
    if (ide.floating && ide.connected) { e.returnValue = false; }
    if (!ide.dead) {
      Object.keys(ide.wins).forEach((k) => {
        const ed = ide.wins[k];
        const { me } = ed;
        if (ed.tc || (me.getValue() === ed.oText && `${ed.getStops()}` === `${ed.oStop}`)) {
          ed.EP(me);
        } else {
          ed.onClose();
        }
      });
    }
  },
  requestHelp(line, pos) {
    return new Promise((resolve, reject) => {
      const ide = this;
      ide.getHelpExecutor = { resolve, reject };
      D.send('GetHelpInformation', { line, pos });
    });
  },
};
