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
      ide.statusKnown = true;
      if (ide.hasSubscribe && (D.prf.sbar() || /\{TID\}/i.test(D.prf.title()))
        && Object.prototype.hasOwnProperty.call(x, 'TID')) {
        const threadId = Number.isInteger(x.TID) && x.TID >= 0 ? x.TID : undefined;
        if (threadId !== ide.threadId) {
          ide.threadId = threadId;
          ide.updTitle();
        }
      }
      // update status bar fields here
      I.sb_ml.innerText = `⎕ML:${x.ML}`;
      I.sb_io.innerText = `⎕IO:${x.IO}`;
      I.sb_sis.innerText = `⎕SI:${x.SI}`;
      // I.sb_trap.innerText = `⎕TRAP:${x.TRAP}`; // TRAP doesn't display a value
      I.sb_dq.innerText = `⎕DQ:${x.DQ}`;
      I.sb_threads.innerText = `&:${x.NumThreads}`;
      I.sb_cc.innerText = `CC:${x.CompactCount}`;
      I.sb_gc.innerText = `GC:${x.GarbageCount}`;
      // Eventually we would like to read the default values from the interpreter.
      I.sb_ml.classList.toggle('active', x.ML !== 1);
      I.sb_io.classList.toggle('active', x.IO !== 1);
      I.sb_sis.classList.toggle('active', x.SI > 0);
      I.sb_trap.classList.toggle('active', x.TRAP !== 0);
      I.sb_dq.classList.toggle('active', x.DQ !== 0);
      I.sb_threads.classList.toggle('active', x.NumThreads > 1);
    },
    // rc is the thread now current, or -1 with a message (docs/protocol.md).
    ReplySetThread(x) {
      if (x.rc === x.tid) return;
      const why = x.rc >= 0 ? `Thread ${x.tid} could not be made current; thread ${x.rc} is.`
        : `Thread ${x.tid} could not be made current.`;
      toastr.warning(x.message || why, 'Switch thread');
    },
    UnknownCommand(x) {
      if (x.name === 'ClearTraceStopMonitor') {
        ide.clearingStops = false;
        ide.unsavedMarks = null;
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

  // Takes the lines that have not been run out of the queue. If they are to be kept, the Session
  // shows them at the next prompt.
  const stopLines = (ide, D) => {
    ide.interrupted = false;
    if (['keep', 'run'].includes(D.prf.afterError())) ide.wins[0].kept = ide.linesToRun();
    ide.typed = null;
    ide.pending.splice(0, ide.pending.length);
    if (ide.pasteSources.size) {
      const names = [...ide.pasteSources].map((name) => `'${name}'`).join(' ');
      const cleanup = `⍬⊣⎕SE.⎕EX ${names}`;
      ide.pending.push(cleanup);
      ide.pasteCleanup = `${cleanup}\n`;
    }
    ide.pasteFinishes.clear();
    ide.pasteStarts.clear();
  };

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
      ide.gst && ide.gst.identify();
      ide.setVersion(x.version);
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
      ide.quitTracer = null; // the next tracer belongs to something else
      if (t) ide.inputOperation = null;
      ide.promptType = t;
      ide.promptReceived = true;
      // A weak interrupt ends ⎕DL without an error.
      if (t && ide.interrupted) stopLines(ide, D);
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
    HadError(x) {
      ide.quitTracer = null;
      // On error interpreter may open a new tracer window within a goldenlayout container
      // and if configured, code formatted by interpretter.
      // Each of these will set the focus on the new window,
      // but on error we want focus on SE.
      const se = ide.wins['0'];
      // A stop (1001) and an interrupt (1002, 1003) are not errors: the user wants to look first.
      const isError = x && x.error > 0 && ![1001, 1002, 1003].includes(x.error);
      if (D.prf.afterError() !== 'run' || !isError || ide.linesToRun().inPart) {
        stopLines(ide, D);
      }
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
        // Without the empty input lines (type 14), as Ride runs one itself to get the status. Those
        // that are part of a multi-line input belong to a group.
        lines = x.result.filter((l) => l.type !== 14 || l.group || l.text.trim())
          .map((l) => ({ text: `${l.text}\n`, group: l.group, type: l.type }));
      }
      ide.wins[0].add(D.silexCore.withoutSilent(lines), 2);
      // A line run before the log arrived has set it (see exec in src/ide.js).
      if (ide.bannerDone === undefined) ide.bannerDone = 0;
    },
  });

  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const clearedMarks = ({ traces, stops, monitors }) => `The following items were cleared:
      ${count(traces, 'trace')}
      ${count(stops, 'stop')}
      ${count(monitors, 'monitor')}`;

  // Expressions about the marks of the object with a given text in the workspace. The interpreter
  // gives only the last part of the object's name, so they look in all namespaces for a checksum
  // of the text: how many characters are not blank, and the sum of their running sums. ⎕NR and the
  // editor can differ in blanks. They fail if there is no such object.
  // The interpreter needs up to 1 ms per character to read a line, and refuses one of more than
  // about 600, so they are short. Their names hide those of the workspace, hence the rare letters.
  // ßⓌ appends to ßⒻ each namespace for which ßⓉ gives 1, from ⍵ inwards. Its test of the parent
  // excludes references to namespaces elsewhere, which can form a circle. The time it takes is
  // proportional to the number of namespaces, which it would not be with ∪ or ,/ on them all.
  const aboutMarks = ({ name, text, isScript }, steps) => {
    let sum = 0; let total = 0;
    const chars = [...text.replace(/[\t\n\r ]/g, '')];
    chars.forEach((c) => { sum += c.codePointAt(0); total += sum; });
    const same = `${chars.length} ${total}≡(≢,1⊥+\\)9 32~⍨⎕UCS∊`;
    return `{${[
      '⎕IO⎕ML←0 1',
      ...(isScript ? [`ßⓉ←{0::0⋄${same}⎕SRC⍵}`] : [`ßⓃ←'${name}'`, `ßⓉ←{${same}⍵.⎕NR ßⓃ}`]),
      'ßⓌ←{ßⒻ,←⍵/⍨ßⓉ⍵⋄⍵∇{0::0⋄>/⍺=ßⒸ.##,ßⒸ←⍺⍎⍵:⍺⍺ßⒸ⋄0}¨⍵.⎕NL¯9.1}',
      'ßⒻ←⍬',
      'ßⓏ←ßⓌ¨#⎕SE',
      ...steps,
    ].join('⋄')}}⍬`;
  };
  // The first column of ⎕MONITOR has the lines.
  const MARKS = '(⎕STOP,⍥⊆⎕TRACE,⍥⊂⊣/⍤⎕MONITOR)';
  const NO_MARKS = '(⎕STOP⊣⎕TRACE⊣⎕MONITOR)';
  const FUNCTIONS = '⎕NL¯3.1 ¯3.2 ¯4.1 ¯4.2';
  // The script and all namespaces within it, if there is only one such script.
  const WITHIN = ['1≠≢ßⒻ←∪ßⒻ:0', 'ßⓍ←⎕SRC ßⓈ←⊃ßⒻ', 'ßⓉ←{1}', 'ßⒻ←⍬', 'ßⓏ←ßⓌ ßⓈ'];

  // Clears the marks. The result is 1, or 0 if several functions with this text have marks.
  const clearMarks = (object) => aboutMarks(object, object.isScript ? [
    ...WITHIN,
    `1⊣{⍵{0::0⋄0⊣⍬⍵.${NO_MARKS}⍺}⍨¨⍵.${FUNCTIONS}}¨ßⒻ`,
  ] : [
    `1<+/×≢∘∊¨(∪ßⒻ).${MARKS}⊂ßⓃ:0`,
    `1⊣(⊂⍬)ßⒻ.${NO_MARKS}⊂ßⓃ`,
  ]);

  // For a function, the different sets of marks that functions with this text have. For a script,
  // the marks of each of its functions that has any, and the lines where the text of the function
  // starts.
  const getMarks = (object) => aboutMarks(object, object.isScript ? [
    ...WITHIN,
    'ßⓋ←~∘(⎕UCS 9 32 8711)¨',
    `ßⒼ←{0::⍬⋄0=≢∊ßⓂ←⍵.${MARKS}⍺:⍬⋄,⊂ßⓂ,⊂⍸(ßⓋ⍵.⎕NR⍺)⍷ßⓋ ßⓍ}`,
    `⊃,/⊃,/{⍵ßⒼ⍨¨⍵.${FUNCTIONS}}¨ßⒻ`,
  ] : [`∪ßⒻ.${MARKS}⊂ßⓃ`]);

  // The lines of the text with stops, traces and monitors, from the result of getMarks. It is null
  // if functions with this text differ in their marks, or if a script has a function's text twice.
  const marksFrom = (reply, isScript) => {
    if (!reply) return null;
    const ascending = (lines) => [...lines].sort((x, y) => x - y);
    if (!isScript) return reply.length === 1 ? reply[0].map(ascending) : null;
    if (reply.some(([, , , starts]) => starts.length > 1)) return null;
    return [0, 1, 2].map((kind) => ascending(reply.flatMap((marks) => (
      marks[3].flatMap((start) => marks[kind].map((l) => start + l))))));
  };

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
        .forEach((id) => ide.wins[id].clearAllMarks());
      ide.clearingStops = false;
      const unsaved = ide.unsavedMarks || {};
      const cleared = (kind) => x[kind] + (unsaved[kind] || 0);
      ide.unsavedMarks = null;
      $.alert(clearedMarks({
        traces: cleared('traces'), stops: cleared('stops'), monitors: cleared('monitors'),
      }), 'Clear all trace/stop/monitor');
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

  // Status output, shown in the status helper window or in a pane.
  const statusOutputHandlers = ({ ide, D, $ }) => {
    const messages = [];
    const given = { pane: 0, window: 0 }; // how many of the messages each place has
    const toPane = (x) => D.outputPanes.view('status').add(x);
    const toWindow = (event, x) => {
      const ready = D.ensureHelper ? D.ensureHelper('status') : Promise.resolve(D.stw_bw);
      ready.then((helper) => {
        if (D.ide === ide && !ide.dead) D.ipc.server.emit(helper.socket, event, x);
      }).catch((error) => $.err(error.message, 'Status Output'));
    };
    // Gives the place in use the messages that it does not have.
    ide.deliverStatus = () => {
      const place = D.outputPanes.inPane('status') ? 'pane' : 'window';
      const missing = messages.slice(given[place]);
      given[place] = messages.length;
      missing.forEach((x) => (place === 'pane' ? toPane(x) : toWindow('add', x)));
    };
    // Empties the pane and the window, which can also have messages of an earlier session.
    ide.clearStatus = () => {
      messages.length = 0;
      given.pane = 0;
      given.window = 0;
      D.outputPanes.clearStatus();
      if (D.stw_bw) toWindow('clear');
    };
    return {
      StatusOutput(x) {
        messages.push(x);
        ide.deliverStatus();
        !D.prf.statusWindow() && D.prf.autoStatus() && D.prf.statusWindow(1);
      },
    };
  };

  const api = {
    statusHandlers,
    sessionHandlers,
    windowHandlers,
    dialogHandlers,
    statusOutputHandlers,
    clearedMarks,
    clearMarks,
    getMarks,
    marksFrom,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.ideCore = api;
    if (root.D) root.D.ideCore = api;
  }
}(typeof window !== 'undefined' ? window : {}));
