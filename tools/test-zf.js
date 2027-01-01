// Runs the UI suite against zero-footprint Ride in Chrome (RIDE_TEST_TARGET=zf).
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { takePart } = require('./test-part');

// The fewest passing tests that counts as a run; fewer means tests were lost.
const ZF_MIN_PASSED = 425;
// The same for one part of the suite. Parts differ in how many of their tests run in a browser.
const ZF_MIN_PASSED_PART = 60;

const root = path.resolve(__dirname, '..');
// --part=2/3 runs the second of three parts of the suite.
const part = takePart(process.argv.slice(2));
const testArgs = part.rest;
// Arguments that are not flags name test files; without any the whole suite runs.
const files = testArgs.filter((a) => !a.startsWith('-'));
const floor = part.files.length ? ZF_MIN_PASSED_PART : ZF_MIN_PASSED;

const build = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build:zf'], {
  cwd: root, stdio: 'inherit', shell: process.platform === 'win32',
});
if (build.error || build.status !== 0) {
  if (build.error) console.error(build.error.message);
  process.exit(build.status || 1);
}

const ava = spawn(process.execPath, [path.join(path.dirname(require.resolve('ava')), 'cli.mjs'), '--serial', '--concurrency=1', '--no-worker-threads', '--timeout=60s',
  ...testArgs, ...part.files, ...(files.length || part.files.length ? [] : ['test/*.js'])], {
  cwd: root,
  env: { ...process.env, RIDE_TEST_TARGET: 'zf' },
  stdio: ['inherit', 'pipe', 'pipe'],
});

let output = '';
const tee = (stream, sink) => stream.on('data', (d) => { output += d; sink.write(d); });
tee(ava.stdout, process.stdout);
tee(ava.stderr, process.stderr);

ava.on('error', (e) => { console.error(e.message); process.exit(1); });
ava.on('close', (status, signal) => {
  if (signal) process.exit(1);
  // AVA prints its "N tests passed" summary only when no test fails, so a run
  // with failures is counted from its passed-test lines, which exclude known
  // failures as the summary does.
  const m = /(\d+) tests? passed/.exec(output);
  // eslint-disable-next-line no-control-regex -- strips the reporter's colour codes
  const plain = output.replace(/\x1b\[[0-9;]*m/g, '');
  const passed = m ? Number(m[1])
    : (plain.match(/^ *[✔√] (?!\[expected fail\])/gm) || []).length;
  // A run of chosen files is not held to the floor of the whole suite.
  if (status === 0 && !files.length && passed < floor) {
    console.error(`zf: ${passed} tests passed, fewer than the floor of ${floor}`);
    process.exit(1);
  }
  console.log(`zf: ${passed} tests passed (floor ${floor})`);
  process.exit(status);
});
// The first signal lets AVA end its workers; a second kills AVA and exits at once.
let signalled = false;
const onSignal = (signal) => {
  if (signalled) {
    ava.kill('SIGKILL');
    process.exit(1);
  }
  signalled = true;
  ava.kill(signal);
};
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, onSignal);
