// A line run through the Integration port is echoed in the session with the
// prompt indent, as a typed line is.
const fs = require('node:fs');
const path = require('node:path');
const test = require('ava');
const { tfw } = require('./_utils');
const { connect } = require('../tools/tauride-mcp/tauride-mcp');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'Integration socket');

tfw.init({ src: 'se', interpreter: true });

tauriTest('an executed line is echoed with the six-space prompt indent', async (t) => {
  const c = t.context.app.client;
  await c.waitUntil(
    async () => c.execute(() => !!(D.ide && D.agent && D.ide.wins[0]
      && D.ide.wins[0].promptType === 1)),
    { timeout: 30000, timeoutMsg: 'Session did not become ready' },
  );
  await c.execute(() => {
    D.prf.agent(1);
    D.prf.agentConfirm(0);
    D.prf.agentControl(1);
  });
  await c.waitUntil(
    async () => c.execute(() => D.agent.level() === 'control'),
    { timeout: 10000, timeoutMsg: 'Agent control did not start' },
  );
  const socketPath = path.join(
    t.context.userData,
    'Ride-4.8',
    'agent',
    process.platform === 'win32' ? 'main.port' : 'main.sock',
  );
  await c.waitUntil(
    async () => fs.existsSync(socketPath),
    { timeout: 10000, timeoutMsg: 'Agent socket did not open' },
  );
  const client = await connect(socketPath);
  t.teardown(() => client.close());
  const r = await client.request('execute', { text: "⎕←'echo-indent-probe'" });
  t.is(r.echo, "      ⎕←'echo-indent-probe'", 'the result carries the echo as the session shows it');
  const lines = await c.execute(() => D.ide.wins[0].me.getModel().getLinesContent()
    .filter((l) => l.includes("⎕←'echo-indent-probe'")));
  t.deepEqual(lines, ["      ⎕←'echo-indent-probe'"]);
  await c.waitUntil(
    async () => c.execute(() => !!document.querySelector('.agent-line-glyph')),
    { timeout: 5000, timeoutMsg: 'The echoed line was not marked as the agent\'s' },
  );
});
