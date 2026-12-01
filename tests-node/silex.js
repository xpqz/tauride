// npm run test:unit
// Silent execute core (src/silex.js) over fake protocol traffic.
const test = require('node:test');
const assert = require('node:assert/strict');
const silex = require('../src/silex');

const fake = (prompt = 1) => {
  const sent = [];
  const busy = [];
  const s = silex.create({
    send: (n, a) => sent.push([n, a]),
    prompt: () => prompt,
    tag: () => 'T1-RIDE:',
    changed: (b) => busy.push(b),
  });
  return { s, sent, busy };
};

test('wraps the expression and doubles its quotes', () => {
  assert.equal(silex.wrap('T:', "⍴'a'"), "{⍞←'T:',({0 1000::⎕JSON 1 ⎕DMX.EM ⎕DMX.Message⋄85::⎕JSON,2⋄⎕JSON⍠'HighRank' 'Split'⊢0(1(85⌶)⍵)}⍵),⎕UCS 10}'⍴''a'''");
});

test('swallows the echo, output and busy prompt and resolves the value', async () => {
  const { s, sent } = fake();
  const p = s.run('⎕XSI');
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], 'Execute');
  assert.ok(s.filter('AppendSessionOutput', { result: `      ${sent[0][1].text}`, type: 14 }));
  assert.ok(s.filter('SetPromptType', { type: 0 }));
  assert.ok(s.filter('AppendSessionOutput', { result: 'T1-RIDE:[0,["#.f"]]\n', type: 2 }));
  assert.ok(s.filter('SetPromptType', { type: 1 }));
  assert.deepEqual(await p, ['#.f']);
  assert.equal(s.filter('AppendSessionOutput', { result: 'later\n' }), false);
});

test('rejects with the APL error', async () => {
  const { s } = fake();
  const p = s.run('1÷0');
  s.filter('AppendSessionOutput', { result: 'T1-RIDE:[1,"DOMAIN ERROR","Divide by zero"]\n' });
  s.filter('SetPromptType', { type: 1 });
  await assert.rejects(p, /DOMAIN ERROR: Divide by zero/);
});

test('no result resolves undefined', async () => {
  const { s } = fake();
  const p = s.run("⎕EX'x'");
  s.filter('AppendSessionOutput', { result: 'T1-RIDE:[2]\n' });
  s.filter('SetPromptType', { type: 1 });
  assert.equal(await p, undefined);
});

test('waits for a ready prompt and runs one at a time', async () => {
  const { s, sent } = fake(0);
  const a = s.run('1');
  const b = s.run('2');
  assert.equal(sent.length, 0);
  assert.equal(s.filter('SetPromptType', { type: 1 }), false); // the user's prompt
  assert.equal(sent.length, 1);
  s.filter('AppendSessionOutput', { result: 'T1-RIDE:[0,1]\n' });
  s.filter('SetPromptType', { type: 1 });
  assert.equal(sent.length, 2);
  s.filter('AppendSessionOutput', { result: 'T1-RIDE:[0,2]\n' });
  s.filter('SetPromptType', { type: 1 });
  assert.deepEqual([await a, await b], [1, 2]);
});

test('lets other messages through', () => {
  const { s } = fake();
  s.run("⎕ED'f'");
  assert.equal(s.filter('OpenWindow', {}), false);
});

test('refuses multi-line expressions', async () => {
  const { s, sent } = fake();
  await assert.rejects(s.run('1\n2'), /one line/);
  assert.equal(sent.length, 0);
});

test("the user's Execute waits for a silent execute in flight", async () => {
  const { s, sent } = fake();
  const p = s.run('1');
  s.send('Execute', { text: '      2+2\n', trace: 0 });
  assert.equal(sent.length, 1); // held
  s.filter('AppendSessionOutput', { result: 'T1-RIDE:[0,1]\n' });
  assert.ok(s.filter('SetPromptType', { type: 1 }));
  assert.equal(await p, 1);
  assert.equal(sent[1][1].text, '      2+2\n');
  assert.equal(s.filter('AppendSessionOutput', { result: '4\n' }), false);
});

test('a silent execute waits for the prompt after the user\'s Execute', () => {
  const { s, sent } = fake();
  s.send('Execute', { text: '      ⎕DL 1\n', trace: 0 });
  s.run('1');
  assert.equal(sent.length, 1); // the interpreter is busy with the user's line
  assert.equal(s.filter('SetPromptType', { type: 0 }), false);
  assert.equal(s.filter('AppendSessionOutput', { result: '1.0\n' }), false);
  assert.equal(s.filter('SetPromptType', { type: 1 }), false);
  assert.equal(sent.length, 2);
});

test('non-resuming sends pass straight through when idle', () => {
  const { s, sent } = fake();
  s.send('GetSIStack', {});
  assert.deepEqual(sent, [['GetSIStack', {}]]);
});

test('rejoins a reply the session folded', async () => {
  const { s } = fake();
  const p = s.run('⍳30');
  s.filter('AppendSessionOutput', { result: 'T1-RIDE:[0,[1,2,3,4,\n' });
  s.filter('AppendSessionOutput', { result: '5,6]]\n' });
  s.filter('SetPromptType', { type: 1 });
  assert.deepEqual(await p, [1, 2, 3, 4, 5, 6]);
});

test('cancel rejects the query in flight and those queued, and drops held sends', async () => {
  const { s, sent } = fake();
  const a = s.run('⎕DL 9');
  const b = s.run('2');
  s.send('Execute', { text: '      3\n', trace: 0 });
  s.cancel('disconnected');
  await assert.rejects(a, /disconnected/);
  await assert.rejects(b, /disconnected/);
  assert.equal(s.busy(), false);
  s.filter('SetPromptType', { type: 1 });
  assert.equal(sent.length, 1);
});

test('reports when it starts and stops being busy', async () => {
  const { s, busy } = fake();
  const p = s.run('1');
  s.filter('AppendSessionOutput', { result: 'T1-RIDE:[0,1]\n' });
  s.filter('SetPromptType', { type: 1 });
  await p;
  assert.deepEqual(busy, [true, false]);
});

test('interrupts pass straight through to a query in flight', () => {
  const { s, sent } = fake();
  s.run('⎕DL 9');
  s.send('WeakInterrupt', {});
  assert.deepEqual(sent[1], ['WeakInterrupt', {}]);
});

test('a query interrupted before it answers rejects as interrupted', async () => {
  const { s } = fake();
  const p = s.run('⎕DL 9');
  s.send('WeakInterrupt', {});
  s.filter('SetPromptType', { type: 1 });
  await assert.rejects(p, /interrupted/);
});

test('a query that asks for input is interrupted and rejects', async () => {
  const { s, sent } = fake();
  const p = s.run('⍞');
  assert.ok(s.filter('SetPromptType', { type: 0 }));
  assert.ok(s.filter('SetPromptType', { type: 4 })); // the user never sees it
  assert.deepEqual(sent.at(-1), ['StrongInterrupt', {}]);
  s.filter('AppendSessionOutput', { result: 'T1-RIDE:[1,"INTERRUPT",""]\n' });
  assert.ok(s.filter('SetPromptType', { type: 1 }));
  await assert.rejects(p, /asked for input/);
});

test('claims its own traffic for other observers without changing state', async () => {
  const sent = [];
  const claimedSends = [];
  const s = silex.create({
    send: (n, a) => { claimedSends.push(s.claims('send', n, a)); sent.push([n, a]); },
    prompt: () => 1,
    tag: () => 'T1-RIDE:',
  });
  assert.equal(s.claims('recv', 'AppendSessionOutput', { result: 'x\n' }), false);
  const p = s.run('1');
  assert.deepEqual(claimedSends, [true]);
  assert.equal(s.claims('recv', 'AppendSessionOutput', { result: 'T1-RIDE:[0,1]\n' }), true);
  assert.equal(s.claims('recv', 'SetPromptType', { type: 1 }), true);
  assert.equal(s.claims('recv', 'OpenWindow', {}), false);
  assert.equal(s.claims('send', 'GetSIStack', {}), false);
  s.filter('AppendSessionOutput', { result: 'T1-RIDE:[0,1]\n' });
  s.filter('SetPromptType', { type: 1 });
  assert.equal(await p, 1);
  assert.equal(s.claims('recv', 'SetPromptType', { type: 1 }), false);
});

test('supported interpreters: 18.0 or later, Unicode edition', () => {
  assert.equal(silex.supports({ version: '21.0.54424', arch: 'Unicode/64' }), true);
  assert.equal(silex.supports({ version: '18.0.40684', arch: 'Unicode/64' }), true);
  assert.equal(silex.supports({ version: '17.1.36845', arch: 'Unicode/64' }), false);
  assert.equal(silex.supports({ version: '19.0.1', arch: 'Classic/64' }), false);
  assert.equal(silex.supports({}), false);
});

test('an unsupported interpreter rejects without sending', async () => {
  const sent = [];
  const s = silex.create({
    send: (n, a) => sent.push([n, a]),
    prompt: () => 1,
    supported: () => false,
  });
  await assert.rejects(s.run('1'), /18\.0 or later/);
  assert.equal(sent.length, 0);
});

test('PF key definitions split into text, commands and silent expressions', () => {
  assert.deepEqual(
    silex.pfKeySteps("abc<ER><SILEX(⎕SE.UCMD'box on')>x<y"),
    [{ text: 'abc' }, { cmd: 'ER' }, { silex: "⎕SE.UCMD'box on'" }, { text: 'x' }, { text: 'y' }],
  );
  assert.deepEqual(silex.pfKeySteps('<SILEX(1<2)><TC>'), [{ silex: '1<2' }, { cmd: 'TC' }]);
});

test('a raw line is sent as typed and resolves at the prompt', async () => {
  const { s, sent } = fake();
  const p = s.run(')clear', { raw: true });
  assert.equal(sent[0][1].text, '      )clear\n');
  assert.ok(s.filter('AppendSessionOutput', { result: '      )clear\n', type: 14 }));
  assert.ok(s.filter('SetPromptType', { type: 0 }));
  assert.ok(s.filter('AppendSessionOutput', { result: 'clear ws\n', type: 2 }));
  assert.ok(s.filter('SetPromptType', { type: 1 }));
  assert.equal(await p, undefined);
});

test('a raw line that reports an error rejects with it', async () => {
  const { s } = fake();
  const p = s.run(')load nosuch', { raw: true });
  s.filter('AppendSessionOutput', { result: 'nosuch.dws: Unable to open file\n', type: 5 });
  s.filter('SetPromptType', { type: 1 });
  await assert.rejects(p, /Unable to open file/);
});
