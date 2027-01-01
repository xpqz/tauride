# Customising Your Session

The appearance and behaviour of a Dyalog Session running through the Ride can be customised to meet personal preferences and corporate guidelines. Configuration can be performed:

- through the [View menu](#view_menu)
- through the [Preferences dialog box](#preferences_dialog_box)
- using [configuration parameters](#configuration_parameters)

Customisations performed using any of these methods persist between Sessions (they also persist when the installed version of Dyalog is upgraded).

!!!note
    To remove all customisations, reset all Ride-specific settings and return to the initial default settings, rename/delete the following directory:
    
    - Linux: `$HOME/.config/Ride-<version>`
    - macOS: `$HOME/Library/Application Support/Ride-<version>` (hidden directory – access from the command line)
    - Microsoft Windows: `%APPDATA%\Ride-<version>`

## View Menu

The View menu includes options that enable the appearance of the Dyalog Session running through the Ride to be changed. Select these options to:

- show/hide the [Language bar](the_dyalog_development_environment.md/#language-bar)
- use the [Ribbon](the_dyalog_development_environment.md/#ribbon) instead of the Language bar
- show/hide the [Status bar](the_dyalog_development_environment.md/#status-bar)
- show/hide the [Workspace Explorer](the_dyalog_development_environment.md/#workspace-explorer)
- show/hide the [Threads](the_dyalog_development_environment.md/#threads-and-si-stack) pane
- show/hide the [SI Stack](the_dyalog_development_environment.md/#threads-and-si-stack) pane
- change the font size in all windows in the Session
- choose where the output of `3500⌶` is shown (see [HTML Output](#html-output))
- show/hide the messages of the interpreter (**Show Status Window**), and choose whether a new message shows them (**Auto Status**); they are in a window, or in a pane (see [General Tab](#general-tab))
- configure the display/functionality of the **Trace/Edit** windows

### HTML Output

`View > HTML Output` chooses where the HTML that `3500⌶` sends is shown, from the next call on:

- **Single Window** (the default): a window of its own, which each call reuses.
- **Multiple Windows**: a new window for each call. The latest 50 are kept: one more closes the oldest. When Ride itself runs in a browser, allow pop-ups for its page, or the browser can block all but the first window.
- **Pane**: a pane to the right of the Session, which each call reuses. If you close it, the next call opens it again.
- **Session**: a box in the Session, below the output so far. Each call adds one, and the latest 50 are kept. A box is as tall as its page, up to what fits in the Session together with the prompt. Click a box to scroll or use its page; until then the mouse wheel scrolls the Session. `View > Clear Visible History` removes the boxes.

Scripts and redirects work in all of them, except that scripts do not run in a window when Ride itself runs in a browser. In a pane or the Session a page has no access to Ride or to your files, and also:

- it has no cookies or local storage
- a site that does not allow itself to be framed shows nothing; use a window for such a site
- a script that never ends can make the Session stop responding

The command codes are `HTW`, `HTM`, `HTP` and `HTS`, with no default keyboard shortcuts. If you have customised the menu, add these lines under View in the Menu preferences:

```
  HTML Output
    Single Window            =HTW
    Multiple Windows         =HTM
    Pane                     =HTP
    Session                  =HTS
```

## Preferences Dialog Box

The Preferences dialog box can be used to customise:

- the automatic formatting of text in an [Edit window](#general-tab)
- the default [keyboard](#keyboard-tab) key mappings for APL glyphs
- the keyboard [shortcuts](#shortcuts-tab) for command codes
- the [style](#colours-tab) for syntax and background colouring
- the [caption](#title-tab) of the **Session** window
- the [menu](#menu-tab) configuration
- the content of the [ribbon](#ribbon-tab)
- the display of floating [Trace/Edit](#windows-tab) windows 

The Preferences dialog box can be opened in any of the following ways:

- selecting the `Edit > Preferences` menu option
- clicking on the <img src="../img/screenshots/b_shortcuts.png" style="margin-left: 3px;margin-right: 3px;margin-bottom: 0px;height: 12px;" />  button on the right hand side of the Language bar
- entering the Show Preferences command (`<PRF>`)

The Preferences dialog box comprises multiple tabs. The **Print** button enables the contents of the Keyboard and Shortcuts tabs to be printed.

### General Tab

Allows customisation of a variety of features.

---
**To change the general configuration options**

1. Open the General tab.
2. Select the appropriate check boxes and set the variables as required:
    - Highlight matching brackets: `() [] {}`

        Select this to automatically highlight the matching start and end enclosures when positioning the cursor before or after one of them (with contiguous brackets, the bracket immediately before the cursor has its other enclosure highlighted).

    - Auto-close brackets

        Select this to automatically add the paired enclosure when an opening enclosure is entered.

    - Autocompletion

        Select an autocompletion option (autocompletion makes suggestions when entering the name of, for example, namespaces, variables, functions, operators, user commands and system names). Options include:
    
        - Off – disables autocomplete functionality.
        - Classic – displays a pop-up window of suggestions based on the characters already entered and the context in which the name is being used.
        - Shell – resembles the autocomplete functionality of the Linux bash shell in its use of the tab key.

    - Autocompletion after `<time>` ms
    
        Specify a time interval after which the Ride's autocompletion functionality is activated.

    - Make suggestions after `<time>` characters
    
        Decides after how many characters the suggestions shall be viewed.

    - Autocomplete control structure with snippets

        Select this to be presented with auto-completion template options for control structures in the Edit window.

    - Highlight matching words

        Select this to highlight all occurrences of a selected string in the same window.

    - Show value tips

        Select this to display the referent of a name. When the cursor is positioned over or immediately after a name, the name is highlighted and its referent is displayed (for example, the value of a variable or the body of a function).

    - Show tips for glyphs

        Select this to show the tooltip for a  glyph. When the cursor is positioned over or immediately after a glyph, the glyph is highlighted and information about it is displayed – this includes the name of the glyph, the keyboard shortcut to enter it, its monadic/dyadic name and examples of its syntax, arguments and result.

    - Auto-start top-most configuration when Ride starts

        Skips the New Session screen by immediately selecting the first configuration

    - Auto PW

        Select this to display text in the Session window up to the full width of the Session window before wrapping (automatically updates when the Session is resized). Also sets [⎕PW](https://help.dyalog.com/latest/index.htm#Language/System%20Functions/pw.htm) to this value.

    - Persistent history `<number>` lines

        Select this and define the number of lines that are available to recall using the Backward/Undo command (`<BK>`). This specifies how many input lines Ride remembers from the end of one Ride session to the start of the next session.

    - Session log size `<number>` lines (0 = unlimited)

        Sets the number of lines in the session log.

    - Lines below an error

        When you run several lines with one <kbd>Enter</kbd> and one of them gives an error or is interrupted, this is what happens to the lines below it:

        - **Discard**: they are not run. `<BK>` brings them back, the last one first.
        - **Keep to edit**: they are not run, and are put on the input line and below it instead of into the history. The cursor goes back to where it was in them, or else to their end. Change what you like, including the line with the error, and press <kbd>Enter</kbd> to run all of them. What you have typed while the lines were running is put below them, and is not run either.
        - **Run**: they are run, for example to look at what the error left behind. After an interrupt or a stop, they are kept to edit instead.

    - Show session margin

        Toggles the session indicator margin.

    - Show quit prompt

        Select this to display a confirmation dialog box when exiting the Ride session.

    - Connect on quit

        Select this to be returned to the Ride-Dyalog Session dialog box on exiting a Session.

    - Show Protocol Log as a pane

        Select this to open the protocol log (`<LOG>`) in a pane to the right of the Session rather than in a window. In a browser it is always a pane, and this option is not shown.

    - Show Status Output as a pane

        Select this to show the messages of the interpreter in a pane to the right of the Session rather than in a window. In a browser they are always in a pane, and this option is not shown.

    - Block cursor

        Select this to display the cursor as a solid rectangular block rather than a vertical line.

    - Cursor blinking

        Select a cursor animation (for example, Blink or Solid).

    - Highlight current line

        Select an option to indicate how the line that the cursor is currently positioned on should be emphasised (applies to all windows). Options include:
        
        - None – do not indicate the current line.
        - Gutter – display a small grey rectangle in the first column of the line.
        - Line – display a grey rectangle around the entire line except the first column.
        - All – gutter and line.

    - Minimap enabled

        Select this to display a dynamic impression of the entire (or very large portion of) contents of the **Session/Edit** window in a column on the right‑hand side of that window. Clicking within the minimap moves the display to that location.

    - Render characters

        Only relevant when Minimap enabled is selected. Select this to use tiny rendered font in the minimap rather than greeking (showing a representation of the text).

    - Show slider

        Only relevant when Minimap enabled is selected. Select an option to indicate how the currently-displayed content of the window is highlighted in the minimap. Options include:
        
        - Always – the current display is always highlighted in the minimap.
        - Mouseover – the current display is only highlighted in the minimap when the mouse is positioned over the minimap.

3. Click **OK** to save your changes and close the **Preferences** dialog box, **Apply** to save your changes without closing the **Preferences** dialog box or **Cancel** to close the **Preferences** dialog box without saving your changes.

---

!!!note
    Settings that impact the automatic reformatting of code can cause changes to whitespace – this can be interpreted as changes to the source code. This means that:

    - opening a scripted object in the **Edit** window can cause the source of that object to change (when closing an **Edit** window, you might be prompted to save a function even though you have not made any changes to it).
    - viewing an object can change its file timestamp; source code management systems can subsequently report changes due to the changed file timestamp.
    - source code changes resulting from reformatting will be evident in the results of system functions such as [⎕ATX](https://help.dyalog.com/latest/index.htm#Language/System%20Functions/atx.htm), [⎕SRC](https://help.dyalog.com/latest/index.htm#Language/System%20Functions/src.htm), [⎕CR](https://help.dyalog.com/latest/index.htm#Language/System%20Functions/cr.htm), [⎕VR](https://help.dyalog.com/latest/index.htm#Language/System%20Functions/vr.htm) and [⎕NR](https://help.dyalog.com/latest/index.htm#Language/System%20Functions/nr.htm).

### Keyboard Tab

Allows customisation of the default [keyboard mappings](the_dyalog_development_environment.md/#keyboard-mappings-for-apl-glyphs) for APL glyphs. This is only relevant if a locale-specific keyboard has not been installed.

!!!note
    To replace the keyboard with a locale-specific keyboard in the Session, or to enter Dyalog glyphs in other applications (for example, email), see Dyalog's [APL Fonts and Keyboards](https://www.dyalog.com/apl-font-keyboard.htm) page.

!!!note "Microsoft Windows"
    If you have the Dyalog Unicode IME installed, then the Ride activates it at start-up when the Also enable Dyalog IME (requires Ride restart) checkbox is selected (selected by default).
            
    If Dyalog is not installed on the machine that the Ride is running on, then the Dyalog Unicode IME can be downloaded and installed from Dyalog's [APL Fonts and Keyboards](https://www.dyalog.com/apl-font-keyboard.htm) page.

!!!note "Linux"
    Most Linux distributions released after mid-2012 support Dyalog glyphs by default, for example, openSUSE 12.2, Ubuntu 12.10 and Fedora 17. For more information, see the [Dyalog for UNIX Installation and Configuration Guide](https://docs.dyalog.com/latest/Dyalog%20for%20UNIX%20Installation%20and%20Configuration%20Guide.pdf).

---
**To customise the default keyboard's Prefix key**

1. Open the **Keyboard** tab and select the appropriate keyboard from the drop down list of options.
2. In the **Prefix** key field, enter the new prefix key (by default this is `` ` ``).

    Note: in locales where `` ` `` is a dead key, `$` is a viable alternative.

    Be careful when selecting a new prefix key - although there are no restrictions, choosing certain keys (for example, alphanumeric characters) would restrict the information that could be entered in a Session. 

3. Click OK to save your changes and close the **Preferences** dialog box, Apply to save your changes without closing the **Preferences** dialog box or Cancel to close the **Preferences** dialog box without saving your changes.

---

---
**To customise the default keyboard's key mappings**

1. Open the **Keyboard** tab and select the appropriate keyboard from the drop down list of options.
2. In the image of a keyboard, click on the glyph to be replaced (bottom right of the key for unshifted mode and top right of the key for shifted mode).
3. Enter the glyph to replace the selected glyph with.
4. Repeat steps 2 and 3 until the key mappings are as required.
5. Click **OK** to save your changes and close the **Preferences** dialog box, **Apply** to save your changes without closing the **Preferences** dialog box or **Cancel** to close the **Preferences** dialog box without saving your changes.

---

Your selection of keyboard key mappings is unrestricted – you can choose to map the same glyph to multiple keys or have glyphs that are not represented on the keyboard at all. For example, when dealing with dfns on a Danish keyboard, it might be convenient to map `{` and `}` to a simpler key combination.

### Shortcuts Tab

Allows customisation of the [keyboard shortcuts](keyboard_shortcuts.md) for command codes. Multiple shortcuts can be defined for any command code, but each shortcut must be unique.

---
**To change the keyboard shortcut for a command code**

1. Open the **Shortcuts** tab.
2. Locate the command code for which you want to define a new keyboard shortcut. This can be done by scrolling through the list of possible command codes or by entering a string in the Search field. If a string is entered in the Search field then a dynamic search of both the command codes and descriptions is performed.
3. Optionally, delete any existing shortcuts for the command by clicking the red cross to the right of the shortcut.
4. Optionally, add a new shortcut. To do this:
    - Click the plus symbol that appears to the right of any existing shortcuts when the shortcut is moused over.
    
        A field in which to enter the shortcut is displayed.

    - In this field, enter the keystrokes to map to this action. The field closes when the keystrokes have been entered and the new shortcut is displayed on the **Shortcuts** tab.

        If the keystrokes that you enter are already used for a different command code, then both occurrences will be highlighted and you should remove any duplicate entries (an error message will be displayed if you attempt to apply/save settings that contain duplicate entries).

---

The tooltip showing keyboard shortcuts for command codes (obtained by positioning the cursor over the <img src="../img/screenshots/b_shortcuts.png" style="margin-left: 3px;margin-right: 3px;margin-bottom: 0px;height: 12px;" /> button on the right hand side of the Language bar) is dynamically updated to any customisation.

### Style Tab

Allows customisation of the APL font and of the syntax colouring. Several schemes are provided, any of which can be used as they are or further customised.

The **APL font** field selects the font for code. APL387 Unicode, which is the default, and APL385 Unicode are part of Ride. The desktop app also lists the installed fonts that have all APL characters in one width. To use another font, select **Other…** and enter its name.

---
**To change the syntax colouring to a predefined scheme**

1. Open the **Style** tab.
2. In the **Scheme** field, select the syntax colouring scheme that you want to use. When a scheme is selected, the example shown is updated to use that colour scheme.
3. Click **OK** to save your changes and close the **Preferences** dialog box, **Apply** to save your changes without closing the **Preferences** dialog box or **Cancel** to close the **Preferences** dialog box without saving your changes.

---

---
**To define a new syntax colouring scheme**

1. Open the **Style** tab.
2. In the **Scheme** field, select the syntax colouring scheme that is closest to the scheme that you want to define. When a scheme is selected, the example shown is updated to use that colour scheme.
3. Click **Clone & Edit**.

    A copy is made of the selected scheme and additional options are displayed to allow customisation of the scheme's name and syntax colouring.

4. Define your colour scheme. To do this:

    - Select the element that you would like to change the display of from the drop-down list or by clicking in the example. The customisation options reflect the current settings for the selection made. Some elements have a limited set of options, for example, the cursor element has no bold/italic/underline option.
    - Select a foreground colour and background (highlighting) colour for that syntax as required. If a background colour is selected, then the slide bar can be used to set its transparency.
    - Select the appropriate check boxes to make that syntax bold, italic or underlined as required.
    - Repeat as required.

5. Optionally, rename your colour scheme. To do this:
    - Click **Rename**.

        The name in the **Scheme** field becomes editable.

    - Edit the name in the **Scheme** field.
6. Click **OK** to save your changes and close the **Preferences** dialog box, **Apply** to save your changes without closing the **Preferences** dialog box or **Cancel** to close the **Preferences** dialog box without saving your changes.

---

### Title Tab

Allows customisation of the caption at the top of the Session.

---
**To change the caption**

1. Open the **Title** tab.
2. In the **Window title** field, enter the new name for the Session. Some variable options that can be included are listed beneath this field – clicking on these inserts them into the **Window title** field.
3. Click **OK** to save your changes and close the **Preferences** dialog box, **Apply** to save your changes without closing the **Preferences** dialog box or **Cancel** to close the **Preferences** dialog box without saving your changes.

---

The default value is `{CAPTION}`, which is the same as `{WSID}` by default.

Changing this to `{WSID} – {HOST}:{PORT} (PID: {PID})` gives a different result on every machine. For example:

    /Users/nick/myws.dws – 127.0.0.1:4502 (PID: 293)

Changing this to `{CHARS} {BITS}` gives information that could be the same on multiple machines. For example:

    Unicode 64

### Menu Tab

Allows customisation of the menu options in the menu bar.

!!!warning
    Great care should be taken when customising the menu options; although the ability to make changes is provided, it is not an activity that Dyalog Ltd supports.

    If menu options are customised, then updates to menu items are ignored when updating the installed version of Ride (this can be avoided by resetting the menu options before upgrading Ride).

Top-level options (menu names in the menu bar) can be:

- created
- renamed
- reordered
- deleted

Options within each of the menus can be:

- moved to be under a different menu name in the menu bar
- reordered under the same menu name in the menu bar
- renamed
- deleted

Changes do not take effect until the next time a Dyalog Session is started through the Ride.

#### Running APL silently

A menu entry can run an APL expression in the active session without any trace in the Session:

```
Minimal Boxing =SILEX(⎕SE.UCMD'box on -style=min')
Link Project   =SILEX(⎕SE.Link.Create # '/path/to/project')
```

The expression follows `=SILEX(` and runs to the last `)` on the line, so it can use `#`, braces and quotes freely; an optional condition such as `{mac}` may follow. It must fit on one line. While it runs, the status bar shows **Busy**, the entry and other silent entries are greyed out, and anything you type waits until it has finished. Its result is not shown; an error is reported in a notification. To print a result in the Session, do so from another thread, for example with `=SILEX({⍞←⍵}&⎕SE.UCMD'box ?')`. Interrupt ends a slow expression, and an expression that asks for `⎕` or `⍞` input is ended and reported, since there is nowhere to answer it.

PF keys accept the same in angle brackets, alongside text and command codes: `<SILEX(⎕SE.UCMD'rows on -style=cut')>`. Here the expression runs to the first `)>`.

Silent execution needs a Dyalog 18.0 or later Unicode interpreter. With an older or Classic interpreter, a `=SILEX` entry or PF key runs its expression visibly in the Session instead.

### Ribbon Tab

Allows customisation of the [Ribbon](the_dyalog_development_environment.md/#ribbon). Changes take effect when you click **OK** or **Apply**.

**Max number of rows** is a whole number from 0 to 9. The ribbon has fewer rows if no group has that many items, or if the window is wide enough to show every item in more columns. If all groups are shown as icons, it has at most four. The first items of each group, as many as there are rows, stay visible longest when the window gets narrower. With 0 rows, the ribbon has only the names of the groups, and a click on a name shows its items.

The text below it lists the groups and their items:

```
Sets
  Union      ∪      Unique
  Intersect  ∩      _
  Without    ~      _
  _          ≠      Uniq mask
Func[tion Application]
  _  ⍨  Const/Commute
  _  /  Reduce
My phrases  ⌀
  _  {(+⌿⍵)÷≢⍵}  Average
  _  {⍵,'  '}  Pad
# This line is a comment
```

- A line that starts in the first column starts a group. It has the name of the group and, after two or more spaces, its icon. The icon stands for the group when there is no room for its items. Without an icon, the start of the first item is used. The part of the name in square brackets is left out when there is little room.
- An indented line is an item of the group. It has three parts, with two or more spaces between them: a label, the text to type when the item is clicked, and another label. `_` stands for a missing label. The text to type can itself have several spaces in a row.
- A line with `#` in the first column is a comment.

An item can be a glyph, a phrase or any other text. If you cannot type a glyph, copy it from the Session.

A line that does not follow these rules is reported and selected, and no changes are saved until it is corrected. **Reset** restores the default text and maximum number of rows.

!!!note
    If the ribbon is customised, then updates to its default content are ignored when updating the installed version of Ride.

### Trace/Edit Tab

Allows customisation of the size and position of floating **Trace/Edit** windows.

To change the size/position of floating **Trace/Edit** windows

1. Open the Trace/Edit tab.
2. Select the appropriate check boxes and set the variables as required:
    - Double click to edit

        Select this to open the Edit window when double-clicking within a word rather than selecting/highlighting the whole word.

    - Show toolbar in editor/trace windows

        Select this to display the toolbar in the Trace/Edit windows.

    - Floating windows
    
        Toggles whether new **Edit** and **Trace** windows are docked inside the Session or floating (undocked). The remaining fields on this tab are only relevant if windows are floating, that is, this option is selected.

    - Include filename in editor title

        Select this to include an object's associated filename in the caption at the top of the Edit window.

    - Single floating window
    
        Select this to display a single floating window with multiple tabs for different **Trace/Edit** windows. If this option is not selected, then multiple floating windows are displayed for individual **Trace/Edit** windows.

    - Remember previous window position
    
        Select this to open new floating windows in the positions that were occupied by previously-opened windows when they were closed. The location of the first floating window opened persists between sessions.

    - Size width and height
    
        Specifies the width and height of new **Trace/Edit** windows.

    - Posn x and y
    
        Specifies the x-y co-ordinates of the screen position for the top left corner of the first **Trace/Edit** window opened.

    - Offset x and y
    
        Specifies the x-y offsets for the top left corner of **Trace/Edit** windows opened relative to the previously-opened window. Only relevant if Single floating window is not selected.

    - Indent content when an editor is opened
		
        Select this to apply the indentation rules to the contents of an Edit window when it is opened.

    - Handle formatting through the interpreter

        Select this to use the interpreter to reformat code. This is useful to avoid formatting changes that could be detected by source code management systems when the Ride is used to maintain a body of code that is also edited directly using the interpreter.

    - Auto-indent `<number>` spaces

        Only relevant when Handle formatting through the interpreter is not selected. Select this and define the number of spaces by which each level of nested code should be indented relative to the previous level of indentation in the Edit window. If not selected, code in the Edit window will be left justified.

        - in methods:  `<number>`  spaces

            Only relevant when Handle formatting through the interpreter is not selected. Select this and define the number of spaces by which the contents of tradfns should be indented relative to the start/end `∇` glyphs.

    - Indent lines that contain only a comment

        Only relevant when Handle formatting through the interpreter is not selected. Select this to apply the appropriate indentation to lines that start with the `⍝` glyph. If this is not selected, then lines that start with the `⍝` glyph remain as positioned by the user.

  	- Saved Responses

		Allows saved option selections to be deleted.

		When using Link, options selected in dialog boxes are recorded in this tab. For example, saving file content opens a dialog box that offers options of fixing as code in the workspace, saving the file to disk, or discarding changes; the selected option for this file (or, optionally, all files with the same file extension) is recorded in this tab.

		---
		**To delete a previously-saved option selection for a file**

		1. Open the **Saved Responses** tab.
		2. Select the file for which you want to delete the saved option.
		3. Click **Delete**.
		4. Click **OK** to save your changes and close the **Preferences** dialog box, **Apply** to save your changes without closing the **Preferences** dialog box or **Cancel** to close the **Preferences** dialog box without saving your changes.

		---

1. Click **OK** to save your changes and close the **Preferences** dialog box, **Apply** to save your changes without closing the **Preferences** dialog box or **Cancel** to close the **Preferences** dialog box without saving your changes.

---

## Configuration Parameters

Some customisation can be performed using configuration parameters outside a Session. For details of other configuration parameters that can be set, and the syntax used to set them, see the Dyalog for <operating system> Installation and Configuration Guide specific to the operating system that you are using.

!!!warning
    Changes made to configuration parameters in the **dyalog.config** file only impact local interpreters (that is, interpreters that are configured by that file) and do not impact interpreters that the Ride can connect with on other machines.
























