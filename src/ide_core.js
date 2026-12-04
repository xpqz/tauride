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

  const api = { statusHandlers };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.ideCore = api;
    if (root.D) root.D.ideCore = api;
  }
}(typeof window !== 'undefined' ? window : {}));
