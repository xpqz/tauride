import * as monaco from 'monaco-editor';
// eslint-disable-next-line import/no-unresolved, import/extensions -- the package maps its exports
import { StandaloneGotoLineQuickAccessProvider as GoToLine } from 'monaco-editor/editor/standalone/browser/quickAccess/standaloneGotoLineQuickAccess.js';

// Ride numbers the lines from [0], and Monaco from 1. The box takes a number as Ride shows it.
{
  const { parsePosition, provideWithTextEditor } = GoToLine.prototype;
  GoToLine.prototype.parsePosition = function parse(editor, value) {
    const [, number, rest] = /^\s*\[?(\d+)\]?(.*)$/.exec(value) || [];
    const result = parsePosition.call(this, editor, number ? `${+number + 1}${rest}` : value);
    if (result.inOffsetMode) return result;
    const { lineNumber, column } = result;
    const target = `[${lineNumber - 1}]${column > 1 ? `, column ${column - 1}` : ''}`;
    return {
      ...result,
      label: lineNumber ? `Press Enter to go to line ${target}.`
        : `Type a line number from 0 to ${this.getModel(editor).getLineCount() - 1}.`,
    };
  };
  // Monaco describes the target to screen readers with its own number.
  GoToLine.prototype.provideWithTextEditor = function provide(context, picker, token) {
    const disposables = provideWithTextEditor.call(this, context, picker, token);
    const describe = () => {
      picker.items = picker.items.map((item) => ({ ...item, ariaLabel: item.label }));
    };
    describe();
    disposables.add(picker.onDidChangeValue(describe));
    return disposables;
  };
}

const base = new URL('.', document.currentScript.src);
window.MonacoEnvironment = {
  getWorker(_id, label) {
    let name = 'editor';
    if (label === 'json') name = 'json';
    else if (['css', 'scss', 'less'].includes(label)) name = 'css';
    else if (['html', 'handlebars', 'razor'].includes(label)) name = 'html';
    else if (['typescript', 'javascript'].includes(label)) name = 'typescript';
    return new Worker(new URL(`${name}.worker.js`, base));
  },
};
// Model defaults can be reapplied when editor preferences change.
monaco.editor.onDidCreateModel((model) => {
  const preserveSyntaxColours = () => {
    if (model.getOptions().bracketPairColorizationOptions.enabled) {
      model.updateOptions({
        bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false },
      });
    }
  };
  const listener = model.onDidChangeOptions(preserveSyntaxColours);
  model.onWillDispose(() => listener.dispose());
  preserveSyntaxColours();
});
window.monaco = monaco;
