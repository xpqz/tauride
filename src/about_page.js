// about.html
if (typeof require !== 'undefined') {
  document.getElementById('abt_contact').onclick = (x) => {
    if (x.target.nodeName === 'A' && /^http/.test(x.target.href)) {
      // eslint-disable-next-line global-require, import/no-unresolved
      require('electron').shell.openExternal(x.target.href);
      return !1;
    }
    return !0;
  };
}
document.getElementById('abt_close').onclick = () => { window.close(); };
window.diagnosticText = window.createDiagnosticText(document.getElementById('abt'), () => window.close());
document.getElementById('abt_copy').focus();
