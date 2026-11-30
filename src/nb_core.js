// Notebook pane (#173): the part that needs neither the DOM nor Tauri, so
// `npm run test:unit` can drive it. It loads as a plain script in the webview
// (D.nbCore) and as a module in node.
(function nbCoreModule(root) {
  const bad = (why) => new Error(`not a notebook: ${why}`);
  // nbformat stores text as a string or as an array of lines that join with ''.
  const join = (s) => (Array.isArray(s) ? s.join('') : String(s == null ? '' : s));

  const mapOutput = (o) => {
    switch (o.output_type) {
      case 'stream':
        return { kind: o.name === 'stderr' ? 'error' : 'text', value: join(o.text) };
      case 'error':
        return { kind: 'error', value: Array.isArray(o.traceback) ? o.traceback.join('\n') : join(o.traceback) };
      case 'execute_result':
      case 'display_data': {
        const d = o.data || {};
        if ('text/html' in d) return { kind: 'html', value: join(d['text/html']) };
        if ('image/png' in d) return { kind: 'png', value: join(d['image/png']).replace(/\s+/g, '') };
        if ('text/plain' in d) return { kind: 'text', value: join(d['text/plain']) };
        return null;
      }
      default:
        return null;
    }
  };

  const mapCell = (c) => ({
    type: c.cell_type === 'markdown' || c.cell_type === 'code' ? c.cell_type : 'raw',
    source: join(c.source),
    outputs: Array.isArray(c.outputs) ? c.outputs.map(mapOutput).filter(Boolean) : [],
  });

  // A notebook runs in the session when its kernel is Dyalog's.
  const parseNotebook = (text) => {
    let j;
    try { j = JSON.parse(text); } catch (e) { throw bad(e.message); }
    if (!j || typeof j !== 'object') throw bad('not an object');
    if (!(j.nbformat >= 4)) throw bad('nbformat < 4');
    if (!Array.isArray(j.cells)) throw bad('no cells');
    const meta = j.metadata || {};
    const kernel = (meta.kernelspec && meta.kernelspec.name) || '';
    const lang = String((meta.language_info && meta.language_info.name) || '').toLowerCase();
    return {
      runnable: /dyalog/i.test(kernel) || lang === 'apl',
      kernel,
      cells: j.cells.map(mapCell),
    };
  };

  const api = { parseNotebook };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.nbCore = api;
    if (root.D) root.D.nbCore = api;
  }
}(typeof window !== 'undefined' ? window : {}));
