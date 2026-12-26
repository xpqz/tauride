// Preferences > Ribbon
{
  let ta; // the textarea
  let rows; // the field for the number of rows
  D.prf_tabs.pribbon = {
    name: 'Ribbon',
    init() {
      ta = I.pribbon_ta;
      rows = I.pribbon_rows;
      I.pribbon_rst.onclick = () => {
        ta.value = D.prf.ribbonItems.getDefault();
        rows.value = D.prf.ribbonRows.getDefault();
      };
    },
    load() { ta.value = D.prf.ribbonItems(); rows.value = D.prf.ribbonRows(); },
    activate() { ta.scrollTop = 0; ta.selectionStart = 0; ta.selectionEnd = 0; ta.focus(); },
    save() { D.prf.ribbonItems(ta.value); D.prf.ribbonRows(rows.value); },
    validate() {
      if (!rows.value || !D.ribbonCore.isRows(+rows.value)) {
        return { msg: 'The maximum number of rows must be a whole number from 0 to 9.', el: rows };
      }
      const r = D.ribbonCore.validate(ta.value);
      if (!r) return null;
      if (r.to) {
        ta.setSelectionRange(r.from, r.to);
        // The browser does not scroll to a selection. All lines have the same height.
        const line = ta.value.slice(0, r.from).split('\n').length - 0.5;
        const height = ta.scrollHeight / ta.value.split('\n').length;
        ta.scrollTop = line * height - ta.clientHeight / 2;
      }
      return { msg: r.msg, el: ta };
    },
  };
}
