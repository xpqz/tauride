const fs = require('fs');
const path = require('path');

// The UI test files of one of `count` parts, for CI jobs that run the suite side by side. The files
// are dealt out in name order, as related files are of a similar length and have similar names.
// `spec` is e.g. `2/6`.
const testPart = (files, spec) => {
  const [, part, count] = (/^(\d+)\/(\d+)$/.exec(spec) || []).map(Number);
  if (!(part >= 1 && part <= count)) throw new Error(`Not a part of the suite: ${spec}`);
  return [...files].sort().filter((_, i) => i % count === part - 1);
};

// Splits a runner's arguments into the test files that --part=2/6 stands for, if it is given, and
// the other arguments.
const takePart = (args) => {
  const part = args.find((arg) => arg.startsWith('--part='));
  if (!part) return { files: [], rest: args };
  const all = fs.readdirSync(path.join(__dirname, '..', 'test')).filter((f) => /^[^_].*\.js$/.test(f));
  return {
    files: testPart(all, part.slice('--part='.length)).map((f) => `test/${f}`),
    rest: args.filter((arg) => arg !== part),
  };
};

module.exports = { testPart, takePart };
