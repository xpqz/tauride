# The Dyalog Development Environment

## Interactive Session Window

Ride's main interface is an interactive session, where you enter expressions and the interpreter prints results.

Along the left edge of the interactive session is a narrow area that shows input/output information. It indicates modified lines and code blocks (which will be executed next time you press <kbd>Enter</kbd>) and indicates which output lines belong together.

Display of the session indicator margin can be toggled via `Edit > Preferences > General > Session > Show session margin`.

### Multi-line Session Input

Sessions allow multi-line input.

!!!note
    This optional feature is on by default. To disable it, set the DYALOG_LINEEDITOR_MODE configuration parameter to 0 (for more information, see the [Dyalog for macOS Installation and Configuration Guide](https://docs.dyalog.com/latest/Dyalog%20for%20macOS%20Installation%20and%20Configuration%20Guide.pdf)).

    On Linux, it is off by default if Ride did not start the interpreter. This includes [Ride in a browser](ride_in_the_browser.md) and an interpreter that Ride connects to. To enable it there, set DYALOG_LINEEDITOR_MODE to 1 in the environment of the interpreter before starting it.

With multi-line input enabled:
* grouped lines are syntax coloured in their entirety.
* if a change is made to one or more lines in a group, then the whole group is marked to be re-executed when ER is pressed.
* lines can be inserted into a group with the IL keystroke.
* the current line can be cleared with the EL keystroke. (It is not possible to UNDO a delete line in the session).
* if the interpreter detects an un-terminated control structure or dfn on a single line of input it:
  * enters a new multi-line mode which accumulates lines until the control structure or dfn is terminated.
  * executes a completed block of lines as if it were within a niladic defined function.

Multi-line input can be terminated by correctly terminating the input. For example, if you started a block of multi-line input with a `{` character, then a matching and similarly nested `}` character terminates it. Similarly, if you started a block of multi-line input with `:If` then a matching and similarly nested `:EndIf` terminates it. Issuing a weak interrupt aborts the multi-line input and all changes are lost.

## Status Bar

Below it, you will find the status bar which provides situational awareness. On the left, it shows whether the interpreter is ready, busy or waiting for input. While it is busy, the icon becomes a stop sign under the mouse pointer: click it for a weak interrupt (`<WI>`), and double-click for a strong interrupt (`<SI>`).

Items on the right turn blue if non-default:

| Item | Description |
| --- | --- |
| `&:<number>` | Number of threads currently running (minimum value is 1). Click it to show or hide the Threads pane. |
| `⎕DQ:<number>` | Number of events in the APL event queue. |
| `⎕TRAP` | Error trap in effect. |
| `⎕SI:<number>` | Number of stack frames in the current thread. Click it to show or hide the SI Stack pane. |
| `⎕IO:<number>` | Current index origin. Double-click it to switch between 0 and 1. |
| `⎕ML:<number>` | Current migration level.  |
| `Pos:<n>/<n>,<n>` | Cursor position in active window (line number/total lines, column number). |

## Getting Started

If you are new to Ride, the Getting Started pane opens to the left of the Session when a session starts. It introduces the Session, the language bar, writing a function and keeping your work in files, with expressions to try.

Click an expression to put it on the input line, then press <kbd>Enter</kbd> to run it. It replaces everything that you have typed or changed but not run; Undo brings that back.

To stop the pane opening when a session starts, tick **Don't show this again** in the pane. Closing the pane without ticking the box closes it for the current session only. Display of the pane can be toggled at any time with the `Help > Getting Started` menu option.

The pane does not open by itself if you have used an earlier version, or if the window has too little room for it. To have it open when a session starts, open it from the menu and untick **Don't show this again**.

## APLcart

[APLcart](https://aplcart.info/) is a searchable collection of APL expressions. To open it as a palette over the Session and the editors, press <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Space</kbd> (<kbd>⌘</kbd> + <kbd>Shift</kbd> + <kbd>Space</kbd> on macOS), or select `Help > Tell me about...`. <kbd>Esc</kbd>, the same keys, or a click outside the palette closes it.

Type what you are looking for in the search bar:

- An entry is shown if it has all the words, in any order and any case. APL characters can be typed with the prefix key, and with the language bar or the ribbon.
- A word between slashes, such as `/^.⍳/`, is a regular expression.
- `(>)` finds entries with an example, and `(?)` finds entries with documentation.

Click an expression, or select it with the keyboard and press <kbd>Enter</kbd>. The arrow keys, <kbd>Page Up</kbd>, <kbd>Page Down</kbd>, <kbd>Ctrl</kbd> + <kbd>Home</kbd> and <kbd>Ctrl</kbd> + <kbd>End</kbd> move through the list. The settings at the bottom say what happens then:

- **Insert** puts the expression at the caret of the Session or the editor that you used last, and **Copy** puts it on the clipboard. While a line runs, an inserted expression waits, and is on the next line. To copy only a part, drag over it to select it.
- Without **With identifiers**, the names that stand for arrays, such as `X`, `Yv` and `Nm`, are left out.
- With **Keep open**, the palette stays when you insert or copy an expression, run an example, or click outside it. <kbd>Esc</kbd> still closes it.
- **Opacity** makes the palette translucent.

Drag the line that explains the names, or the area around the search field, to move the palette, and drag an edge or a corner to resize it. The button at the bottom right makes it a pane above the others, which is always opaque and stays open. The same button turns the pane into a palette again.

Some entries have icons:

- The run icon puts an example on the input line, then press <kbd>Enter</kbd> to run it. The example replaces everything that you have typed or changed but not run; Undo brings that back.
- The help icon opens the documentation. For a user command, it puts the command that shows its help on the input line.

The first time that you open the palette in a session, Ride downloads the current collection from GitHub, and again after a day. If it cannot, the palette has the collection that came with Ride.

## Workspace Explorer

The workspace explorer provides a tree view of the current workspace (`#`) and session namespace (`⎕SE`). It can also be used to edit or view any item by double-clicking on the item.

Display of the workspace explorer can be toggled with the `View > Show Workspace Explorer` menu option.

## Threads and SI Stack

Two panes to the right of the Session show the state of running and suspended code. When both are open, Threads is above SI Stack. Drag the border between them to change their heights, or drag the tab of a pane to move it elsewhere. When only one is open, it has the whole height.

The **Threads** pane shows each thread's number (`⎕TID`) and name (`⎕TNAME`), its state (for example, `Session`, `Pending`, `:Hold`, `⎕NA`), and which tokens it awaits (`⎕TREQ`). For information on how to use threads, see the [Dyalog Programming Reference Guide](https://docs.dyalog.com/latest/Dyalog%20Programming%20Reference%20Guide.pdf).

The **SI Stack** pane lists the functions in the execution stack, similar to the display of `)SI`.

Its toolbar has these buttons:

- **Clear stack** quits all functions, as `)SIC` does. If something is running or waits for input, it is interrupted first.
- **Quit top function** quits the function at the top of the stack, as the same button of its tracer does. The tracer gets the focus, and is opened if it is not open.
- **Weak interrupt** stops what is running before its next line, and **Strong interrupt** as soon as possible.

Display of the panes can be toggled with the `View > Show Threads` and `View > Show SI Stack` menu options.

## Language Bar

At the top of the interactive session, you can find the language bar. Click on an APL glyph to type it. You can also hover your mouse over a glyph for a brief description and information about how to type it without using the language bar.

Display of the language bar can be toggled with the `View > Show Language Bar` menu option.

## Ribbon

The ribbon is an alternative to the language bar that shows what the glyphs mean. To use it instead of the language bar, select the `View > Use Ribbon` menu option; select it again to return to the language bar. The `View > Show Language Bar` menu option shows or hides whichever of the two is in use.

The glyphs are grouped by meaning, so a glyph with several meanings appears in several groups. A function has its dyadic meaning to the left of the glyph and its monadic meaning to the right. Operators and other syntax have a single label, to the right of the glyph.

Click on an item to type it. Hover your mouse over an item for a description. Quotes, parentheses, brackets and braces are typed as a pair:

- `()`, `[]`, `{}` and `''` take the cursor inside. If text is selected, they enclose it, and it stays selected. `''` also doubles each quote in it.
- `[;]`, `[⋄]`, `(⋄)` and `(:)` have the character in the middle selected, so that typing replaces it. If text is selected, it goes before that character, and both are then selected.

The ribbon shows as much as fits in the width of the window. If that is every item and there is room to spare, the groups get more columns and the ribbon gets lower. In a narrower window the groups on the right show fewer items, and then only an icon and a short name. Click on the arrow below a group, or anywhere on its icon, to see the items that are not shown. If there is not even room for all the icons, the ribbon scrolls: use the mouse wheel, or the arrow at either end.

In a low window, the ribbon leaves two lines of the Session: room for a result and the next input line. If its rows then have too little room, they scroll with the mouse wheel or the scroll bar, and the names of the groups stay in view.

Items that the connected interpreter does not support are not shown.

The groups, their items and the maximum number of rows can be changed in the [Ribbon tab](customising_your_session.md/#ribbon-tab) of the Preferences dialog box.

## Keyboard Mappings for APL Glyphs

A set of keyboard key mappings for APL glyphs is installed with Ride. When Ride is the active application, these key mappings are automatically enabled. Ride attempts to identify a user's locale and use the appropriate key mappings; if the locale cannot be identified or the locale-specific key mappings have not been configured, then the default configuration is used (key mappings for a US keyboard).

Using this set of key mappings, APL glyphs are entered by pressing the prefix key followed by either the appropriate key or the SHIFT key with the appropriate key. The prefix key and key mappings can be [customised](customising_your_session.md/#keyboard-tab).

### Other Keyboard Options

Installing and enabling a set of key mappings allows Dyalog glyphs to be entered in other applications (for example, email). An alternative set of key mappings can also be used to replace the default key mappings for Ride.

Information and the requisite downloadable files are available from Dyalog's [APL Fonts and Keyboards](https://www.dyalog.com/apl-font-keyboard.htm) page.

!!!note "Microsoft Windows"
    If you have the Dyalog Unicode IME installed, then Ride activates it by default. It can be disabled by unchecking the Also enable Dyalog IME checkbox in the [Keyboard tab](customising_your_session.md/#keyboard-tab) of the Preferences dialog box.

    If Dyalog is not installed on the machine that Ride is running on, then the Dyalog Unicode IME can be downloaded and installed from Dyalog's [APL Fonts and Keyboards](https://www.dyalog.com/apl-font-keyboard.htm) page.

