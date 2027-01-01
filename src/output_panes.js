// The protocol log and the status output as panes of the main window. src/ide.js puts them in the
// layout. A pane that is closed keeps its content for when it is opened again.
{
  const panes = {
    log: {
      title: 'Protocol Log',
      inPane: () => D.prf.protocolLogPane(),
      create: (dom) => window.createProtocolLog(dom, {
        inPane: true,
        remember: (name, value) => D.prf[name](value),
        clear: D.messageLog.clear,
      }),
    },
    status: {
      title: 'Status Output',
      inPane: () => D.prf.statusOutputPane(),
      create: (dom) => window.createStatusOutput(dom, {
        inPane: true,
        clear: () => D.ide.clearStatus(),
      }),
    },
  };

  // The element of a pane, and what src/log_view.js or src/status_view.js makes of it.
  const view = (name) => {
    const pane = panes[name];
    if (!pane.dom) {
      const dom = document.createElement('div');
      dom.className = 'output_pane';
      // Outside editors nothing else handles the shortcuts.
      dom.addEventListener('keydown', (event) => {
        const command = window.fontSize.commandOf(event, D.effectiveKeys());
        if (!command) return;
        event.preventDefault();
        event.stopPropagation();
        D.commands[command]();
      }, true);
      Object.assign(pane, { dom }, pane.create(dom));
    }
    return pane;
  };
  const existing = () => Object.values(panes).filter((x) => x.dom);
  const addToLog = (x) => { panes.log.add([x]); };

  D.outputPanes = {
    title: (name) => panes[name].title,
    view,
    // A page in a browser has no other windows to show the two in.
    inPane: (name) => !D.el || !!panes[name].inPane(),
    // Shows the messages that the log keeps, and follows those to come until it is stopped.
    startLog() {
      D.messageLog.unlisten(addToLog);
      view('log').start({
        entries: D.messageLog.get(),
        filter: D.prf.logFilter(),
        autoScroll: D.prf.logAutoScroll(),
        wrap: D.prf.logWrap(),
      });
      D.messageLog.listen(addToLog);
    },
    stopLog() { D.messageLog.unlisten(addToLog); },
    clearStatus() { if (panes.status.dom) panes.status.clear(); },
    // Changes the layout of the page, and stays at the same places in the panes.
    change(f) { existing().reduce((g, pane) => () => pane.change(g), f)(); },
    // Puts the panes back at their places after they were moved in the document.
    restore() { existing().forEach((pane) => pane.restore()); },
    // What Find and Select All act on if a pane has the focus.
    focusedText() {
      const pane = existing().find(({ dom }) => dom.contains(document.activeElement));
      return pane && pane.text;
    },
  };
}
