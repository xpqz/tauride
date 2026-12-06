// Handlers of Ride protocol messages that need no more than the IDE's own
// state, kept apart from the IDE constructor so they can be loaded and tested
// without it. Each factory takes what its handlers use. Loads as a plain script
// (D.ideCore) and as a node module; src/ide.js spreads the results into its
// handler table.
(function ideCoreModule(root) {
  // InterpreterStatus (the status bar and the caption's thread) and the
  // fallbacks for commands an older interpreter does not know.
  const statusHandlers = ({
    ide, D, I, toggleStats, updMenu, toastr,
  }) => ({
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
  });

  // Identification, prompts, errors and the session log: the handlers that
  // drive the session's input state.
  const sessionHandlers = ({
    ide, D, eachWin, monaco, setTimeout, clearTimeout,
  }) => ({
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
    SetPromptType(x) {
      const t = x.type;
      if (t) ide.inputOperation = null;
      ide.promptType = t;
      ide.promptReceived = true;
      if (t && ide.wins[0].errorPending) {
        // The error opened no window.
        delete ide.wins[0].errorPending;
        ide.hadErr = -1;
      }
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
        // eslint-disable-next-line no-plusplus -- the banner search walks back from the last line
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
      // A window the error opens arrives before the next prompt; the prompt ends the wait.
      se.errorPending = true;
      ide.hadErr = 0; // initialise counter to delay setting focus on session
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
  });

  // Replies about edit windows: a save's result and Clear all trace/stop/monitor.
  const windowHandlers = ({ ide, $ }) => ({
    ReplySaveChanges(x) {
      const request = ide.saveRequests.get(x.win);
      ide.saveRequests.delete(x.win);
      const w = ide.wins[x.win];
      w && w.saved(x.err, !!(request && request.explained));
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
  });

  // Dialogs the interpreter asks Ride to show. A reply is sent only while the
  // interpreter that asked is still the connected one.
  const dialogHandlers = ({ ide, D }) => ({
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
  });

  // Status output, shown in the status helper window.
  const statusOutputHandlers = ({ ide, D, $ }) => ({
    StatusOutput(x) {
      if (!D.el) return;
      const ready = D.ensureHelper ? D.ensureHelper('status') : Promise.resolve(D.stw_bw);
      ready.then((helper) => {
        if (D.ide === ide && !ide.dead) D.ipc.server.emit(helper.socket, 'add', x);
      }).catch((error) => $.err(error.message, 'Status Output'));
      !D.prf.statusWindow() && D.prf.autoStatus() && D.prf.statusWindow(1);
    },
  });

  const api = {
    statusHandlers, sessionHandlers, windowHandlers, dialogHandlers, statusOutputHandlers,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.ideCore = api;
    if (root.D) root.D.ideCore = api;
  }
}(typeof window !== 'undefined' ? window : {}));
