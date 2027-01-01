const test = require('ava');
const { tfw } = require('./_utils');
const { target } = require('./_target');

// The desktop app shows this dialog in a window of its own.
const zfTest = target === 'zf' ? test : test.skip;

tfw.init({ src: 'se', interpreter: true });

const contrast = (a, b) => {
  const luminance = (colour) => {
    const [r, g, u] = colour.match(/[\d.]+/g).slice(0, 3).map((x) => x / 255)
      .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * u;
  };
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

for (const scheme of ['Dyalog Light', 'Dyalog Dark']) {
  zfTest(`About has an outline that stands out in ${scheme}`, async (t) => {
    const c = t.context.app.client;
    await c.execute((name) => {
      D.prf.colourSchemeFollowSystem(0);
      D.prf.colourScheme(name);
      D.commands.ABT();
    }, scheme);
    await c.waitUntil(
      () => c.execute(() => !I.abt.hidden),
      { timeout: 10000, timeoutMsg: 'About did not open' },
    );
    const seen = await c.execute(() => ({
      session: getComputedStyle(document.querySelector('.ride_win .monaco-editor-background')).backgroundColor,
      dialogs: [I.abt].map((d) => {
        const s = getComputedStyle(d);
        // The outline is the ring among the shadows: no offset, no blur.
        const ring = /(rgba?\([^)]*\)) 0px 0px 0px (\d+)px/.exec(s.boxShadow);
        return { background: s.backgroundColor, colour: ring && ring[1], width: ring && +ring[2] };
      }),
    }));
    for (const { background, colour, width } of seen.dialogs) {
      t.truthy(colour, 'there is no outline');
      t.true(width >= 1);
      t.true(contrast(colour, seen.session) >= 3, `${colour} on ${seen.session}`);
      t.true(contrast(colour, background) >= 3, `${colour} on ${background}`);
    }
  });
}
