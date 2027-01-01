# Edit and Trace Windows

## Edit

An **Edit** window can be opened in any of the following ways:

- Enter `)ED <item name>` in the interactive session
- Enter `⎕ED '<item name>'` in the interactive session
- Press <kbd>Shift</kbd>+<kbd>Enter</kbd> (can be configured via `Edit > Preferences> Shortcuts > ED`) while the text cursor is on or adjacent to any item name
- Double-click on or adjacent to an item name (can be toggled via `Edit > Preferences > Trace/Edit > Double click to edit`)

If the object name does not already exist, then it becomes a function or operator. Different types can be explicitly specified using the `)ED` or `⎕ED` options – see `)ED` or `⎕ED` in the [Dyalog APL Language Reference Guide](https://docs.dyalog.com/latest/Dyalog%20APL%20Language%20Reference%20Guide.pdf).

The title of an **Edit** window starts with a glyph that says as what the item can be edited. It is the one that `)ED` and `⎕ED` take for the type, if there is one:

| Glyph | Item |
|---|---|
| `∇` | function or operator |
| `→` | simple character vector |
| `∊` | vector of character vectors |
| `-` | simple character matrix |
| `⋄` | array notation |
| `⍟` | namespace script |
| `○` | class script |
| `∘` | interface script |
| `+` | several functions or operators from one source |

Items that cannot be edited, such as numeric and mixed arrays, and text files have no glyph. The tooltip of the tab says in words what the item is.

An item that does not exist yet has a four-pointed star after its name, until it is saved. `<FX>` creates it, with or without changes. `<EP>` without changes closes the window and does not create the item. A new array can be switched to array notation when it has been saved. An item with unsaved changes has a disc there. On the tab of a docked window, the star or the disc is the button that closes the window.

A **Trace** window can be temporarily changed into an **Edit** window by pressing <kbd>Shift</kbd>+<kbd>Enter</kbd> or clicking <img src="../img/screenshots/i_intext_editname.png" style="margin-left: 3px;margin-right: 3px;margin-bottom: 0px;height: 12px;" /> while the text cursor is not on or adjacent to any name.

With Dyalog 20.0 or later, pressing <kbd>Shift</kbd>+<kbd>Enter</kbd> at the start of a line, or double-clicking a line number, switches an array to array notation and back. Many arrays, such as numeric ones, can only be edited in array notation. Arrays that have no array notation, such as those that contain a reference to `#`, cannot be edited. Save any changes before switching.

To save your changes and exit the **Edit** window, press <kbd>Esc</kbd> (can be configured via `Edit > Preferences> Shortcuts > EP`).

To exit the **Edit** window without saving, press <kbd>Shift</kbd>+<kbd>Esc</kbd> (can be configured via `Edit > Preferences> Shortcuts > QT`).

## Trace

The **Trace** window aids debugging by enabling you to step through your code line by line, display variables in **Edit** windows and watch them change as the execution progresses.

A **Trace** window can be opened from the **Session** window by pressing <kbd>Ctrl</kbd>+<kbd>Enter</kbd> (can be configured via `Edit > Preferences > Shortcuts > TC`) after typing an expression.

!!!note
    By default, Dyalog is also configured to initiate an automatic trace whenever an error occurs, that is, the **Trace** window opens and becomes the active window and the line that caused the execution to suspend is selected. This is controlled by the interpreter configuration parameter `TRACE_ON_ERROR`. For information on configuration parameters, see the Dyalog Installation and Configuration Guide for your operating system:

    - [macOS Installation and Configuration Guide](https://docs.dyalog.com/latest/Dyalog%20for%20macOS%20Installation%20and%20Configuration%20Guide.pdf)
    - [Microsoft Windows Installation and Configuration Guide](https://docs.dyalog.com/latest/Dyalog%20for%20Microsoft%20Windows%20Installation%20and%20Configuration%20Guide.pdf)
    - [UNIX Installation and Configuration Guide](https://docs.dyalog.com/latest/Dyalog%20for%20UNIX%20Installation%20and%20Configuration%20Guide.pdf)

To resume execution, press the |> button (can be given a keyboard shortcut via `Edit > Preferences> Shortcuts > RM`).

To resume execution until the current function returns, press the |¯\\. button (can be given a keyboard shortcut via `Edit > Preferences> Shortcuts > BH`).

To cut back the stack one level, press <kbd>Esc</kbd> (can be configured via Edit > Preferences> Shortcuts > `EP`) or click <img src="../img/screenshots/i_intext_quit.png" style="margin-left: 3px;margin-right: 3px;margin-bottom: 0px;height: 14px;" />.

## Toolbar and Menu

The toolbar has the buttons that apply to what is in the window. The buttons for trace, stop and monitor points show which of these the current line has.

The button at the right end of the toolbar opens a menu, which shows the shortcut of each item. The menu is the same in docked and floating windows. It can be given a keyboard shortcut via `Edit > Preferences > Shortcuts > MNU`, which also works while the toolbar is hidden. Items that do not apply are disabled, for example those that change the text of a read-only object.

`Go to Line` takes a line number as shown, that is, counting from 0. In a script, that is the number within the script, not within a function. `Previous Location` goes back.

`Line Numbers` and `Function Line Numbers` can be shown independently of each other. The latter are the numbers of the lines within each function of a script.

## Navigating the Windows

New Edit and Trace windows can be floating rather than docked by selecting the **Floating windows** checkbox in the [Trace/Edit](customising_your_session.md/#windows-tab) of the **Preferences** dialog box.

Docked or not, the **Session**, **Edit** and **Trace** windows form a closed loop for the purpose of navigation:
- to make the next window in this loop the active window, press <kbd>Tab</kbd> (can be configured via `Edit > Preferences> Shortcuts > TB`)
- to make the previous window in this loop the active window, press <kbd>Shift</kbd>+<kbd>Tab</kbd> (can be configured via `Edit > Preferences> Shortcuts > BT`)

You can close all **Trace/Edit** windows without clearing the stack by selecting the `Window > Close All Windows` menu option or using [2023⌶](https://help.dyalog.com/latest/index.htm#Language/I%20Beam%20Functions/Close%20All%20Windows.htm?Highlight=2023%E2%8C%B6).



