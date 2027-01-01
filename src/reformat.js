// <RD> in the Session. The interpreter formats code only for a window that it knows, so Ride opens
// one, does not show it, and closes it again. Loads as a plain script (D.reformatCore) and as a
// node module.
(function reformatModule(root) {
  // The name of the window. It never becomes an item in the workspace.
  const NAME = '__Ride_Reformat__';
  const OPEN_SCRIPT = `)ED ○${NAME}`;
  const INDENT = ' '.repeat(6); // of a line in the Session
  const TIMEOUT = 5000;

  const isBlank = (s) => !/\S/.test(s);
  // The interpreter would take the arguments of a user or system command for APL.
  const isCommand = (s) => /^\s*[\])]\s*[a-z?]/i.test(s);
  // The code of a script is indented as such only in the window of a script, and other code only in
  // that of a function.
  const isScript = (lines) => /^\s*:(class|interface|namespace)\b/i.test(
    lines.find((s) => !/^\s*(⍝|$)/.test(s)) || '',
  );

  const keeps = (s) => isBlank(s) || isCommand(s);
  // The indent of the Session is not part of the code.
  const code = (lines) => lines.map((line) => line.replace(/^ {1,6}/, ''));

  // The text for the window. In a function, a line starts with a blank, and a label does not. A
  // comment keeps the indent it has.
  const toWindow = (lines, script) => {
    const s = code(lines);
    return script ? s : [NAME, ...s.map((line) => ` ${line}`)];
  };
  // The lines for the Session from the formatted text of the window.
  const fromWindow = (lines, text, script) => {
    const s = script ? text : text.slice(1);
    if (s.length !== lines.length) return lines;
    const margin = script ? INDENT : INDENT.slice(1);
    return lines.map((line, i) => (keeps(line) ? line : margin + s[i]));
  };

  // The same with Ride's own formatter: indentLines(lines, script) changes only the indents.
  const indent = (lines, indentLines) => {
    const s = indentLines(code(lines), isScript(lines));
    return lines.map((line, i) => (keeps(line) ? line : INDENT + s[i]));
  };

  // io: { send(name, args), runRaw(command) -> promise, or null if a command cannot run now }
  function create(io) {
    let job = null; // { lines, script, resolve, since, win, text }

    const finish = () => {
      const {
        lines, text, script, resolve,
      } = job;
      job = null;
      resolve(text ? fromWindow(lines, text, script) : lines);
    };
    const openFunction = () => {
      job.script = false;
      io.send('Edit', {
        win: 0, pos: 0, text: NAME, unsaved: {},
      });
    };

    // Resolves to the formatted lines, or to the same ones if they cannot be formatted.
    const run = (lines) => new Promise((resolve) => {
      if (job && Date.now() - job.since < TIMEOUT) { resolve(lines); return; }
      const mine = {
        lines, resolve, script: isScript(lines), since: Date.now(),
      };
      job = mine;
      const opened = mine.script && io.runRaw(OPEN_SCRIPT);
      if (!opened) { openFunction(); return; }
      const check = () => { if (job === mine && mine.win == null) openFunction(); };
      opened.then(check, check);
    });

    // Returns true when the message belongs to the window, and must not reach the IDE.
    const filter = (name, args) => {
      if (name === 'OpenWindow' && args.name === NAME && !args.debugger) {
        const { token } = args;
        if (job && job.win == null) {
          job.win = token;
          io.send('FormatCode', { win: token, text: toWindow(job.lines, job.script) });
        }
        io.send('CloseWindow', { win: token });
        return true;
      }
      if (!job || job.win == null || !args || args.win !== job.win) return false;
      if (name === 'ReplyFormatCode') job.text = args.text;
      else if (name === 'CloseWindow') finish();
      else return false;
      return true;
    };

    // Whether a message, sent or received, is about the window, for observers that see traffic
    // before filter() does (the agent tap). It changes nothing.
    const claims = (name, args) => {
      if (name === 'OpenWindow') return args.name === NAME;
      if (name === 'Edit') return args.text === NAME;
      return !!job && job.win != null && !!args && args.win === job.win;
    };

    // The interpreter has gone.
    const cancel = () => { if (job) { delete job.text; finish(); } };

    return {
      run, filter, claims, cancel,
    };
  }

  // The lines of the interpreter's log without the command that opens the window.
  const withoutOwn = (lines) => lines.filter(({ text }) => text.trim() !== OPEN_SCRIPT);

  const api = {
    create, indent, isScript, withoutOwn,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (root.D) root.D.reformatCore = api;
}(typeof window !== 'undefined' ? window : {}));
