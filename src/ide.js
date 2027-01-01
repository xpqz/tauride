/* eslint-disable no-plusplus */
// represents the main screen of a connected Ride
// holds refs to the session (.win[0]), editors/tracers (.win[i])
// and an instance of the workspace explorer (.wse) defined in wse.js
// manages the language bar and the ribbon, their tooltips, and the insertion of characters
// processes incoming Ride protocol messages
D.IDE = function IDE(opts = {}) {
  const ide = this;
  I.cn.hidden = 1;
  D.prfPane && D.prfPane.closePage();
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
        ide.wins[0].preserveDraft || ide.wins[0].hold();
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
      if (ide.promptType === 3 && /^(ExitMultilineInput|WeakInterrupt|StrongInterrupt)$/.test(name)) {
        ide.wins[0].abandoned = true;
      }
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
      // From the first line on, the Session shows its end, not the banner.
      ide.bannerDone = 1;
      D.send('Execute', { trace: tc, text: `${es[0]}\n` });
      ide.getStats();
    }
  };
  // Quits the function at the top of the stack when it is not open in a tracer. An empty line that
  // is traced opens the tracer, and OpenWindow then asks for it to be closed. The interpreter sends
  // no prompt after that line, so it bypasses what waits for one.
  ide.openTracerToQuit = () => {
    const request = {};
    ide.quitTracer = request;
    ide.rawSend('Execute', { trace: 1, text: '\n' });
    setTimeout(() => {
      if (ide.quitTracer !== request || ide.dead) return;
      ide.quitTracer = null;
      toastr.warning('The tracer did not open, so the function was not quit.', 'Quit top function');
    }, 3000);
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
    // A click on the bar leaves the keyboard where it is.
    I.sb.onmousedown = (e) => { e.preventDefault(); };
    // The second click of a double-click would undo the first.
    I.sb_threads.onclick = (e) => { if (e.detail < 2) D.commands.THR(); };
    I.sb_sis.onclick = (e) => { if (e.detail < 2) D.commands.SIS(); };
    // Modified assignment changes the ⎕IO in use, although silent execution runs in a dfn.
    I.sb_io.ondblclick = () => { D.runSilex('⎕IO=←0'); };
    // The first click of a double-click may have ended what was running, and then the second does
    // nothing.
    I.sb_busy.onclick = (e) => { if (e.detail < 2 && ide.isBusy()) D.commands.WI(); };
    I.sb_busy.ondblclick = () => { if (ide.isBusy()) D.commands.SI(); };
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
  const afterMessages = []; // what waits until the queue is empty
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
    run: null,
    filter: () => false,
    handled() {},
    busy: () => false,
    running: () => false,
    holds: () => false,
    cancel() {},
  };
  ide.silex = silex;
  if (!ide.floating && silex.run) D.silexClaims = silex.claims;
  if (!ide.floating && silex.run) {
    D.send = silex.send;
    if (ideSend.sessionSend) D.send.sessionSend = ideSend.sessionSend;
  }
  // Formats lines of the Session; see src/reformat.js.
  ide.reformat = D.reformatCore && !ide.floating ? D.reformatCore.create({
    send: (name, args) => D.send(name, args),
    runRaw: (command) => (ide.promptType === 1 && D.silexCore.supports(D.remoteIdentification)
      ? silex.run(command, { raw: true, background: true }) : null),
  }) : { filter: () => false, cancel() {} };
  if (ide.reformat.claims) D.reformatClaims = ide.reformat.claims;
  // Run an APL expression without trace in the session; resolves its value
  // (as ⎕JSON sees it), rejects with the APL error (#185).
  D.silex = silex.run;
  // Runs an expression silently for an editor or a tracer, and gives the result to its method, or
  // null if there is none.
  ide.silexFor = (id, method, expr) => {
    if (ide.floating) { D.ipc.of.ride_master.emit('silexFor', [id, method, expr]); return; }
    const reply = (x) => { const w = ide.wins[id]; w && w[method](x); };
    if (silex.run) silex.run(expr, { background: true }).then(reply, () => reply(null));
    else reply(null);
  };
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
    if (pfq.length && ide.wins[0].promptType && !ide.wins[0].held && !blk) {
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
      : !pfq.length && !!ide.wins[0].promptType && !ide.wins[0].held && !blk;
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
          if (ide.reformat.filter(a[0], a[1])) {
            // Ride's own window, which nobody else has to know.
          } else if (a[0] === 'AppendSessionOutput') { // special case: batch sequences of AppendSessionOutput together
            const so = a[1];
            const s = [{ text: so.result, group: so.group || 0, type: so.type || 0 }];
            const nq = Math.min(mq.length, 256);
            let i;
            for (i = 0; i < nq && mq[i][0] === 'AppendSessionOutput' && !silex.running(); i++) {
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
          silex.handled();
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
        afterMessages.splice(0).forEach((f) => { f(); });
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
  // Runs f when that is so. Until then, the prompt type and the windows can be out of date.
  ide.whenQuiescent = (f) => { if (ide.quiescent()) f(); else afterMessages.push(f); };
  ide.tracer = () => ide.getMRUWin(1);
  // The panels at the sides of the Session keep their widths in pixels: the width wanted for 'wse'
  // is ide.wsew, and so on. GoldenLayout keeps percentages of the row, which stay the same when the
  // window is resized, so fitPanels sets them again after each change of the layout.
  const PANELS = ['wse', 'threads', 'sistack', 'tokens', 'gst', 'prf', 'htm', 'log', 'status'];
  const LEAST_WIDTH = 100; // of the Session, and of the editors beside it
  const fitted = {}; // the widths that fitPanels gave, which can be less than those wanted
  // The row that a panel is at a side of, and the item of that row that holds the panel. A panel
  // that shares its column with something else, such as the Session, has the width of that column.
  const panelSlot = (name) => {
    const { root } = ide.gl; // absent until the page has loaded
    const comp = root && root.getComponentsByName(name)[0];
    let item = comp && comp.container.parent.parent;
    while (item && item.parent && item.parent.type !== 'row') item = item.parent;
    if (!item || !item.parent) return null;
    const alone = item.getItemsByType('component').every((x) => PANELS.includes(x.componentName));
    return alone ? { item, row: item.parent } : null;
  };
  const rowWidth = (row) => row.element.width()
    - (row.contentItems.length - 1) * ide.gl.config.dimensions.borderWidth;
  const slotWidth = ({ item, row }) => (rowWidth(row) * item.config.width) / 100;
  // A width other than the one given last was set with a splitter or by moving a pane.
  const notePanels = () => PANELS.forEach((name) => {
    const slot = panelSlot(name);
    if (!slot) return;
    const w = slotWidth(slot);
    if (Math.abs(w - fitted[name]) < 1) return;
    ide[`${name}w`] = w;
    fitted[name] = w;
  });
  ide.fitPanels = () => {
    const slots = PANELS.map((name) => ({ name, ...panelSlot(name) })).filter((x) => x.item);
    new Set(slots.map((x) => x.row)).forEach((row) => {
      const panels = row.contentItems.map((item) => ({
        item, names: slots.filter((x) => x.item === item).map((x) => x.name),
      })).filter((x) => x.names.length);
      const rest = row.contentItems.filter((x) => !panels.some((y) => y.item === x));
      const wanted = panels.map((x) => Math.max(...x.names.map((n) => ide[`${n}w`])));
      const sum = (list) => list.reduce((x, y) => x + y, 0);
      const total = rowWidth(row);
      if (!rest.length || !(total > 0) || !(sum(wanted) > 0)) return;
      const room = Math.max(0, total - rest.length * LEAST_WIDTH);
      const scale = Math.min(1, room / sum(wanted));
      const share = sum(rest.map((x) => x.config.width));
      panels.forEach(({ item, names }, i) => {
        // GoldenLayout rounds down: the excess keeps a whole number of pixels whole.
        item.config.width = ((wanted[i] * scale + 0.01) / total) * 100;
        names.forEach((n) => { fitted[n] = wanted[i] * scale; });
      });
      const left = 100 - sum(panels.map((x) => x.item.config.width));
      rest.forEach((x) => { x.config.width *= left / share; });
      row.callDownwards('setSize');
    });
    ide.fitMaximised();
  };
  PANELS.forEach((name) => {
    Object.defineProperty(ide, `${name.toUpperCase()}width`, {
      get() {
        const comp = this.gl.root.getComponentsByName(name)[0];
        return comp && comp.container && comp.container.width;
      },
      set(w) {
        ide[`${name}w`] = w;
        ide.fitPanels();
      },
    });
  });

  // language bar and ribbon
  let ttid; // tooltip timeout id
  let tthide = 0;
  let lbDragged;
  // Requests a tooltip. place(width) gives its position for its width: { left, top }.
  const reqTip = (desc, text, place) => {
    clearTimeout(tthide); tthide = 0;
    clearTimeout(ttid);
    ttid = setTimeout(() => {
      ttid = 0;
      I.lb_tip_desc.textContent = desc;
      I.lb_tip_text.textContent = text;
      I.lb_tip.hidden = 0;
      const s = I.lb_tip.style;
      // Placed for the width it has at the left edge, where the window's does not limit it.
      s.left = '0'; s.right = '';
      const width = I.lb_tip.offsetWidth;
      const { left, top } = place(width);
      s.top = `${top}px`;
      const maxHeight = window.innerHeight - (I.lb_tip_body.getBoundingClientRect().top + 30);
      I.lb_tip_body.style.maxHeight = `${Math.max(0, maxHeight)}px`;
      if (left + width > document.body.offsetWidth) {
        s.left = ''; s.right = '0';
      } else {
        s.left = `${Math.max(0, left)}px`;
      }
    }, 20);
  };
  const below = (e) => () => {
    const r = e.getBoundingClientRect();
    return { left: r.left - 21, top: r.bottom - 3 };
  };
  // Types what an item of the language bar or the ribbon stands for. The find widget is
  // absent from the stand-in for a window in another process.
  const typeItem = (s) => {
    const w = ide.focusedWin;
    const fw = ((w.me._overlayWidgets || {})['editor.contrib.findWidget'] || {}).widget;
    const ae = document.activeElement;
    // find or replace fields focused?
    if (!w.hasFocus() && fw && [fw._findInput.inputBox, fw._replaceInput.inputBox]
      .some((box) => box.inputElement === ae)) {
      const start = ae.selectionStart;
      const { text, from, to } = D.ribbonCore.typed(s, ae.value.slice(start, ae.selectionEnd));
      D.util.insert(ae, text);
      ae.setSelectionRange(start + from, start + to);
      ae.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (D.ribbonCore.encloses(s)) w.enclose(s);
    else w.insert(s);
  };
  I.lb.onclick = (x) => {
    const s = x.target.textContent;
    if (lbDragged || x.target.nodeName !== 'B' || /\s/.test(s)) return !1;
    typeItem(s);
    return !1;
  };
  function hideTT() { I.lb_tip.hidden = 1; tthide = 0; }
  const closeTip = () => { clearTimeout(ttid); ttid = 0; clearTimeout(tthide); hideTT(); };
  const leaveItem = () => {
    clearTimeout(ttid); ttid = 0;
    tthide = tthide || setTimeout(hideTT, 200);
  };
  I.lb.onmouseout = (x) => { x.target.nodeName === 'B' && leaveItem(); };
  I.lb_tip.onmouseover = () => {
    clearTimeout(tthide); tthide = 0;
  };
  I.lb_tip.onmouseout = () => {
    clearTimeout(tthide);
    tthide = setTimeout(hideTT, 200);
  };
  const tipOf = (text) => D.ribbonCore.tip({ text }, D.lb.tips, ide.version);
  // Requests the tooltip tip, as tipOf gives it, for the text c.
  const itemTip = (c, tip, place) => {
    const k = D.getBQKeyFor(c);
    const s = k && c.charCodeAt(0) > 127 ? `Keyboard: ${D.prf.prefixKey()}${k}\n\n` : '';
    reqTip(tip[0], s + tip[1], place);
  };
  I.lb.onmouseover = (x) => {
    if (lbDragged || x.target.nodeName !== 'B') return;
    const c = x.target.textContent;
    if (/\S/.test(c)) itemTip(c, tipOf(c) || [c, ''], below(x.target));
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
    reqTip('Keyboard Shortcuts', s, below(x.currentTarget));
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
  ide.ribbon = new D.Ribbon({
    type: typeItem,
    // Clear of the items around the one it belongs to: below the ribbon, or outside a fold-out.
    tip: ({ text }, b, fold) => tipOf(text) && itemTip(text, tipOf(text), (width) => {
      if (fold) {
        const box = I.rbn_fold.getBoundingClientRect();
        return D.ribbonCore.beside(box, width, document.body.offsetWidth);
      }
      const top = I.rbn.getBoundingClientRect().bottom;
      return { left: b.getBoundingClientRect().left - 21, top };
    }),
    hideTip: leaveItem,
    closeTip,
    version: () => ide.version,
    resized() { updTopBtm(); }, // eslint-disable-line no-use-before-define
  });
  // The interpreter's version, which the ribbon depends on. The windows of floating editors have
  // it from the main window.
  ide.setVersion = (version) => {
    ide.version = version;
    ide.ribbon.build();
    D.ipc && !ide.floating && D.ipc.server.broadcast('version', version);
  };

  const eachWin = (f) => { Object.keys(ide.wins).forEach((k) => { f(ide.wins[k]); }); };
  // Tab titles are names from the interpreter: text, not markup. GoldenLayout
  // inserts a title as markup in a tab and in the proxy shown while one is dragged.
  const { controls } = GoldenLayout.__lm;
  controls.Tab.prototype.setTitle = function setTitle(t) {
    this.element.attr('title', t);
    this.titleElement.text(t);
  };
  // GoldenLayout's own version lays the row out before the new item has the size of the old one.
  // That changes the widths of its neighbours, for example when a column is replaced by the one
  // pane left in it.
  const { AbstractContentItem, RowOrColumn } = GoldenLayout.__lm.items;
  RowOrColumn.prototype.replaceChild = function replaceChild(old, item) {
    item.config[this._dimension] = old.config[this._dimension];
    AbstractContentItem.prototype.replaceChild.call(this, old, item); // lays the row out
    this.emitBubblingEvent('stateChanged');
  };
  const { DragProxy } = controls;
  controls.DragProxy = function TextTitleDragProxy(...args) {
    const { config } = args[4]; // the content item dragged
    const { title } = config;
    config.title = D.util.esc(String(title));
    try {
      DragProxy.apply(this, args);
    } finally {
      config.title = title;
    }
    this.element.find('.lm_tab').attr('title', title);
  };
  Object.assign(controls.DragProxy, DragProxy);
  controls.DragProxy.prototype = DragProxy.prototype;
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
      // An editor gets a new tab when it moves, and a floating one gets its tab after it opens.
      w.updateTab && w.updateTab();
      tab.element.click(() => {
        w.me && w.me.focus();
        w.focus();
        // A tracer's tab makes its thread current, as the threads list does.
        if (w.tc && w.tid != null && w.tid !== ide.threadId) D.send('SetThread', { tid: w.tid });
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
      // The count and focusWin go together, so the last of an error's events focuses the session.
      setTimeout(() => {
        ide.hadErr > 0 && (ide.hadErr -= 1);
        ide.focusWin(w);
      }, 10);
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
    return u;
  }
  function Threads(c) {
    const u = new D.Threads();
    ide.threads = u;
    u.container = c;
    c.getElement().append(u.dom);
    return u;
  }
  function SIStack(c) {
    const u = new D.SIStack();
    ide.sistack = u;
    u.container = c;
    c.getElement().append(u.dom);
    return u;
  }
  function Tokens(c) {
    const u = new D.Tokens();
    ide.tokens = u;
    u.container = c;
    c.getElement().append(u.dom);
    return u;
  }
  function GST(c) {
    const u = ide.gst || new D.GST();
    ide.gst = u;
    u.container = c;
    c.getElement().append(u.dom);
    return u;
  }
  function HTM(c) {
    const dom = document.createElement('div');
    dom.className = 'html_pane';
    c.getElement().append(dom);
    return { container: c, dom };
  }
  function Preferences(c) {
    const pane = D.prfPane; // src/prf_ui.js
    this.container = c;
    pane.mount(c.getElement()[0]);
    c.on('resize', pane.fit);
    c.on('shown', pane.fit);
    c.on('hide', pane.hide);
    c.on('destroy', pane.unmount);
    c.on('tab', (tab) => { tab.element.click(pane.focus); });
  }
  const outputPane = (name) => function OutputPane(c) {
    const pane = D.outputPanes.view(name);
    pane.container = c;
    c.getElement().append(pane.dom);
    c.on('open', pane.restore);
    return pane;
  };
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
  // Maximises or restores a pane or stack. Moving it in the document takes the keyboard focus from
  // what it holds, and WebKit sends no blur event for that: Monaco would still count the editor as
  // focused and ignore the next focus() or click. A window without the focus sends no blur event
  // even for blur(), so its element gets one here.
  ide.toggleMaximise = (item) => {
    const el = item.element[0];
    const doc = el.ownerDocument;
    const a = doc.activeElement;
    if (a && el.contains(a)) {
      a.blur();
      doc.hasFocus() || a.dispatchEvent(new FocusEvent('blur'));
    }
    item.toggleMaximise();
  };
  // GoldenLayout keeps its maximised state when the maximised stack is destroyed: its placeholder
  // stays in the layout and offsets what is added next, and _maximisedItem points at the removed
  // stack. A stack is restored before its last pane closes, as it is then removed with it.
  // `c` is the pane's container; its item's parent is the stack.
  ide.restoreBeforeClose = (c) => {
    const s = c && c.parent && c.parent.parent;
    if (s && s === gl._maximisedItem && s.contentItems.length === 1) ide.toggleMaximise(s);
  };
  gl.registerComponent('win', Win);
  gl.registerComponent('wse', WSE);
  gl.registerComponent('threads', Threads);
  gl.registerComponent('sistack', SIStack);
  gl.registerComponent('tokens', Tokens);
  function NB(c, state) { return D.nb.mount(c, state); }
  gl.registerComponent('nb', NB);
  gl.registerComponent('gst', GST);
  gl.registerComponent('htm', HTM);
  gl.registerComponent('prf', Preferences);
  gl.registerComponent('log', outputPane('log'));
  gl.registerComponent('status', outputPane('status'));
  // A pane drop, a panel toggle or a maximise/restore click re-parents DOM and drops the keyboard
  // focus to body. Put it back on what held it, only if nothing else has taken it since.
  const focusLost = () => {
    const a = document.activeElement;
    return document.hasFocus() && (!a || a === document.body);
  };
  // Monaco's own focus() does nothing here: it still counts the re-parented editor as focused.
  // An editor in a floating window (bwId) has no DOM in this one.
  const restoreFocus = (w) => {
    const input = w && !w.bwId && w.me && w.me.getDomNode().querySelector('textarea, .native-edit-context');
    input && focusLost() && input.focus();
  };
  // The main window can hold the keyboard while the editor used last is in another window.
  const restoreMRUFocus = () => {
    const mru = ide.getMRUWin();
    restoreFocus(mru && mru.bwId ? ide.wins[0] : mru);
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
    D.outputPanes.restore();
    const el = maximiseFocus;
    maximiseFocus = null;
    const m = gl._maximisedItem;
    // Not an element hidden behind a stack that this click maximised.
    el && el.isConnected && (!m || m.element[0].contains(el)) && focusLost() && el.focus();
    clearTimeout(sctid);
    sctid = setTimeout(() => {
      eachWin((w) => { w.stateChanged(); });
      ide.gst && ide.gst.locate();
    }, 50);
    notePanels();
  });
  gl.on('itemDropped', (x) => {
    if (x.componentName === 'prf') D.prfPane.focus();
    else restoreFocus(ide.wins[x.config.componentState && x.config.componentState.id]);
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
      case 'threads':
      case 'sistack':
      case 'tokens':
      case 'wse': {
        const { toggle } = D.prf[x.contentItem.componentName];
        x.middleClick = toggle;
        cls.off('click').click(toggle);
      }
        break;
      case 'htm':
        x.middleClick = ide.closeHtmlPane;
        cls.off('click').click(ide.closeHtmlPane);
        break;
      case 'log':
        x.middleClick = ide.toggleLogPane;
        cls.off('click').click(ide.toggleLogPane);
        break;
      case 'status':
        x.middleClick = D.prf.statusWindow.toggle;
        cls.off('click').click(D.prf.statusWindow.toggle);
        break;
      case 'gst':
        x.middleClick = ide.hideGettingStarted;
        cls.off('click').click(ide.hideGettingStarted);
        break;
      case 'prf':
        x.middleClick = D.prfPane.close;
        cls.off('click').click(D.prfPane.close);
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
  // The pane used last: clicked, or given the keyboard. Few panes besides the editors can hold it.
  let lastPane;
  const notePane = ({ target }) => {
    const [pane] = gl.root.getItemsByFilter((x) => x.isComponent
      && [x, x.container.tab].some((y) => y.element[0].contains(target)));
    lastPane = pane || lastPane;
  };
  const closes = (e) => D.keyMap.dyalog[D.strokeOf(e)] === 'CLS';
  watch('mousedown', notePane);
  watch('focusin', notePane);
  // A click on a tab does not move the keyboard: what is typed next goes to another pane.
  watch('keydown', (e) => {
    if (!closes(e) && !/^(Control|Shift|Alt|Meta)/.test(e.code)) notePane(e);
  });
  // A page in a frame that is clicked sends this window no other event.
  window.addEventListener('blur', () => notePane({ target: document.activeElement }));
  const usesPane = () => !!lastPane && lastPane.componentName !== 'win' && lastPane.element[0].isConnected;
  // Closes that pane as its x does, unless it is the Session or an editor, which have a command.
  ide.closePane = () => {
    if (!usesPane()) return false;
    lastPane.container.tab.closeElement.click();
    restoreMRUFocus();
    return true;
  };
  // The shortcuts of an editor do not reach the other panes.
  document.addEventListener('keydown', (e) => {
    const inLayout = e.target === document.body || ide.dom.contains(e.target);
    if (inLayout && !$('.ui-widget-overlay').length && closes(e) && ide.closePane()) e.preventDefault();
  });
  gl.init();

  let statsTid = 0;
  // The status bar shows the size of both.
  const wantStack = () => !!(D.prf.sistack() || D.prf.sbar());
  const wantThreads = () => !!(D.prf.threads() || D.prf.sbar());
  const wantStatus = () => D.prf.sbar() || /\{TID\}/i.test(D.prf.title());
  const requestStats = () => {
    wantStack() && D.send('GetSIStack', {});
    wantThreads() && D.send('GetThreads', {});
  };
  // The interpreter reports its status after a line has run, not when Ride subscribes. One that
  // was idle when Ride connected gets an empty line to run.
  const askStatus = () => {
    if (ide.statusKnown || !ide.hasSubscribe || !wantStatus()) return;
    if (!ide.connected || !ide.promptReceived || ide.promptType !== 1) return;
    if (!silex.run || !D.silexCore.supports(D.remoteIdentification)) return;
    ide.statusKnown = true; // one line at most
    silex.run('', { raw: true, background: true }).catch(() => {});
  };
  ide.getStats = $.debounce(100, () => {
    if (ide.floating) ide.ipc.emit('getStats');
    else if (statsTid) requestStats();
    else askStatus();
  });
  // Asks even an interpreter that reports status changes itself: it reports
  // none when a function is quit from the tracer, for example.
  ide.refreshStats = $.debounce(100, () => {
    if (!ide.floating) requestStats();
  });
  const toggleStats = () => {
    if (ide.floating) return;
    const statusFields = wantStatus();
    if (!statusFields) ide.statusKnown = false; // it will be out of date when it is wanted again
    if ((!statusFields || !ide.hasSubscribe) && ide.threadId !== undefined) {
      ide.threadId = undefined;
      ide.updTitle();
    }
    // (un)subscribe to status here
    if (ide.hasSubscribe) {
      // New code for interpreters that support the Subscribe message
      const sbarFields = [
        // The pane for the token pool needs the number of threads.
        ...(statusFields || D.prf.tokens() ? ['statusfields'] : []),
        ...(D.prf.sistack() ? ['stack'] : []),
        ...(D.prf.threads() ? ['threads'] : []),
      ];
      const sbarReq = { status: sbarFields }; // Heartbeat not currently used.
      D.send('Subscribe', sbarReq);
      ide.getStats();
    } else if (wantStack() || wantThreads()) { // Fallback code
      statsTid = statsTid || setInterval(ide.getStats, 5000);
      ide.getStats();
    } else if (statsTid) {
      clearInterval(statsTid); statsTid = 0;
    }
  };
  if (!ide.floating) D.prf.title(() => { toggleStats(); ide.updTitle(); });
  toggleStats();
  // The least height of the panes: two lines of the Session, which hold a result of one line and
  // the next input line. A floating window has an editor instead, with a toolbar, and with tabs if
  // there are several. A hidden element has no height.
  const leastHeight = () => {
    const lines = 2 * (D.zoom2fs[D.prf.zoom() + 10] + 2);
    if (!ide.floating) return lines;
    const height = (selector) => Math.max(
      0,
      ...[...ide.dom.querySelectorAll(selector)].map((e) => e.offsetHeight),
    );
    return height('.lm_header') + height('.toolbar') + lines;
  };
  const updTopBtm = $.debounce(100, () => {
    // The html menu (browser and Tauri builds, see menu.js) takes 23px. Tauri on macOS has the
    // native menu bar instead, and a floating window has no menu.
    const htmlMenu = !ide.floating && (!D.el || (window.__RIDE__ && !D.mac));
    const menuHeight = htmlMenu ? 23 : 0;
    ide.ribbon.limit(window.innerHeight - menuHeight - leastHeight() - I.sb.offsetHeight);
    ide.ribbon.fit();
    // a hidden bar has no height
    ide.dom.style.top = `${I.lb.offsetHeight + I.rbn.offsetHeight + menuHeight}px`;
    ide.dom.style.bottom = `${I.sb.offsetHeight}px`;
    notePanels();
    gl.updateSize(ide.dom.clientWidth, ide.dom.clientHeight);
    ide.fitPanels();
    ide.updPW();
  });
  // The preference lbar shows the bar in use, and ribbon chooses which one that is.
  const showBar = () => {
    I.lb.hidden = !D.prf.lbar() || !!D.prf.ribbon();
    I.rbn.hidden = !D.prf.lbar() || !D.prf.ribbon();
    ide.ribbon.fit();
  };
  showBar();
  I.sb.hidden = !D.prf.sbar();
  updTopBtm();
  $(window).resize(updTopBtm);
  // The toolbar and the tabs take room.
  ide.floating && ['componentCreated', 'itemDestroyed'].forEach((e) => { gl.on(e, updTopBtm); });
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
  // A tooltip of the bar that goes would cover the other one.
  const updBar = () => { closeTip(); showBar(); updTopBtm(); updMenu(); };
  D.prf.lbar(updBar);
  D.prf.ribbon(updBar);
  D.prf.ribbonItems(() => { ide.ribbon.build(); });
  D.prf.ribbonRows(() => { ide.ribbon.build(); });
  D.prf.sbar((x) => {
    toggleStats();
    I.sb.hidden = !x; updTopBtm();
    updMenu();
  });
  !ide.floating && D.prf.statusWindow(0);
  D.prf.statusWindow((x) => {
    // Only the main window owns the status window, and has the pane.
    const inPane = D.outputPanes.inPane('status');
    !ide.floating && D.ide === ide && ide.showOutputPane('status', !!x && inPane);
    if (x && !inPane && D.ensureHelper) {
      D.ensureHelper('status').then((helper) => {
        if (D.ide === ide && !ide.dead && D.prf.statusWindow()) helper.win.show();
      }).catch((error) => $.err(error.message, 'Status Output'));
    } else if (D.stw_bw) {
      x && !inPane ? D.stw_bw.win.show() : D.stw_bw.win.hide();
    }
    D.ide && D.ide.focusMRUWin();
    updMenu();
  });
  D.prf.menu(updMenu);
  D.prf.htmlOutput(updMenu);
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
  // The panels that open one above the other at the end of the row, from the top.
  const DEBUG = ['threads', 'sistack', 'tokens'];
  // The same for those that open one above the other before the end.
  const OUTPUT = ['log', 'status'];
  // Whether one of them ends the row p; other panes go before them.
  const endsInDebug = (p) => {
    const end = p.contentItems[p.contentItems.length - 1];
    return !!end && DEBUG.some((name) => end.getComponentsByName(name).length > 0);
  };
  // Puts a new one of those panels in a column with those that are open, if they stand alone in a
  // row, each in a stack of its own. The result is the name of one of the others.
  const joinPanels = (config, group) => {
    const names = (x) => x.getItemsByType('component').map((y) => y.componentName);
    let [item] = gl.root.getItemsByFilter((x) => x.parent && x.parent.type === 'row'
      && ['stack', 'column'].includes(x.type) && names(x).length > 0
      && names(x).every((y) => group.includes(y))
      && (x.type === 'stack' ? [x] : x.contentItems)
        .every((y) => y.type === 'stack' && y.contentItems.length === 1));
    if (!item) return null;
    const [mate] = names(item);
    if (item.type === 'stack') {
      const { parent: row } = item;
      const column = gl.createContentItem({ type: 'column', fixedSize: true }, row);
      row.replaceChild(item, column);
      column.addChild(item, 0, true);
      item.config.height = 100;
      item = column;
    }
    const place = group.indexOf(config.componentName);
    const above = names(item).filter((x) => group.indexOf(x) < place).length;
    const n = item.contentItems.length + 1;
    const heights = item.contentItems.map((x) => (x.config.height * (n - 1)) / n);
    item.addChild(config, above, true);
    heights.splice(above, 0, 100 / n);
    item.contentItems.forEach((x, i) => { x.config.height = heights[i]; });
    item.callDownwards('setSize');
    item.emitBubblingEvent('stateChanged');
    return mate;
  };
  const openPanel = (compName, compTitle, left, w) => {
    // A maximised stack covers the panel, and is out of the row that the panel goes into.
    gl._maximisedItem && ide.toggleMaximise(gl._maximisedItem);
    // The layout reports a width set with a splitter only later, and the new panel restores
    // the widths of the others.
    notePanels();
    const config = {
      type: 'component', componentName: compName, title: compTitle, fixedSize: true,
    };
    const group = [DEBUG, OUTPUT].find((x) => x.includes(compName));
    const mate = group && joinPanels(config, group);
    if (mate) {
      ide[`${compName}w`] = ide[`${mate}w`]; // they share a column
      ide.fitPanels();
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
    const beforeEnd = !DEBUG.includes(compName) && endsInDebug(p);
    p.addChild(config, left ? 0 : p.contentItems.length - beforeEnd);
    // // D.ide.wins[0].me.scrollTo(si.left,si.top)
    ide[`${compName}w`] = w;
    ide.fitPanels();
  };
  const togglePanel = (on, compName, ...panel) => {
    if (!on) {
      gl.root.getComponentsByName(compName).forEach((x) => {
        ide.restoreBeforeClose(x.container);
        x.container.close();
      });
      restoreMRUFocus();
      return;
    }
    openPanel(compName, ...panel);
    D.ide.focusMRUWin();
    restoreFocus(ide.getMRUWin());
  };
  const toggleWSE = (x) => {
    togglePanel(x, 'wse', 'Workspace Explorer', 1, 200);
    ide.wse.refresh();
    updMenu();
  };
  // An interpreter that already reports one of the two lists does not send the other one when that
  // is added to the subscription, only when it next changes. So a pane that opens asks for it.
  const toggleThreads = (x) => {
    toggleStats();
    togglePanel(x, 'threads', 'Threads', 0, 300);
    x && ide.refreshStats();
    updMenu();
  };
  const toggleSIStack = (x) => {
    toggleStats();
    togglePanel(x, 'sistack', 'SI Stack', 0, 300);
    x && ide.refreshStats();
    updMenu();
  };
  // The interpreter does not report changes of the token pool. The pane reads it at each ready
  // prompt, which also comes when a thread ends, and at intervals while other threads exist, as
  // only they can change it then. Each time adds a silent line to the interpreter's log.
  ide.refreshTokens = $.debounce(100, () => {
    if (ide.tokens && D.prf.tokens() && !document.hidden) ide.tokens.refresh();
  });
  let tokensTid = 0;
  const toggleTokens = (x) => {
    clearInterval(tokensTid);
    toggleStats();
    togglePanel(x, 'tokens', 'Token Pool', 0, 300);
    if (x) {
      ide.numThreads = undefined; // not known before the interpreter reports it
      tokensTid = setInterval(() => { ide.numThreads === 1 || ide.refreshTokens(); }, 5000);
      ide.refreshTokens();
    }
    updMenu();
  };
  // The preference says whether the pane opens at startup, not whether it is open.
  // The menu asks, and can be built before the page has loaded, when the layout has no root yet.
  ide.gettingStartedOpen = () => !!gl.root && gl.root.getComponentsByName('gst').length > 0;
  // The pane takes its width from the Session, which keeps at least half of what it has.
  const gettingStartedWidth = () => Math.min(360, Math.floor(ide.wins[0].container.width / 2));
  ide.showGettingStarted = () => {
    if (ide.gettingStartedOpen()) return;
    gl._maximisedItem && ide.toggleMaximise(gl._maximisedItem); // the width is the unmaximised one
    togglePanel(1, 'gst', 'Getting Started', 1, gettingStartedWidth());
    updMenu();
  };
  ide.hideGettingStarted = () => {
    togglePanel(0, 'gst');
    updMenu();
  };
  let htmlPage; // the page in the HTML pane
  ide.closeHtmlPane = () => {
    // WebKit does not give the keyboard back to this window when it removes the frame that has it.
    if (htmlPage && htmlPage.frame === document.activeElement) {
      htmlPage.frame.blur();
      window.focus();
    }
    togglePanel(0, 'htm');
    htmlPage && htmlPage.close();
    htmlPage = null;
  };
  const showHtmlPane = ({ html, title }) => {
    const se = ide.wins[0];
    const pane = () => gl.root.getComponentsByName('htm')[0];
    if (!pane()) {
      gl._maximisedItem && ide.toggleMaximise(gl._maximisedItem);
      togglePanel(1, 'htm', title, 0, se.dom.clientWidth / 2);
    }
    const { container, dom } = pane();
    container.setTitle(title);
    htmlPage && htmlPage.close();
    htmlPage = D.htmlPage(html, title, ['mousemove', 'mousedown', 'wheel']);
    htmlPage.onKey = (e) => { closes(e) && ide.closeHtmlPane(); };
    dom.append(htmlPage.dom);
  };
  // Preferences opens as wide as its pages need, but leaves half of the room that the other panels
  // do not take. If it is open, it comes to the front.
  const revealPreferences = () => {
    const [comp] = gl.root.getComponentsByName('prf');
    if (comp) {
      const stack = comp.container.parent.parent;
      gl._maximisedItem && gl._maximisedItem !== stack && ide.toggleMaximise(gl._maximisedItem);
      stack.setActiveContentItem(comp.container.parent);
      return;
    }
    // The widths are the unmaximised ones.
    gl._maximisedItem && ide.toggleMaximise(gl._maximisedItem);
    const slots = PANELS.map(panelSlot).filter((slot) => slot);
    const taken = new Map(slots.map((slot) => [slot.item, slotWidth(slot)]));
    const room = ide.dom.clientWidth - [...taken.values()].reduce((sum, w) => sum + w, 0);
    openPanel('prf', 'Preferences', 1, Math.min(765, Math.floor(room / 2)));
  };
  ide.showPreferences = () => {
    revealPreferences();
    // Preferences takes the focus next. Monaco has to see it go, or it still counts the editor as
    // focused and a later focus() does nothing.
    restoreFocus(ide.getMRUWin());
  };
  ide.hidePreferences = () => { togglePanel(0, 'prf'); };
  if (!ide.floating) {
    D.prf.wse(toggleWSE);
    D.prf.threads(toggleThreads);
    D.prf.sistack(toggleSIStack);
    D.prf.tokens(toggleTokens);
    document.addEventListener('visibilitychange', ide.refreshTokens);
    D.prf.wse() && setTimeout(() => toggleWSE(D.prf.wse()), 500);
    D.prf.threads() && setTimeout(() => toggleThreads(D.prf.threads()), 500);
    D.prf.sistack() && setTimeout(() => toggleSIStack(D.prf.sistack()), 500);
    D.prf.tokens() && setTimeout(() => toggleTokens(D.prf.tokens()), 500);
    // Its expressions need 270px to stay on one line each. Where there is less, the pane opens
    // only when it is asked for.
    D.prf.gettingStarted() && setTimeout(() => {
      gettingStartedWidth() >= 270 && ide.showGettingStarted();
    }, 500);
  }
  // Restore editor focus only while this native window is still active.
  D.mac && !ide.floating && setTimeout(async () => {
    if (D.wm) {
      try {
        if (!await D.wm.main().isFocused()) return;
      } catch { return; } // The window may have closed before the timer fires.
    } else if (!document.hasFocus()) return;
    // A dialog that was opened in the meantime keeps the keyboard.
    const active = document.activeElement;
    if (active && active !== document.body && !I.ide.contains(active)) return;
    // So does a box inside an editor, such as Find or the command palette.
    const hasBox = ({ me }) => me && me.hasWidgetFocus() && !me.hasTextFocus();
    if (Object.values(ide.wins).some(hasBox)) return;
    // A pane that was clicked in the meantime stays the one that Close window closes.
    if (usesPane()) return;
    const focused = ide.focusedWin;
    const w = focused && ide.wins[focused.id] === focused ? focused : ide.getMRUWin();
    w && w.focus();
  }, 500);
  const updLineNumbers = () => {
    eachWin((w) => w.setLN && w.setLN());
    updMenu();
  };
  D.prf.lineNums(updLineNumbers);
  D.prf.fnLineNums(updLineNumbers);
  const outputPaneOpen = (name) => !!gl.root && gl.root.getComponentsByName(name).length > 0;
  // The panes of the protocol log and of the status output share a column.
  ide.showOutputPane = (name, on) => {
    if (on === outputPaneOpen(name)) return;
    if (on) {
      // The width is the unmaximised one.
      gl._maximisedItem && ide.toggleMaximise(gl._maximisedItem);
      const w = ide.wins[0].dom.clientWidth / 2;
      togglePanel(1, name, D.outputPanes.title(name), 0, w);
    } else togglePanel(0, name);
  };
  ide.toggleLogPane = () => {
    const on = !outputPaneOpen('log');
    on ? D.outputPanes.startLog() : D.outputPanes.stopLog();
    ide.showOutputPane('log', on);
  };
  if (!ide.floating) {
    D.outputPanes.stopLog(); // a new session starts without the pane
    D.prf.protocolLogPane((x) => {
      if (!D.el || D.ide !== ide || !(x ? D.logw : outputPaneOpen('log'))) return;
      x ? D.closeLogWindow() : ide.toggleLogPane();
      D.commands.LOG();
    });
    D.prf.statusOutputPane(() => {
      if (!D.el || D.ide !== ide) return;
      ide.deliverStatus();
      const shown = D.prf.statusWindow();
      D.prf.statusWindow(0);
      D.prf.statusWindow(shown);
    });
  }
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
      ide.ribbon.build();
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
        // At a prompt only a quit moves the tracer. While code runs the next
        // prompt brings a status report.
        x.debugger && ide.promptType && ide.refreshStats();
        ide.refreshInlineInspectionState();
      }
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
        notePanels();
        // Blur while connected so Monaco clears focus before GoldenLayout removes its DOM.
        document.activeElement.blur();
        const model = w.me.getModel();
        w.me.dispose();
        model.dispose();
        ide.restoreBeforeClose(w.container);
        w.container && w.container.close();
      }
      delete ide.wins[x.win]; ide.focusMRUWin();
      ide.refreshInlineInspectionState();
      ide.fitPanels();
      w.tc && ide.refreshStats();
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
      if (ide.wins[0].errorPending) {
        delete ide.wins[0].errorPending;
        // gl mounted + SetHighlightLine + [ReplyFormatCode]
        ide.hadErr += 2 + (D.prf.ilf() && D.prf.indentOnOpen());
      }
      const w = ee.token;
      if (ee.debugger && ide.quitTracer) {
        ide.quitTracer = null;
        D.send('CloseWindow', { win: w }); // the reply waits until this window is ready
      }
      if (!ee.debugger && D.edType.looksNew(ee)) ide.checkNew(ee);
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
      ide.wins[0].willFocus(ed);
      // The queue is unblocked even if open fails, or one editor's error would
      // hold every later message, the Session's included.
      ed.me_ready.then(() => {
        try { ed.open(ee); } catch (e) {
          // eslint-disable-next-line no-console -- reported in the webview log
          console.error(e);
          toastr.error(e.message, `Opening ${ee.name}`);
        } finally {
          ide.unblock();
          ide.refreshInlineInspectionState();
        }
      });
      // add to golden layout:
      notePanels();
      const tc = !!ee.debugger;
      const bro = gl.root.getComponentsByName('win').filter((x) => x.id && tc === !!x.tc)[0]; // existing editor
      // A new editor is revealed, which restores a maximised stack other than its own (Ed.focus).
      // Restore it before the editor is added: GoldenLayout inserts a new item's element after
      // its preceding sibling's, and a maximised sibling's element is outside the row.
      const mx = gl._maximisedItem;
      !tc && mx && mx !== (bro && bro.container.parent.parent) && ide.toggleMaximise(mx);
      // The row that holds the session stack, which also holds the fixed-width panels.
      const se = gl.root.getComponentsByName('win').find((x) => !x.id);
      const seRow = se && se.container.parent.parent.parent;
      let p;
      if (bro) { // add next to existing editor
        p = bro.container.parent.parent;
      } else if (!tc && seRow && seRow.type === 'row') {
        // The first editor shares the session's row, so it takes its width from the space
        // beside the fixed panels. A row wrapped around a tracer's column would give that
        // column, with the panels and the session in it, only part of the window.
        p = seRow;
      } else { // add to the right
        [p] = gl.root.contentItems;
        const t0 = tc ? 'column' : 'row';
        if (p.type !== t0) {
          const q = gl.createContentItem({ type: t0 }, p);
          p.parent.replaceChild(p, q);
          q.addChild(p); q.callDownwards('setSize'); p = q;
        }
      }
      // The first editor goes before the debug panels when those end the row.
      const beforeEnd = !tc && !bro && endsInDebug(p);
      const ind = p.contentItems.length - beforeEnd;
      p.addChild({
        type: 'component',
        componentName: 'win',
        componentState: { id: w },
        title: ee.name,
      }, ind);
      ide.fitPanels();
      if (tc) {
        ide.getStats();
        ide.wins[0].scrollCursorIntoView();
      }
    },
    ShowHTML(x) {
      if (D.nb && D.nb.claimsHTML()) return;
      const place = D.htmlPlace();
      const title = x.title || '3500⌶';
      if (place === 'pane') { showHtmlPane({ html: x.html, title }); return; }
      if (place === 'session') { ide.wins[0].showHTML(x.html, title); return; }
      D.showHtmlWindow(x.html, x.title, place === 'windows');
    },
    TaskDialog(x) {
      D.util.taskDialog(x, (r) => {
        if (D.ide !== ide || !ide.connected || ide.dead) return;
        D.send('ReplyTaskDialog', { index: r, token: x.token });
      });
    },
    ReplyGetSIStack(x) {
      const l = x.stack.length;
      I.sb_sis.innerText = `⎕SI:${l}`;
      I.sb_sis.classList.toggle('active', l > 0);
      ide.sistack && ide.sistack.list.render(x.stack);
    },
    ReplyGetThreads(x) {
      const l = x.threads.length;
      I.sb_threads.innerText = `&:${l}`;
      I.sb_threads.classList.toggle('active', l > 1);
      ide.threads && ide.threads.list.render(x.threads);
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
    SetSessionLineGroup(x) {
      ide.wins[0].setLineGroup(x.line_offset, x.group);
    },
    ...D.ideCore.statusHandlers({
      ide, D, I, toggleStats, updMenu, toastr,
    }),
    ...D.ideCore.sessionHandlers({
      ide, D, eachWin, monaco, setTimeout, clearTimeout,
    }),
    ...D.ideCore.windowHandlers({ ide, $ }),
    ...D.ideCore.dialogHandlers({ ide, D }),
    ...D.ideCore.statusOutputHandlers({ ide, D, $ }),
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
  // The interpreter does not say whether the item of a new editor exists. Its editor takes it for
  // new if it looks so, until the answer comes. The name comes without its namespace, so the item
  // is taken for the one with this name in the current namespace if that is empty as well: a
  // variable with empty text, a function that is only a name, or a script without content.
  checkNew({ token, name }) {
    if (!D.silexCore.supports(D.remoteIdentification)) return;
    const isEmpty = "{⎕ML←1 ⋄ 0::0 ⋄ 2=⍺:(1≥×/⍴⍎⍵)∧''≡∊⍎⍵ ⋄ ⍺∊3 4:(,⊂,⍵)≡~∘' '¨⎕NR ⍵ ⋄ 9=⍺:2=≢⎕SRC⍎⍵ ⋄ 0}";
    const quoted = `'${name.replace(/'/g, "''")}'`;
    D.silex(`(⊃⎕NC${quoted})${isEmpty}${quoted}`, { background: true }).then((exists) => {
      const w = this.wins[token];
      if (exists && w) w.exists(name);
    }).catch(() => {});
  },
  // During a background query, the unhandled messages are its own, and the command is held until
  // it ends.
  canRunOutputCommand() {
    if (this.floating) return !!(this.connected && !this.dead && this.outputCommandAvailable);
    return !!(this.connected && !this.dead && this.promptReceived && this.promptType === 1
      && !this.inputOperation && !this.inlineInspection && !this.pending.length
      && (this.quiescent() || !!(this.silex && this.silex.holds()))
      && !(this.silex && this.silex.busy()));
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
  isBusy() {
    return !!(this.connected && !this.dead && this.promptReceived
      && (this.promptType === 0 || (this.silex && this.silex.busy())));
  },
  updateInputState() {
    const ide = this;
    I.sb_busy.hidden = !!ide.floating;
    if (ide.floating) return;
    let [text, icon] = ['Interpreter unavailable', 'circle-exclamation'];
    if (ide.dead) [text, icon] = ['Disconnected', 'circle-xmark'];
    else if (ide.connected && ide.promptReceived) {
      [text, icon] = [
        ['Busy', 'clock'],
        ['Ready', 'circle-check'],
        ['Enter expression', 'circle-quad'],
        ['Multiline input', 'circle-ellipsis-vertical'],
        ['Enter text', 'circle-quote-quad'],
        ['Awaiting input', 'circle-question'],
      ][ide.isBusy() ? 0 : ide.promptType] || ['Input status unknown', 'circle'];
    }
    I.sb_input_state.textContent = text;
    I.sb_busy.classList.toggle('busy', ide.isBusy());
    I.sb_busy.title = ide.isBusy()
      ? `${text} (click for a weak interrupt, double-click for a strong one)` : text;
    [...I.sb_busy_icon.children].forEach((e) => { e.hidden = e.dataset.name !== icon; });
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
  // The position shown is that of the pane that last got the focus in this window. The cursor also
  // moves in others, as when the Session shows output.
  showPosition(w, focused) {
    if (focused) this.positionWin = w;
    const last = this.positionWin;
    if (last && last !== w && this.wins[last.id] === last) return;
    this.setCursorPosition(w.me.getPosition(), w.me.getModel().getLineCount());
  },
  // The field has room for as many digits as the longest text so far has needed for its line
  // numbers, so that the fields beside it keep their places.
  setCursorPosition(p, lc) {
    this.posDigits = Math.max(this.posDigits || 3, `${lc}`.length);
    I.sb_cp.style.setProperty('--digits', this.posDigits);
    I.sb_cp.innerText = `Pos:${p.lineNumber - 1}/${lc},${p.column - 1}`;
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
    ide.reformat && ide.reformat.cancel();
    D.util && D.util.cancelDialogs && D.util.cancelDialogs(ide);
    ide.connected = 0;
    D.nb && D.nb.disconnected();
    ide.threadId = undefined;
    if (!ide.floating) ide.updTitle();
    ide.updateInputState();
    ide.clearingStops = false;
    ide.unsavedMarks = null;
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
      delete this.wins[0].opening;
      D.ipcShown ? D.ipcShown.then(focus, focus) : focus();
      delete this.wins[0].errorPending;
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
    D.outputPanes.change(() => {
      b.className = `zoom${z} ${b.className.split(/\s+/).filter((s) => !/^zoom-?\d+$/.test(s)).join(' ')}`;
    });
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
  RBN: D.prf.ribbon.toggle,
  TTB: D.prf.showEditorToolbar.toggle,
  SBR: D.prf.sbar.toggle,
  SSW: D.prf.statusWindow.toggle,
  FLT: D.prf.floating.toggle,
  WRP: D.prf.wrap.toggle,
  TVB: D.prf.breakPts.toggle,
  LN: D.prf.lineNums.toggle,
  TVF: D.prf.fnLineNums.toggle,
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
        if (ed.tc || ed.isSaved()) {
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
