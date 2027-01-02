// What is typed in a search or replace field has the APL font (#469).
const test = require('ava');
const { tfw, openPreferences } = require('./_utils');

tfw.init({ src: 'se', interpreter: true });

const shows = async (c, selector) => (await c.$(selector)).waitForDisplayed();
const font = (c, selector, pseudo) => c.execute(
  (x, p) => getComputedStyle(document.querySelector(x), p || undefined).fontFamily,
  selector,
  pseudo,
);
// Some versions of WebKit give the style of the field for its placeholder.
const reportsPlaceholder = (c) => c.execute(() => {
  const style = document.createElement('style');
  style.textContent = '#zz_placeholder::placeholder { font-family: cursive; }';
  const field = document.createElement('input');
  field.id = 'zz_placeholder';
  field.placeholder = 'x';
  document.body.append(style, field);
  const given = getComputedStyle(field, '::placeholder').fontFamily;
  style.remove();
  field.remove();
  return given === 'cursive';
});
const isApl = async (t, c, selector) => {
  t.regex(await font(c, selector), /^"?apl"?,/, selector);
};
const isNotApl = async (t, c, selector, pseudo) => {
  if (pseudo && !await reportsPlaceholder(c)) {
    t.log('This browser does not report the font of a placeholder');
    return;
  }
  t.notRegex(await font(c, selector, pseudo), /^"?apl"?,/, `${selector} ${pseudo || ''}`);
};

test('Find and Replace have the APL font in their fields only', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => D.commands.RP(D.ide.wins[0].me));
  const fields = ['Find', 'Replace'].map((x) => `.find-widget textarea[aria-label="${x}"]`);
  await shows(c, fields[1]);
  for (const field of fields) {
    await isApl(t, c, field);
    await isNotApl(t, c, field, '::placeholder');
    // The field is as high as its copy of the text, so that has the same font.
    t.is(await c.execute((x) => getComputedStyle(document.querySelector(x).parentElement.querySelector('.mirror')).fontFamily, field), await font(c, field));
  }
  await isNotApl(t, c, '.find-widget .matchesCount');
});

test('Find in the Protocol Log has the APL font in its field only', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => { D.prf.protocolLogPane(1); D.commands.LOG(); });
  await shows(c, '.diagnostic_view [data-diagnostic=find]');
  await (await c.$('.diagnostic_view [data-diagnostic=find]')).click();
  await shows(c, '.diagnostic_find input');
  await isApl(t, c, '.diagnostic_find input');
  for (const other of ['label', 'button', '[data-diagnostic=count]']) await isNotApl(t, c, `.diagnostic_find ${other}`);
});

test('the search for shortcuts has the APL font in its field only', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'shc');
  await isApl(t, c, '#shc_sc');
  await isNotApl(t, c, '#shc_sc', '::placeholder');
  await isNotApl(t, c, '#shc_defined_lb');
});
