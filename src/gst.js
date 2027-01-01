// Getting Started pane. Its text is the #gst element of index.html; a button there
// holds an expression to try.
D.GST = function GST() {
  const gst = this;
  const title = 'Getting Started';
  // On Windows, the last item of 4070⌶ is Dyalog's own folder in the user's Documents.
  // HOME, which some tools set there too, can be anywhere. The result of ⎕NQ is shy, which
  // silent execute takes for no result; that of ⊢ is not.
  const parentFolder = "{'Win'≡3↑⊃'.'⎕WG'APLVersion':⊃⌽4070⌶⍬ ⋄ ⊢2 ⎕NQ'.' 'GetEnvironment' 'HOME'}⍬";

  gst.dom = I.gst;
  gst.dom.hidden = 0;

  const atPrompt = () => {
    if (D.ide.canRunOutputCommand()) return true;
    toastr.warning('The Session is not at its prompt; try again when it is.', title);
    return false;
  };
  const insert = (expr) => { D.ide.putInput([expr], title); };

  // The interpreter is asked because it can be on another machine; '' if it cannot be asked.
  const askParentFolder = () => (D.silex ? D.silex(parentFolder) : Promise.resolve(''))
    .then((x) => (typeof x === 'string' ? x : ''), () => '');
  const projectFolder = (parent) => {
    if (!parent) return '/path/to/folder';
    const separator = /^[^/]*\\/.test(parent) ? '\\' : '/';
    const path = `${parent.replace(/[\\/]+$/, '')}${separator}firstDyalogProj`;
    return /\s/.test(path) ? `"${path}"` : path;
  };
  const link = () => {
    if (!atPrompt()) return;
    askParentFolder().then((x) => insert(`]LINK.Create # ${projectFolder(x)}`));
  };

  // GoldenLayout removes a closed pane with jQuery, which also drops the handlers
  // jQuery bound inside it, so these are the elements' own.
  gst.dom.onclick = (e) => {
    const a = e.target.closest('a');
    if (a) { D.openExternal(a.href); return false; }
    const b = e.target.closest('button');
    if (b === I.gst_link) link();
    else if (b) insert(b.textContent);
    return true;
  };

  const showPreference = (x) => { I.gst_hide.checked = !x; };
  showPreference(D.prf.gettingStarted());
  D.prf.gettingStarted(showPreference);
  I.gst_hide.onchange = () => { D.prf.gettingStarted(I.gst_hide.checked ? 0 : 1); };

  gst.identify();
};
D.GST.prototype = {
  // Array notation needs version 20. The interpreter can be identified before or
  // after the pane opens.
  identify() {
    const { version = '' } = D.remoteIdentification || {};
    I.gst_matrix.textContent = parseInt(version, 10) >= 20
      ? 'matrix←[1 2 3 ⋄ 4 5 6]' : 'matrix←2 3⍴⍳6';
  },
  // Says where the Session is, seen from the pane, which can be docked anywhere. There is no
  // direction while one of them hides the other: a hidden element has no size.
  locate() {
    const p = this.dom.getBoundingClientRect();
    const s = D.ide.wins[0].dom.getBoundingClientRect();
    let where = 'the big blank text area';
    if (p.width && s.width) {
      if (s.left >= p.right) where = 'to the right';
      else if (s.right <= p.left) where = 'to the left';
      else if (s.top >= p.bottom) where = 'below';
      else if (s.bottom <= p.top) where = 'above';
    }
    I.gst_where.textContent = where;
  },
};
