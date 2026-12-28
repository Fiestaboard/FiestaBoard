# fiestaboard

## 11.0.0-alpha.21

### Major Changes

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`1cae61c`](https://github.com/Fiestaboard/FiestaBoard/commit/1cae61c97262e96b3a0d1d1b82101c438ca1722b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - BREAKING: 36 API routes that reached their 1 December 2026 sunset now answer 410 Gone. These are the internal routes `/api/v1` replaced (for example `PUT /api/plugins/{id}/config` → `PATCH /api/v1/plugins/{id}`, `GET /api/status` → `GET /api/v1/status`) and the plugin-specific helpers (`/api/baywheels/*`, `/api/muni/stops*`, `/api/stocks/*`, `/api/traffic/routes/*`, `/api/transit/cache/status`). A 410 names its replacement in the body and in a `Link: rel="successor-version"` header where one exists; the traffic helpers and `/api/transit/cache/status` have none. Where the replacement answers differently: plugin data is 200 with `available: false` where the old routes answered 400/503, `formatted_lines` becomes `lines`/`text`, and enabling, disabling or configuring a plugin is one `PATCH` with `enabled` and/or `config` that returns the full plugin. `GET /api/pages` is retained, deprecated, until a tvOS build that reads `/api/v1/pages` ships. See the v11 upgrade guide.

### Minor Changes

- [#2705](https://github.com/Fiestaboard/FiestaBoard/pull/2705) [`13c4586`](https://github.com/Fiestaboard/FiestaBoard/commit/13c458661709c0bd6b4d9c59d8ad26e002be6725) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Pixel canvas shapes can carry a `name` (a label for the editor) and `hidden: true` (kept off every board without touching `if`), and text shapes can `align` each line `left`, `center` or `right` against `x`. The page editor's preview (`POST /templates/render`) can also return each canvas's resolved shape geometry (`include_geometry`) and echo a client `request_seq`, which the upcoming on-board canvas editor uses.

- [#2706](https://github.com/Fiestaboard/FiestaBoard/pull/2706) [`3321cfd`](https://github.com/Fiestaboard/FiestaBoard/commit/3321cfdd38a169e02d82becdf59aa73cfb167826) Thanks [@jeffredodd](https://github.com/jeffredodd)! - On an LED board's Canvases surface the live board is now where canvases are placed: select a canvas on the board, drag it or its edges in whole cells (a top or left edge keeps the drawing where it is on the board), zoom in whole steps, and undo any canvas change with one history. On a phone the board, a short sheet of steppers and the canvas bar share the screen by rule, with Undo and Redo always on the board.

- [#2708](https://github.com/Fiestaboard/FiestaBoard/pull/2708) [`365085f`](https://github.com/Fiestaboard/FiestaBoard/commit/365085ff814ee4d37b5a50d6132a8d1e293bf12e) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor's pixel canvases: shapes are selected, moved and resized right on the live board, in whole pixels, on desktop and phone. A Layers list (hide, reorder, rename, duplicate, delete, add any shape) and a single-shape inspector replace the Shapes tab and its per-row editor; every number and colour field can be bound to a variable with ƒ, a bound field shows its value now and unbinds to it, and a drag that would change a bound value asks first. The shapes' JSON editor moves to the Source tab.

- [#2711](https://github.com/Fiestaboard/FiestaBoard/pull/2711) [`8374cd8`](https://github.com/Fiestaboard/FiestaBoard/commit/8374cd853774980f8bcaf6b51f5ee3514264252d) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Draw on an LED display's pixel canvases right on the board: the Canvases toolbar has Rectangle, Ellipse and Line (drag to draw, in whole pixels; Shift for a square or a circle; a click places a default) and a Text tool that places words and `{{variables}}` where they will show, drawn live in the board's LED font. A placed shape is one undo step; a text left empty is taken away. On a phone, typing keeps the board in view with a one-row text field, `{ }` for variables and Done; Shapes offers the three draw tools and Text arms the Text tool. A new canvas offers quick starts (Rectangle, Text, Variable, Brush).

- [#2712](https://github.com/Fiestaboard/FiestaBoard/pull/2712) [`01eff84`](https://github.com/Fiestaboard/FiestaBoard/commit/01eff840b1d7250c3958c335f1f35bbf162ec472) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Paint an LED display's pixel canvases right on the board: Brush (sizes 1–3), Eraser, Fill and Pick colour are in the Canvases toolbar, and a stroke shows at once and is one undo step. On a phone, Brush puts a row of colors under the board (never over it), one finger paints and two pan, a stroke that becomes a pinch paints nothing, and a loupe shows the pixel under your finger. From the keyboard, the arrows move a pixel cursor and Space paints. The separate drawing pad and its Draw tab are gone; Source is a section that opens in the canvas panel.

- [#2756](https://github.com/Fiestaboard/FiestaBoard/pull/2756) [`b0f13cd`](https://github.com/Fiestaboard/FiestaBoard/commit/b0f13cdac8d464b4780fe156f4ef0c14cc41dd37) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Added the BUSY Bar community display plugin to the Marketplace.

### Patch Changes

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`3dfeef0`](https://github.com/Fiestaboard/FiestaBoard/commit/3dfeef025f117d3275ec1a6f3474529093329010) Thanks [@jeffredodd](https://github.com/jeffredodd)! - When a request fails unexpectedly, the error now names what failed and gives a short reference to find in the log, instead of the raw internal error, which could include upstream addresses and API keys. The log entry redacts API keys and tokens in URLs. Template previews also log only a short, escaped excerpt of the template, at debug level.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`c452554`](https://github.com/Fiestaboard/FiestaBoard/commit/c4525540b986654f4ead16e5aee10ed9caa9a091) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A request body nested thousands of levels deep now gets a 422 instead of a 500 with a large traceback in the log, and 422 responses list only each field's location, message and type, so a rejected sign-in no longer echoes the submitted password.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`352190f`](https://github.com/Fiestaboard/FiestaBoard/commit/352190f5f801157266b2313f0db3e4d0be2b5cd7) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Displays, Home and Collections now agree on whether a display is online and never call a schedule's choice "showing now" without the display's own evidence; Integrations, Location, MQTT and AI provider settings keep unsaved edits (asking before you leave, surviving searches and slow saves), and Location no longer overwrites a location changed elsewhere without saying so; the Schedule week scrolls sideways with a pinned hour scale instead of squeezing names; and Collections is reachable from More on phones.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`4d9f1e6`](https://github.com/Fiestaboard/FiestaBoard/commit/4d9f1e6627c325e4f810477412bbd5485a86b11c) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Replace plugin demo pages atomically so failed saves preserve the existing demo.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`3d6ac52`](https://github.com/Fiestaboard/FiestaBoard/commit/3d6ac52f30264b7ea502ac8e00d2f84ef1da39ea) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Preserve settings and schedule defaults when persistence fails.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`d2c846c`](https://github.com/Fiestaboard/FiestaBoard/commit/d2c846c67854c8efb69a0ad7344715ec8d971276) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Keep pages, collections, and schedules unchanged when a save fails.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`e649106`](https://github.com/Fiestaboard/FiestaBoard/commit/e649106fc40d168111259daac838dc9eb0e5dff8) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The sign-in lockout (10 wrong passwords a minute per address) now holds when many attempts arrive at once; concurrent guesses could previously get far more than 10 tries.

- [#2750](https://github.com/Fiestaboard/FiestaBoard/pull/2750) [`533647a`](https://github.com/Fiestaboard/FiestaBoard/commit/533647a84ed89088ff4263cd4d9c7511e6ea2b82) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Restoring a backup now refuses a page, collection, schedule or panel that FiestaBoard cannot use (for example a page with an unknown type, a schedule starting at 99:99, or two records with the same id), naming the store, the entry and the reason, and changes nothing. Before, the restore succeeded and wrote the bad entry, where it stayed hidden or misbehaved. A backup exported by a newer version of FiestaBoard still restores: entries this version cannot read are kept unchanged and listed as warnings in the result (duplicate ids and invalid schedules are still refused). Valid backups from older versions, update rollback and returning from the beta are unaffected.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`6c72982`](https://github.com/Fiestaboard/FiestaBoard/commit/6c7298240a7441eb2f927e1248616b573352e4bc) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Pages and collections can no longer be created or renamed with a name made only of spaces, and names are saved without leading or trailing spaces.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`18a0ce1`](https://github.com/Fiestaboard/FiestaBoard/commit/18a0ce1d9c2888c1fa4409ed16c3a6607c58c9c7) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Saving boards now rejects a board whose type, name or output is malformed or not installed, and the board list in the v1 API no longer fails when an older saved board has a malformed name or type.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`11b9c48`](https://github.com/Fiestaboard/FiestaBoard/commit/11b9c482f57dcb576ff68bd3b4a93f89109cb012) Thanks [@jeffredodd](https://github.com/jeffredodd)! - On a phone, the tap that places text on a canvas no longer sometimes takes the focus away from the new text field, which dropped the keyboard as it came up.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`67447d3`](https://github.com/Fiestaboard/FiestaBoard/commit/67447d3b0fc5a9aee6d69de499db56f54738b37b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - FiestaBot now always asks before installing or updating plugins, restarting or updating FiestaBoard, disconnecting Wi-Fi, changing the update channel, update schedule or TV kiosk, recreating a plugin's demo page, or changing where a stored key is sent, whatever the approval mode. It only runs an approved action it actually paused on, and an approval lapses after 30 minutes or a restart. FiestaBot no longer installs plugins from a Git URL (use Integrations → Add from Git). A stored key never follows a new address: pointing a plugin, board, display or the MQTT broker somewhere new through FiestaBot or an MCP client is refused until you make the change in Settings with the key, and an AI provider moved to a new address is saved without its key. External MCP clients now see `install_plugin`, `update_plugin` and `update_all_plugins` as destructive, so they may ask before running them. With sign-in turned off, a configured API token now also protects the AI chat for other apps and websites; FiestaBot in the FiestaBoard web app keeps working.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`6a290cb`](https://github.com/Fiestaboard/FiestaBoard/commit/6a290cb7f130f6c8f370e4d3a4c6bc785e1e61ea) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Deleting a collection from its page no longer leaves its preview asking the hub about it (a 404 in the console).

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`36f5863`](https://github.com/Fiestaboard/FiestaBoard/commit/36f5863798dd3eaaf02a8e603c3b517d2b5d5534) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Collection durations read as "2 min 15 sec" instead of "135 sec".

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`65ee3b7`](https://github.com/Fiestaboard/FiestaBoard/commit/65ee3b77d43d9ebab2377f371ccc3a62bd58ddaf) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Collections now give a panel page's size as columns × rows ("Panel 29 × 12"), matching the Pages library and Home.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`55665f1`](https://github.com/Fiestaboard/FiestaBoard/commit/55665f103c2a194a0c789ac550f1a8267a34572d) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Compose now says when a line is wider than the board and waits for an up-to-date preview of what you typed before Show now, asks before discarding a typed message, and locks the message while it is being sent. Show now and Hold are available only once the hub has answered a fresh preview with a fit report for every line, so they wait briefly after each edit and stay unavailable while the preview cannot be drawn; before, a message could be sent without that check.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`e4fff00`](https://github.com/Fiestaboard/FiestaBoard/commit/e4fff003bc213e53798037c55f2ee1d67d2a7d0b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Compose now warns when a line is wider than the board (and holds Show now until it fits) and names characters the board can't show; the line count shows on phones too.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`7008f1a`](https://github.com/Fiestaboard/FiestaBoard/commit/7008f1abe6e13e17f32a961ba8c5f0367ab94cc4) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The Countdown plugin's timezone now defaults to the hub's timezone instead of America/Los_Angeles; leave it empty to follow the hub.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`27d36d6`](https://github.com/Fiestaboard/FiestaBoard/commit/27d36d6586bb41419ed6f1e25489e64721fcba16) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Deleting a board that does not exist (for example one already deleted) now answers 404 instead of 400.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`6b16306`](https://github.com/Fiestaboard/FiestaBoard/commit/6b1630672b200786de1552c2e08e7e331f0739b9) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Display settings now reject an unknown flap speed or animation mode with an error instead of quietly saving the default.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`1e33d2c`](https://github.com/Fiestaboard/FiestaBoard/commit/1e33d2c0ec2192db7503c0ca145eac66bcd3cc27) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Backup restore loads every store through its real loader before writing anything, so a backup with an unreadable settings section or a board of unknown type is refused with a clear message instead of breaking the install. Sections the build does not restore are listed in `ignored_sections`.

- [#2662](https://github.com/Fiestaboard/FiestaBoard/pull/2662) [`f157bc7`](https://github.com/Fiestaboard/FiestaBoard/commit/f157bc7de51739470bc92f2d4458ca762489c763) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Show now in the page editor asks only how long to show that page, and the editor then says the page is live on the display until the hold ends (with Stop in Shows on); a wrapped line that a line typed below it cuts short is now reported as a problem instead of silently losing its last rows.

- [#2649](https://github.com/Fiestaboard/FiestaBoard/pull/2649) [`3c9d90d`](https://github.com/Fiestaboard/FiestaBoard/commit/3c9d90d7ebec6d6d388d6c778535fe4cbe52b191) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor no longer shifts while it loads or while you work: each column is its own stack, "Template" heads its card, the toolbar hugs its tools with "All shortcuts" at the right, and at tablet width the template and preview sit side by side.

- [#2651](https://github.com/Fiestaboard/FiestaBoard/pull/2651) [`2849e9c`](https://github.com/Fiestaboard/FiestaBoard/commit/2849e9caf36de8e9f921486470e2819b9ee8b37a) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Page editor: the preview card's header is one row again, with Live, Sample and Missing beside a View menu that holds Preview at a time, Inspect, zoom (F, 1) and the ruler; big boards open at Fit without the zoom chips, minimap or cut chart; Sample and Inspect notes sit in a fixed line under the board; Esc leaves Inspect; Missing names a formula error as one; and Replay pressed before the preview loads now plays once it arrives.

- [#2655](https://github.com/Fiestaboard/FiestaBoard/pull/2655) [`58c2f49`](https://github.com/Fiestaboard/FiestaBoard/commit/58c2f49ef61dea254012fb48b00357727de3c293) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor's Explorer opens and closes from one button at the left of the toolbar that stays put; between 1024 and 1279 px the open Explorer closes on Esc or a click outside it, and a board preview at Fit is no longer an empty Tab stop.

- [#2652](https://github.com/Fiestaboard/FiestaBoard/pull/2652) [`86e91ca`](https://github.com/Fiestaboard/FiestaBoard/commit/86e91cae0effeec682b3345e15bc6e8a45efb769) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Page editor header: the meta line is the one place for the save state ("Unsaved changes", "Saving draft…", "Draft saved 2 min ago"), times say the day, Export always works and exports what you see, labels no longer change with the window width, a new page starts as "Untitled page", ⌘⇧S runs Show now / Save & update board, and editor toasts sit bottom-right.

- [#2657](https://github.com/Fiestaboard/FiestaBoard/pull/2657) [`989a915`](https://github.com/Fiestaboard/FiestaBoard/commit/989a91534bf2dc12f31628afba1f4925ec28f908) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor's Import from board… now works on saved pages too: it shows what the page's board is showing and asks before replacing the template, and one Undo brings the old rows back. Nothing is saved or shown until you save.

- [#2699](https://github.com/Fiestaboard/FiestaBoard/pull/2699) [`af2c784`](https://github.com/Fiestaboard/FiestaBoard/commit/af2c78443d1d3261753e2a03bc21f1d076122fd7) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Pixel canvases in the page editor: a new canvas starts in the first place that hides no text and, when it must cover some, one line says which and offers Flow around; selecting a canvas no longer puts the caret in its name; Ctrl+Z on the canvas form undoes the last stroke instead of the page's text; the touch canvas bar sits beside the navigation rail; the canvas's Name, a quiet Delete and the pad's worded tools follow the design.

- [#2658](https://github.com/Fiestaboard/FiestaBoard/pull/2658) [`b82ca58`](https://github.com/Fiestaboard/FiestaBoard/commit/b82ca589f7f7a6b143c4d1e94e6c242c9a2ca3a2) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Page editor on a phone: a live page's header keeps just Save & update board, with Save draft now in More and more room for the name; the save state under the name drops its time (the full one is in More). Opening a big page no longer pushes the Console down after the first paint.

- [#2654](https://github.com/Fiestaboard/FiestaBoard/pull/2654) [`611f9c8`](https://github.com/Fiestaboard/FiestaBoard/commit/611f9c8914f0324e09ac7693e2568bbbdc727fa5) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Page editor: a saved page's preview header now states its display as plain text. Its board colour is in View (and in More on a phone), another display's size is reached with Inspector › Shows on › "Make a copy sized for…", and the saved-page resize, its "Change board size?" confirm and its "no longer fits" warning are gone. The preview opens at Fit on every screen size, so a big board shows all its columns on a tablet or phone too.

- [#2650](https://github.com/Fiestaboard/FiestaBoard/pull/2650) [`f55701f`](https://github.com/Fiestaboard/FiestaBoard/commit/f55701faacf7dd0448ae4fd0314a3c52a80fc15b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Editor: the Creator IDE is quieter and more truthful. With no problems the console is one line, the timeline is one line, the status line says when a scheduled page shows next, the Explorer is a Parts outline on a single-display page, Page duration and Transition are inline menus staged until Save, and Shows on holds the display picker.

- [#2656](https://github.com/Fiestaboard/FiestaBoard/pull/2656) [`025f77e`](https://github.com/Fiestaboard/FiestaBoard/commit/025f77eb8fb6dec2ccb02ec6a48ab2346878a86d) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor's header names the board once and says "Scheduled on" a board when nothing shows the page yet; Sent and History times read like the save state ("3 min ago"); the shortcut list fits under the template on short screens; the tablet Problems tab drops its zero badge; and the header's button names use sentence case.

- [#2653](https://github.com/Fiestaboard/FiestaBoard/pull/2653) [`bb1f99f`](https://github.com/Fiestaboard/FiestaBoard/commit/bb1f99f90cd670de19589986f5c0793b1a289cb7) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Page editor: the template card has one header row ("Template", Rich | Plain and the line count together), and a click under the last row puts the caret at the end.

- [#2648](https://github.com/Fiestaboard/FiestaBoard/pull/2648) [`dc1e205`](https://github.com/Fiestaboard/FiestaBoard/commit/dc1e205f006b0a6885df503bb23679757c2a8836) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Page editor: the template card header now shows the line count and the caret position, rows past the board are tinted and counted, row-band labels stay on one line, ⌘/ and ⌘E open the shortcut list and insert a formula, toolbar tooltips name their shortcuts, "Formatting" is now "Spacing", and a new formula's button reads "Insert formula" with Esc returning to the template.

- [#2661](https://github.com/Fiestaboard/FiestaBoard/pull/2661) [`1b904f7`](https://github.com/Fiestaboard/FiestaBoard/commit/1b904f79354ef1ba467f503ef42c237c365984bc) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Page editor: tablets get the same Code / Builder formula editor as desktop, in a sheet that keeps the board in view, with the same Insert formula / Update formula words everywhere.

- [#2660](https://github.com/Fiestaboard/FiestaBoard/pull/2660) [`54f84d5`](https://github.com/Fiestaboard/FiestaBoard/commit/54f84d51d804a85108fbc01fc6010afacdf93ea3) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Page editor template: a new page's prompt sits on row 1 and the first click starts there, Enter fills the board's blank rows instead of adding one past it, long rows wrap inside the template instead of scrolling the other rows away, the card header keeps the caret when space is tight, and row bands mark only rows with data, named for the data.

- [#2659](https://github.com/Fiestaboard/FiestaBoard/pull/2659) [`5ca3304`](https://github.com/Fiestaboard/FiestaBoard/commit/5ca330462005c44c0590304e3e0e9f061fa8caee) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor no longer loses text silently when a wrapped line runs past the board's last row: it is now a problem in the card, the Console and the problem count, the Wrap fix is disabled with the reason when there are no rows left for it, and the "Saved to Pages" toast no longer covers the editor's header buttons.

- [#2710](https://github.com/Fiestaboard/FiestaBoard/pull/2710) [`81fdc2d`](https://github.com/Fiestaboard/FiestaBoard/commit/81fdc2d6d9d32dde561d9b947491396e135e4732) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor uses @fiestaboard/ui 8.17.0-alpha.8: LED text keeps plain spaces and the board's own rows ("Row 13 is the last row on the board"), and a text colour picked with nothing selected waits for what you type next and is shown pressed — in the tablet tools too, with a hint saying which text it colours.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`9f5f303`](https://github.com/Fiestaboard/FiestaBoard/commit/9f5f303d87339da3db5035ab5da2b6ec2cc7e567) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Keep forced output-write mode isolated across overlapping writers.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`def0147`](https://github.com/Fiestaboard/FiestaBoard/commit/def0147b11504efab1836b04915dfb6f9de9d3c4) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Roll back general configuration updates when durable writes fail.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`fb5a932`](https://github.com/Fiestaboard/FiestaBoard/commit/fb5a93252f969333465ede96adc7bed44a410e1a) Thanks [@jeffredodd](https://github.com/jeffredodd)! - General settings now reject an unknown time zone, output target or date format, a refresh interval outside 10 seconds to a day, and oversized names and welcome messages; pages reject oversized display type and transition values. Settings saved before this change keep loading.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`1d486d3`](https://github.com/Fiestaboard/FiestaBoard/commit/1d486d3120a206d4acf1ca0fe88676283f4d85fe) Thanks [@jeffredodd](https://github.com/jeffredodd)! - An integration's settings pane now has a visible on/off switch, and the Integrations "…" menu closes when you move to another page.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`e95f7de`](https://github.com/Fiestaboard/FiestaBoard/commit/e95f7de375e9c6814d2b70e7a7506f27d65e2c9b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Turning an integration on or off now confirms it by its display name in your language ("Countdown turned off"), not its id.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`bba5296`](https://github.com/Fiestaboard/FiestaBoard/commit/bba529693ef58d3c78690bad98ea322fe58a3d9c) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Ignore retired output-device poll replies and keep one failed recovery from blocking other boards.

- [#2704](https://github.com/Fiestaboard/FiestaBoard/pull/2704) [`23160b8`](https://github.com/Fiestaboard/FiestaBoard/commit/23160b873af204ae8c43846673b4d5d02b5f4df2) Thanks [@jeffredodd](https://github.com/jeffredodd)! - An LED display's preview no longer scrambles through its flip on every keystroke in the page editor: edits snap, and Replay plays the display's own transition (Displays › Transition). Home and a display's own page play that transition on a real change while board animations are on; thumbnails and dialog previews snap.

- [#2757](https://github.com/Fiestaboard/FiestaBoard/pull/2757) [`3b9fbca`](https://github.com/Fiestaboard/FiestaBoard/commit/3b9fbca388f4c48991ebc441dbbb74a8df9a948b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - On a white Vestaboard, the page editor's colour tiles, colour and spacing pickers and drawing swatches now show white and black the way the board does. How a display draws its colours now comes from its device model, so previews everywhere follow the board's own plugin.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`b0bcab3`](https://github.com/Fiestaboard/FiestaBoard/commit/b0bcab3533ea54f5b429402a22e5e499e53d8fbd) Thanks [@jeffredodd](https://github.com/jeffredodd)! - MQTT settings now reject a broker port outside 1–65535 and an external URL that is not an http:// or https:// address; values saved before this change keep loading.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`87a5592`](https://github.com/Fiestaboard/FiestaBoard/commit/87a559296e02b93080ba1a860cc14a13c1082f47) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Run network diagnostics off the API event loop without changing process-wide socket timeouts.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`2d99c27`](https://github.com/Fiestaboard/FiestaBoard/commit/2d99c27a35cdd87522c153f4a7976a313d6e8a59) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Every page, script, service worker and manifest the web UI serves now carries the security headers (X-Content-Type-Options, X-Frame-Options with a matching CSP `frame-ancestors`, Referrer-Policy and Permissions-Policy), so the UI can no longer be framed by another site; nginx also stops advertising its version and drops the obsolete X-XSS-Protection header. If you frame the UI from another origin, such as a Home Assistant Webpage card pointing straight at port 4420 or a panel viewer inside another dashboard, the frame now stays blank: allow that page with `FIESTABOARD_FRAME_ANCESTORS` (or opt out with `FIESTABOARD_X_FRAME_OPTIONS=OFF`), as described in the production deployment guide.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`8797efe`](https://github.com/Fiestaboard/FiestaBoard/commit/8797efe076561814eef47baa2d97e5cd79205872) Thanks [@jeffredodd](https://github.com/jeffredodd)! - With sign-in off, the web UI no longer asks for signed-in TVs on load and every minute (each a 401 in the console).

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`268437a`](https://github.com/Fiestaboard/FiestaBoard/commit/268437af3378021a39b6cc3f5ecbe955bd2f4ea8) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A display that can't be reached no longer shows "Connected" because its output got an answer from a vendor's cloud service (such as the Pixoo's Divoom lookup): only answers from the device's own address count as contact.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`b261522`](https://github.com/Fiestaboard/FiestaBoard/commit/b2615222be37dedae7adb6d54cd2aecb33928425) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Deleting a page that a schedule, a display's default for gaps or a collection still uses now says so in the confirm, with Delete disabled, instead of failing after you confirm.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`e360b33`](https://github.com/Fiestaboard/FiestaBoard/commit/e360b338edea2fd5b9786ffa5c227bddd373997c) Thanks [@jeffredodd](https://github.com/jeffredodd)! - When the Pages library can't load, it no longer shows "0 pages", and it mentions keeping your search only when one is active.

- [#2751](https://github.com/Fiestaboard/FiestaBoard/pull/2751) [`d7b7f7b`](https://github.com/Fiestaboard/FiestaBoard/commit/d7b7f7b9492ed05c1df8a9d695a5eda193d7c7cd) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Sending a permanent message to a board that is showing a timed message now ends the timed message: the board no longer paints the old timed page back over your message a few seconds later, and the board's status stops reporting the old timed message.

- [#2754](https://github.com/Fiestaboard/FiestaBoard/pull/2754) [`18a87e3`](https://github.com/Fiestaboard/FiestaBoard/commit/18a87e38d5f5a0a106af48ed969c15e9cbc786c7) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Home's Change page dialog now offers a retry when saved pages or collections cannot load, instead of saying none fit the display.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`77e891a`](https://github.com/Fiestaboard/FiestaBoard/commit/77e891a52e4eb8d73d3c8312f893c5c1a483f340) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Finding a device now searches the network of the address already typed into its Device address field when FiestaBoard can't tell your network from the browser, instead of searching only its own container network.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`ac88a10`](https://github.com/Fiestaboard/FiestaBoard/commit/ac88a10db287a4cde89a5155094c02e19d31b632) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Persist plugin configuration before publishing runtime updates.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`77bee8d`](https://github.com/Fiestaboard/FiestaBoard/commit/77bee8dda7fa1075dbb62e0b934c32e7faae8505) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Improve plugin configuration masking and preserve existing values when saving masked settings.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`c179ae4`](https://github.com/Fiestaboard/FiestaBoard/commit/c179ae47ce51d870839e6b5b2c715ebd55691d44) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Publish discovered plugins only after restoring saved configuration successfully.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`37f527d`](https://github.com/Fiestaboard/FiestaBoard/commit/37f527d70b324f40ef3ebc5766f317ee09ec5cdf) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Invalidate in-flight plugin fetch results after configuration and lifecycle changes.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`fad6d45`](https://github.com/Fiestaboard/FiestaBoard/commit/fad6d45c231b254f1569dd08f8e93c8f91c0e520) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Persist new plugin instances atomically before publishing them.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`b9f1152`](https://github.com/Fiestaboard/FiestaBoard/commit/b9f1152bb65e27b948c1c68cda9c82d133c071d2) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Persist plugin instance deletion before removing runtime state.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`a07e547`](https://github.com/Fiestaboard/FiestaBoard/commit/a07e5476dbacff3d8c0f10dad36a5cc8f528bd94) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Persist plugin enable and disable changes before changing runtime state.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`2943607`](https://github.com/Fiestaboard/FiestaBoard/commit/2943607e8231e177d428db87b5db91864893437a) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A community plugin's own page now shows the same "Community" badge as its Marketplace card.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`95083cf`](https://github.com/Fiestaboard/FiestaBoard/commit/95083cfd82a5050a3eece7e915257daf2c3ff512) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Ensure each retired plugin instance is cleaned up only once during reload.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`9c1d3c0`](https://github.com/Fiestaboard/FiestaBoard/commit/9c1d3c0afac535008d5f19012e0cfcbf92ecda28) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Load current plugin source after rapid updates instead of stale bytecode.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`511d206`](https://github.com/Fiestaboard/FiestaBoard/commit/511d2062b801da9fa9305babf2cc06e99139e855) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A plugin whose uninstall could not finish cleaning up its files can be reinstalled and uninstalled again; the leftover files are removed automatically.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`b1d2a45`](https://github.com/Fiestaboard/FiestaBoard/commit/b1d2a45f29c1fda1939ed504b0856cb0c18ff008) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Make plugin uninstall transactional and preserve cleanup ownership.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`b6381f0`](https://github.com/Fiestaboard/FiestaBoard/commit/b6381f0d3f91eaa8922f3cbf0e5ef50215740aed) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Serialize plugin source updates across the complete update operation.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`983894e`](https://github.com/Fiestaboard/FiestaBoard/commit/983894edebcb1fff47e7cfbd2f9f0a2a85762ba5) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Keep AI provider header values and manifest-declared plugin secrets private in settings responses, assistant exports and phone backups, while saving and testing with masked values keeps working.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`18045fd`](https://github.com/Fiestaboard/FiestaBoard/commit/18045fdbbc694625bdcd3bb010ff72a6a3e27641) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The time zone pickers (setup, Settings and the Countdown plugin) list only real IANA zones; seven city names that showed "UTC-NaN:NaN" and that the hub refuses are gone, and setup says so when it has to fall back to UTC. A refused save now reads as words instead of raw JSON, with the field marked: MQTT port, host and external URL, the time zone (which goes back to the saved one), and a display's name (a blank name is stopped before saving). A display that was added without a connection test reads "Not connected yet" instead of a green "Connected", and "Offline" once it stops answering. After a restart that set unreadable data aside, Home and the setup wizard say which files were kept, where, and how to restore a backup. On phones an offline display's status row no longer touches the screen edge; Compose's warnings meet AA contrast in the light theme; a refused backup restore stays on screen until dismissed; and the Silence Schedule refuses a page that does not exist.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`3ec626e`](https://github.com/Fiestaboard/FiestaBoard/commit/3ec626e2cecf82fa59d410a745e1f51aa50d425b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The Docker image now installs its Python packages from a hashed lock (`requirements.txt`, compiled from `requirements.in`), so every build of a release gets exactly the same package versions. The published API reference also lists enum values in a stable order.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`e4d038f`](https://github.com/Fiestaboard/FiestaBoard/commit/e4d038fa34ea329b107eb88e19707a25bd1a2b22) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Start up instead of crash-looping when config.json, settings.json, pages.json, collections.json, schedules.json or panels.json is corrupt. The bad file is moved aside as `*.corrupt-<time>`, and the newest valid snapshot (pre-restore or pre-update) or the defaults are used. `GET /health` lists the quarantined stores in `quarantined_stores`.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`43d2f1a`](https://github.com/Fiestaboard/FiestaBoard/commit/43d2f1ab5874ce948017c1cbe8efbf190b4dd314) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Keep legacy collection data recoverable when migration cannot be saved.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`4ec4f0c`](https://github.com/Fiestaboard/FiestaBoard/commit/4ec4f0c7cd29fbcb2da2950f4839dcb0de838c1d) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Recover original data after a backup restore fails partway through.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`d201eaa`](https://github.com/Fiestaboard/FiestaBoard/commit/d201eaa53b5d8fd443e49177b492f305d0646eed) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Apply edited collection rotation intervals without waiting for an obsolete deadline.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`be77df0`](https://github.com/Fiestaboard/FiestaBoard/commit/be77df0d903d9a71d7c9cd972bdbb9647fffe850) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The API now checks the hostname and browser origin of every request. By default it only logs requests from undeclared addresses, at most once an hour each, with the setting that would allow them; boards reached by a machine name such as `raspberrypi.local` will see these warnings until that name is added to `FIESTABOARD_ALLOWED_HOSTS`. Set `FIESTABOARD_REQUEST_ADDRESS_POLICY=enforce` to refuse such requests.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`0014a27`](https://github.com/Fiestaboard/FiestaBoard/commit/0014a27fe152fc45325942196a8df6106458526d) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A schedule entry or gap that fills the whole day now reads "All day" in every view, and an open-ended entry ends at 12:00 AM in Week as it does in List.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`54964fa`](https://github.com/Fiestaboard/FiestaBoard/commit/54964fadb743df109d020423260932b14adb4579) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Schedule asks before discarding unsaved edits and keeps the editor open if you cancel a deletion or it fails. “Move or resize entries” follows the week shown in the header, rejects moves to another day and leaves the end time unset when you move the start of an open-ended entry. Schedule blocks one-tap overlap repair in the workspace until display information is available. For entries that use the default display, the repair request omits the display ID. On an install with no displays, Schedule saves to the default display as before; if the display list cannot be read, it says so instead of "still loading".

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`e4c79fa`](https://github.com/Fiestaboard/FiestaBoard/commit/e4c79fac92d4becc7604594a8bbcc81c66eafb42) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A schedule entry that ends at 11:59 PM now runs through midnight, so an entry from 12:00 AM to 11:59 PM no longer leaves the board on the default page for the last minute of every night, and the board no longer schedules a change at 11:59 PM.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`c0215aa`](https://github.com/Fiestaboard/FiestaBoard/commit/c0215aa86b5101559a18bf156c8cd06bd2916738) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The Schedule's default page for gaps now lists only pages and collections that fit the selected display.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`bbcd781`](https://github.com/Fiestaboard/FiestaBoard/commit/bbcd781f0fc6e0fc35a3d5b56bd1dd7ed583c6eb) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A sunrise/sunset entry with no location now shows one notice on Schedule, not two, and an empty schedule with no default page says "No default page is set for gaps."

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`d474bc5`](https://github.com/Fiestaboard/FiestaBoard/commit/d474bc57c4d0e82eac353ee195b0b80b8e81bbe7) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Sunrise and sunset schedule entries are now marked in List, Day and Week, and without a location they say so ("Sunrise (needs a location) · using 09:00") instead of showing the fallback as today's time.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`31c38bc`](https://github.com/Fiestaboard/FiestaBoard/commit/31c38bc1c15ec48d587f63a598ca5400a4fa9e45) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Schedule entries can no longer point at a page or collection that does not exist, and sunrise/sunset offsets are limited to 12 hours either way.

- [#2749](https://github.com/Fiestaboard/FiestaBoard/pull/2749) [`bc43acd`](https://github.com/Fiestaboard/FiestaBoard/commit/bc43acd14269ffa1359ceb886516434817821b16) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The Schedule page no longer says "No schedules created yet" when your primary board has entries stored under its board id (for example, entries created through the API or by an older version). Those entries always ran on the board; now they also appear in the list, and the page's gap and overlap checks include them.

- [#2748](https://github.com/Fiestaboard/FiestaBoard/pull/2748) [`af9aaa0`](https://github.com/Fiestaboard/FiestaBoard/commit/af9aaa02b7fa894b54b5112f2daed1870d5c0381) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Show now… no longer resets while it refreshes the display's status: your choice stays put, and sending waits until the fresh status arrives (or offers Try again if it could not be read).

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`516f940`](https://github.com/Fiestaboard/FiestaBoard/commit/516f940ac08a147798aacf744c02882de0ee8db2) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Quiet hours now report their end on the configured minute: a window ending at 7:00 AM no longer shows "until 6:59 AM".

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`59e6c73`](https://github.com/Fiestaboard/FiestaBoard/commit/59e6c738b607f42d5f6ca4f5aee41813af1d0564) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Skip collection members that do not fit the board when sending pinned content immediately.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`7676949`](https://github.com/Fiestaboard/FiestaBoard/commit/76769492a1de05c8f21b8a98e4f1a5a06d00a712) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Resolve sunrise and sunset schedules when civil twilight is unavailable.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`a4f8c63`](https://github.com/Fiestaboard/FiestaBoard/commit/a4f8c631cf6f7edf5fa19d4c2bc53f986230ce0f) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The "Up next" card heading no longer carries its label twice for screen readers and copy ("Up nextUp next · …").

- [#2647](https://github.com/Fiestaboard/FiestaBoard/pull/2647) [`3696dba`](https://github.com/Fiestaboard/FiestaBoard/commit/3696dba7c21ed7495007afc02f00436d0ecfc8df) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Once the page editor has loaded where a page shows, it keeps previewing and checking the page as that display while you edit, so it no longer switches to another display as the page's scheduled time windows start and end.

- [#2645](https://github.com/Fiestaboard/FiestaBoard/pull/2645) [`07b49e6`](https://github.com/Fiestaboard/FiestaBoard/commit/07b49e662b0fa2ecc9cc1f1703056340fab3e82b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor and its Creator IDE now speak for the page's own display instead of the sidebar's current board: a page previews as a display that shows it (live now, else scheduled) when it fits several, and the Timeline label, the Transition row's "Uses/Overrides <display>'s default", the Make a copy "This display" marker, History's restore note and the board-width checks all name that display, so a Den TV page no longer says "Kitchen". Mirror to board and Show now also send to that display by default (pick another in the live-output menu to change it).

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`5634c4e`](https://github.com/Fiestaboard/FiestaBoard/commit/5634c4e1fedcf2e0476dcf13ddfcd8bfe35b100b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A FiestaPanel board no longer gets stuck "out of sync" on the page it showed before after you change its page. `GET /v1/boards/{id}` now resolves the page the way the display engine does: Schedule Mode beats a page pinned before it was turned on, and a running timed message reports `source: "override"`. A new board with no active page now defaults only to a page that fits its size, never a page it cannot show.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`162ce16`](https://github.com/Fiestaboard/FiestaBoard/commit/162ce16a105f25fd5336f883b8cfe7733912a30b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Dependencies patched past open security advisories: React Router 8.5.5, Vite 8.3.8, axios, ws, follow-redirects, cross-spawn, parse5, joi, terser and semver in the web UI, and katex, re2js and semver in the docs tooling.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`d723607`](https://github.com/Fiestaboard/FiestaBoard/commit/d7236078caab64b4d0ffe616db5cb68046744f2f) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The setup wizard, Collections rules, schedule form, display catalog, pause tooltip, update-check card and integration toasts are now translated in all 13 languages instead of showing English; German consistently uses "Sie" and "Displays", and Portuguese is consistently Brazilian.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`d1704ec`](https://github.com/Fiestaboard/FiestaBoard/commit/d1704ec71fd979ad2827773bd01b71886a7c147a) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A display's Playback tab offers Board State Refresh only when its output can read the board back (picking the local or network interval its output declares), and the LED transition preview is named by its whole message instead of a clipped slice.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`caac30d`](https://github.com/Fiestaboard/FiestaBoard/commit/caac30d6188e924296ffccc15fba74b009b1c23c) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A hub name is capped at 80 characters in the setup wizard and Settings, each with a visible character count, and a long name no longer overflows the Settings list's "Hub · …" label (it ends in an ellipsis, whole in its tooltip).

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`3e35304`](https://github.com/Fiestaboard/FiestaBoard/commit/3e353048d00e59863b5d34e33686784d39df4fed) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Creating the first account, mismatched passwords now move focus to the confirmation field (marked invalid and described by the error) instead of the username, and the setup wizard says why Get started is off when the hub name is only spaces.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`73e19b6`](https://github.com/Fiestaboard/FiestaBoard/commit/73e19b6d3c3caccc01e9fca78e9459886201cd0f) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Renaming a display or changing its transition now confirms the autosave with a toast; Settings no longer saves an empty hub name (matching the wizard); a sign-in page reached because the session expired says "You were signed out"; and a backup file that is not JSON gets a plain, translated message that stays until dismissed.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`8b23edc`](https://github.com/Fiestaboard/FiestaBoard/commit/8b23edc2fff40259718bd5dd055b5bfc5c81cd17) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The sidebar's display switcher no longer reads a green "Online" under a selected display marked as needing a look; the Displays list shows output names (never raw ids or a dangling "·") while outputs load; and the rail's account menu keeps the last signed-in name while sign-in status loads instead of flashing "More".

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`99973e0`](https://github.com/Fiestaboard/FiestaBoard/commit/99973e062e6c5e0e3030fa9befbf3aa09b2002e5) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Reject malformed backup stores before changing any live files.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`a313e32`](https://github.com/Fiestaboard/FiestaBoard/commit/a313e3275fb4adc9896c735d795c9dce003a2b5f) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Accessibility fixes from a WCAG 2.2 AA audit of the web app: every screen now names itself in the browser tab, focus no longer drops to the top of the page after saving a Collection, finishing setup or saving a composed message as a page, "Skip to content" is the first stop on a phone and moves focus into the page, phone headings no longer skip a level, the Installed search announces how many integrations match, and Install buttons, menu shortcuts and the time zone field have clearer accessible names.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`88cf962`](https://github.com/Fiestaboard/FiestaBoard/commit/88cf962b200e90f96699436782214e9945a94cb0) Thanks [@jeffredodd](https://github.com/jeffredodd)! - When adding a display, a setting the display refuses (such as a brightness above its maximum) is now explained in your language on that setting, and the message goes away once you change it, instead of raw validation text in an alert.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`d07f8ae`](https://github.com/Fiestaboard/FiestaBoard/commit/d07f8aeafcbf21e1e92a70dbf96afd94e9f72536) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A fresh install goes straight to creating the first account without a burst of refused requests in the browser console, and display connection settings (with their API key fields) now sit in a form, so the browser stops warning about them.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`56e7a2c`](https://github.com/Fiestaboard/FiestaBoard/commit/56e7a2c96c61eadb43f9b3caa7d5fe200aa997a2) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Home no longer runs the board's loading animation forever when the board can't be read: it says so, offers Try again, and checks the board less often while it stays unreachable.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`182f7fc`](https://github.com/Fiestaboard/FiestaBoard/commit/182f7fcfdbdc10e9d99972c1638912005d38a630) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A sign-in lockout and a wrong current password are explained in your language instead of the server's English message.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`a8dbd11`](https://github.com/Fiestaboard/FiestaBoard/commit/a8dbd114adedbd64e34ea2f73cdfbb2bd0485607) Thanks [@jeffredodd](https://github.com/jeffredodd)! - After saving the MQTT settings, the form shows what you saved straight away instead of the old values until a reload.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`690f4a2`](https://github.com/Fiestaboard/FiestaBoard/commit/690f4a2089efddabf9363221ba1f12b836da2e09) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A failed write (such as a refused backup import) is sent once, not retried automatically and sent twice.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`88272bf`](https://github.com/Fiestaboard/FiestaBoard/commit/88272bfdd825a81e9acbf9cd3ab118e94d3c3060) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Clearing an optional text setting (such as a Pixoo's MAC address) no longer sends an empty value the server refuses, so the display can be saved.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`0febdc9`](https://github.com/Fiestaboard/FiestaBoard/commit/0febdc9c120629e23304cf0e65a95921a8d206f9) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Resetting a password or approving a TV sign-in while signed out no longer bounces you to the sign-in page after half a minute, wiping the code you were typing.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`b2549e1`](https://github.com/Fiestaboard/FiestaBoard/commit/b2549e1faf0ce5da203921d682e94459112213f9) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Displays → Add a display can add a Vestaboard without a passing connection test once you tick "Skip the connection test", as the setup wizard and plugin displays already allow.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`48f77c4`](https://github.com/Fiestaboard/FiestaBoard/commit/48f77c41bdd421c0d233414f490fa8f3340d2bfb) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The Windows install script (`scripts/install.ps1`) now runs in Windows PowerShell 5.1 and uses the right project folder, and the setup guides give PowerShell commands for Windows.

- [#2745](https://github.com/Fiestaboard/FiestaBoard/pull/2745) [`a715445`](https://github.com/Fiestaboard/FiestaBoard/commit/a715445e4989010c00862368cb9cc26ac78155bd) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The setup wizard no longer gets stuck when the browser reports a time zone the hub does not recognise: it saves UTC instead, which you can change later in Settings.

## 11.0.0-alpha.20

### Patch Changes

- [#2640](https://github.com/Fiestaboard/FiestaBoard/pull/2640) [`0b58b0f`](https://github.com/Fiestaboard/FiestaBoard/commit/0b58b0fc4b7d07179b35180eb9181348ead82bb0) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Picks up FiestaUI 8.17.0-alpha.7: in the tablet band (768–1023) the rail now sits 8px from the window edge with a 16px gutter beside it, and page headers stay 24px from the top. The close button on wide dialogs sits 24px from the top, the scrim behind dialogs, alerts and sheets now dims the scrollbar gutter too, and the toast close button is 16px.

## 11.0.0-alpha.19

### Patch Changes

- [#2637](https://github.com/Fiestaboard/FiestaBoard/pull/2637) [`68f769b`](https://github.com/Fiestaboard/FiestaBoard/commit/68f769b83c8c8d95f270d71792128c45c25d1c9a) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Picks up the latest FiestaUI kit: phone list rows are 60px tall with the kit's own chevron, the tab bar reserves 84px, and Esc from a template toolbar picker returns the caret through the kit itself.

## 11.0.0-alpha.18

### Patch Changes

- [#2601](https://github.com/Fiestaboard/FiestaBoard/pull/2601) [`cc6ea3a`](https://github.com/Fiestaboard/FiestaBoard/commit/cc6ea3a88341b1db67550e3da6f3ab569ed95dcb) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Account settings drop the separate "Signed in" card (the username sits under the Account title), and the Signed-in devices heading carries "Sign out other devices…" and "Connect a phone" on its right, with icons in the legend.

- [#2597](https://github.com/Fiestaboard/FiestaBoard/pull/2597) [`a2f5b53`](https://github.com/Fiestaboard/FiestaBoard/commit/a2f5b53e02d07f575a2ea03bef520a79ac979cc2) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Schedule follows the design more closely: weeks start on Monday, hours read "6 AM", the week view has one toolbar row, and on a phone five day chips move with the chosen day under an "Add entry" button. The page now sits on the shared flat page grammar, like the other pages.

- [#2606](https://github.com/Fiestaboard/FiestaBoard/pull/2606) [`3835f03`](https://github.com/Fiestaboard/FiestaBoard/commit/3835f0382f25509f4a2fe001114c2a7c59855074) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The setup wizard's Back is a quiet text button, as designed.

## 11.0.0-alpha.17

### Patch Changes

- [#2604](https://github.com/Fiestaboard/FiestaBoard/pull/2604) [`0f5c22c`](https://github.com/Fiestaboard/FiestaBoard/commit/0f5c22c966cf63ed7ad640b3b1f06063e42493e1) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The sign-in, reset and activation cards are 398px wide as designed, and Sign in is 40px tall (44 on a phone).

## 11.0.0-alpha.16

### Patch Changes

- [#2634](https://github.com/Fiestaboard/FiestaBoard/pull/2634) [`19ccbdf`](https://github.com/Fiestaboard/FiestaBoard/commit/19ccbdfb5aadf041f07242f131c58661739f81e4) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Every page now uses the flat page layout with the same spacing: no rounded card around Pages, Collections, Displays or Staff Picks, the title on the same left edge as the content, and one consistent gap under the header (12, 16 or 20 px by screen width), matching the designs.

## 11.0.0-alpha.15

### Minor Changes

- [#2625](https://github.com/Fiestaboard/FiestaBoard/pull/2625) [`c040e44`](https://github.com/Fiestaboard/FiestaBoard/commit/c040e44e5b43285e7b2d6c86251a2d4d258a7fbb) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Settings › Accessibility now has a "Motion and reading" card for this browser: Reduce motion (follows your device, and adds to the hub-wide setting), Read board changes aloud on Home, Larger touch targets, and High-contrast board text.

### Patch Changes

- [#2608](https://github.com/Fiestaboard/FiestaBoard/pull/2608) [`a43bc04`](https://github.com/Fiestaboard/FiestaBoard/commit/a43bc043fbb65ced25530ff1234848becf07ef77) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Pages library cards follow the design: the board fills the top of the card, with the name, a Now showing badge, the display and board size, and when the page was edited and is scheduled underneath; wide screens show three cards per row.

- [#2600](https://github.com/Fiestaboard/FiestaBoard/pull/2600) [`cb7dde0`](https://github.com/Fiestaboard/FiestaBoard/commit/cb7dde0c95ccaba02957132bd2f06263bcf9a3f8) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Collections: cards show the first page's board across the top, the mode as an outline chip beside the name, and when the Schedule runs the Collection. The editor's "Now in this Collection" panel says how long the current page shows and what comes next, and a lifted page row keeps its card surface.

- [#2594](https://github.com/Fiestaboard/FiestaBoard/pull/2594) [`bd72dd8`](https://github.com/Fiestaboard/FiestaBoard/commit/bd72dd89398a7afddd9011e9c5219c069375b48f) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Home with no display yet says "Nothing to show on yet", names the running hub, notes that pages can still be made, and keeps the display switcher reading "No displays yet".

## 11.0.0-alpha.14

### Minor Changes

- [#2627](https://github.com/Fiestaboard/FiestaBoard/pull/2627) [`a9b3b27`](https://github.com/Fiestaboard/FiestaBoard/commit/a9b3b27e837cbd392f938252bb840638fde18467) Thanks [@jeffredodd](https://github.com/jeffredodd)! - An integration's settings now follow the Integrations design: the sample board carries a "Sample page using this integration" caption, settings groups sit under mono section labels (Account, Settings, a manifest's own sections) with switches at the end of their rows, the variables a plugin unlocks show as chips, and an outline "Use in a page…" button offers a new page or the plugin's demo page in place of the old Demo Page box.

- [#2630](https://github.com/Fiestaboard/FiestaBoard/pull/2630) [`8e4919c`](https://github.com/Fiestaboard/FiestaBoard/commit/8e4919cd860a4a830df891e66dfca356364ecaa9) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The selected integration's panel on the Integrations page is titled with its status as a badge (Configured, Setup Required, …) and drops its tab strip, switch and version chips; the version, the Enabled switch, README, variables and live values, and the integration's other actions are in the page's "Integration options" menu while it is open.

## 11.0.0-alpha.13

### Minor Changes

- [#2624](https://github.com/Fiestaboard/FiestaBoard/pull/2624) [`e943dbf`](https://github.com/Fiestaboard/FiestaBoard/commit/e943dbf73a7beedc1e2637d8746a96073dddbe10) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Settings › Appearance now has a Boards card with "Animate tile flips" and "Show the color strip on Home" (a strip of the six board colours under the Now showing board, remembered per browser); the other motion settings move to a Motion details panel.

### Patch Changes

- [#2629](https://github.com/Fiestaboard/FiestaBoard/pull/2629) [`3466ab1`](https://github.com/Fiestaboard/FiestaBoard/commit/3466ab1493bdd806a9f0c3302e1bb0315365b871) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Variable chips outside the page editor leave the value off through the kit's own optional value (FiestaUI 8.17.0-alpha.5) instead of hiding an empty segment.

- [#2613](https://github.com/Fiestaboard/FiestaBoard/pull/2613) [`4f0decd`](https://github.com/Fiestaboard/FiestaBoard/commit/4f0decd0c82402e14c0ba5fd58c6148a45c20647) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The rail matches 07a: Collections sits indented under Pages, a hairline separates the main destinations from Integrations and the rest, the collapse handle is a small tab that shows on hover or keyboard focus, and every rail row gets the same visible focus ring. On phones, opening More lights only More and dims the header too. (FiestaUI 8.17.0-alpha.5.)

- [#2589](https://github.com/Fiestaboard/FiestaBoard/pull/2589) [`8a013fb`](https://github.com/Fiestaboard/FiestaBoard/commit/8a013fb176e9e5d332b76b307691f2f499d4be44) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The account menu, About dialog, toasts, Language field and skip link match the design: Theme on one row, Help & Docs in the menu, the wider About dialog, toasts at the top right with a close button, a full-width Language select reading "English (US)", and "Skip to content".

- [#2582](https://github.com/Fiestaboard/FiestaBoard/pull/2582) [`d9b7c7f`](https://github.com/Fiestaboard/FiestaBoard/commit/d9b7c7f5b090616c5af7738abd6aeb2e567ef85d) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor's preview marks where a too-long line is cut, says which integrations are switched off when a page shows ??? for them (with a link to Integrations), and Sample mode now fills in a switched-off integration's example values. `GET /v1/variables` lists installed-but-off integrations with their examples in a new `disabled_plugins` field. A line with `{{fill_space}}` (or another fill) is no longer reported as too long: a fill only takes the room the rest of the row leaves.

- [#2583](https://github.com/Fiestaboard/FiestaBoard/pull/2583) [`aff2665`](https://github.com/Fiestaboard/FiestaBoard/commit/aff2665c382c07111bd4c54e5908dddba32cd022) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor keeps your unsaved edits to a saved page as a draft on the hub and brings them back when you return ("Draft restored · Discard"); the live page changes only when you press Save. The desktop header gains a mono meta line (type and size, display, live and save state), 40 px buttons and no Transition or Delete icons beside the title (Delete is in the Inspector's Page tab), and the leave dialog names the page and the lines you changed.

- [#2607](https://github.com/Fiestaboard/FiestaBoard/pull/2607) [`6f4ede6`](https://github.com/Fiestaboard/FiestaBoard/commit/6f4ede6371e37a8920959bfd6b55459bb852c679) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The desktop formula panel and Inspect follow the design more closely: Code and Builder are tabs, the formula panel has a 2 px formula-blue frame with Cancel and Update formula on the right, code and line numbers share the mono font, and "Line N produces" uses the smaller heading. The template tints the line being edited or inspected. Inspect's outline of the clicked tile and its rows now shows on the preview instead of hiding behind the board, the Inspect pane has a 2 px amber frame, and its steps keep each expression on one line.

- [#2607](https://github.com/Fiestaboard/FiestaBoard/pull/2607) [`6f4ede6`](https://github.com/Fiestaboard/FiestaBoard/commit/6f4ede6371e37a8920959bfd6b55459bb852c679) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The phone Formula sheet follows the design: it is titled Formula, the expression sits in one box with its live result ("→ NICE", "weather.temp is 72 now · 4 of 22 columns"), functions are grouped under category chips with each signature over its description, and one full-width "Insert formula" or "Update formula" button confirms. Opening it from the toolbar no longer puts a "new formula" chip into the page or marks it Unsaved before you confirm.

- [#2609](https://github.com/Fiestaboard/FiestaBoard/pull/2609) [`16a496a`](https://github.com/Fiestaboard/FiestaBoard/commit/16a496a179223fcec089843302d0ba9106f01801) Thanks [@jeffredodd](https://github.com/jeffredodd)! - In the page editor console, the Problems, Warnings and Sent tabs share the width, and a formula problem is titled by its error ("#REF · Row 2") with the reason beside it. The editor timeline's week now runs Monday to Sunday.

- [#2588](https://github.com/Fiestaboard/FiestaBoard/pull/2588) [`04c76b1`](https://github.com/Fiestaboard/FiestaBoard/commit/04c76b1834a77e4f44760acf4a8c1d11913a1a14) Thanks [@jeffredodd](https://github.com/jeffredodd)! - On a phone, tapping a formula chip in the page editor opens the Formula sheet for it again, so an existing formula can be edited or inspected. The tap's own click no longer closes the sheet the moment it opens.

- [#2591](https://github.com/Fiestaboard/FiestaBoard/pull/2591) [`a6c37d6`](https://github.com/Fiestaboard/FiestaBoard/commit/a6c37d6b27a6323a0807d34b7242d1c27852242e) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Variable chips in the template editor match formula chips: the same 22 px atom with a `{}` glyph and, in the page editor, the value the preview sees ("= 62"). Formula and variable chips show their source as written instead of in capitals. A missing variable reads ??? as it does on the board.

- [#2603](https://github.com/Fiestaboard/FiestaBoard/pull/2603) [`6629cec`](https://github.com/Fiestaboard/FiestaBoard/commit/6629cecfe666bd54dba6559adc2c9ceae8709e1a) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A Pages library card's ··· menu follows the design: the page's name, Edit (E), Change Page… to show it now, Add to Schedule, Duplicate (⌘D / Ctrl+D), Export share string, and Pause or Resume the current display. On touch it keeps Delete page… instead of Pause; on a desktop pages are deleted from the editor.

- [#2595](https://github.com/Fiestaboard/FiestaBoard/pull/2595) [`aa9f67c`](https://github.com/Fiestaboard/FiestaBoard/commit/aa9f67c52f3c304b2dba6dd10e3eeeefb9f32988) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The Pages library header and toolbar follow the design: a grid icon and new subtitle, a "Search pages" field with an in-field clear button and no standing help text, a text Grid / List switch shared with Collections, an outline Import button, and sort options with parallel wording that fill the row on a phone.

- [#2587](https://github.com/Fiestaboard/FiestaBoard/pull/2587) [`b8793ee`](https://github.com/Fiestaboard/FiestaBoard/commit/b8793ee5ba6207e0ad59d1c4f12ca87b115378ca) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Compose a message matches its design: the 560 px dialog with a plain message field and a preview that hugs the board, and on a phone a shorter sheet with no display picker and Show now above the fold.

- [#2596](https://github.com/Fiestaboard/FiestaBoard/pull/2596) [`0bd4352`](https://github.com/Fiestaboard/FiestaBoard/commit/0bd43524292c1d0268645a3dedcb0b501ea73edb) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A display's page puts Pause and Change Page… in its header with a size, connection and address line under the name, and the Displays list's detail pane has Change Page… in its header.

- [#2596](https://github.com/Fiestaboard/FiestaBoard/pull/2596) [`0bd4352`](https://github.com/Fiestaboard/FiestaBoard/commit/0bd43524292c1d0268645a3dedcb0b501ea73edb) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A display's Playback tab uses its design's card titles and Silence Schedule wording, without icons in the titles or a colon after "Default page for gaps".

- [#2599](https://github.com/Fiestaboard/FiestaBoard/pull/2599) [`a938af0`](https://github.com/Fiestaboard/FiestaBoard/commit/a938af041fedcca5ce16862aaa1af58d2a837d7a) Thanks [@jeffredodd](https://github.com/jeffredodd)! - At medium width, Home's board hugs its bezel (or fills it when it nearly fits) instead of sitting in a full-width black slab.

- [#2598](https://github.com/Fiestaboard/FiestaBoard/pull/2598) [`d8a0009`](https://github.com/Fiestaboard/FiestaBoard/commit/d8a00092b0eb01351084d8580c6e6c0211f88834) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Home's Now showing card uses 40 px action buttons on wider screens and, on a desktop, names the hub after the display's type and size.

- [#2590](https://github.com/Fiestaboard/FiestaBoard/pull/2590) [`4c1bf0b`](https://github.com/Fiestaboard/FiestaBoard/commit/4c1bf0bc6f7ffdeb879339838d31b4c1c78d0fd7) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The Integrations list sits on the page without a card, with Check for updates under a "…" button, plain "Installed · n" tabs, a compact search, and inset rows led by a status dot.

- [#2590](https://github.com/Fiestaboard/FiestaBoard/pull/2590) [`4c1bf0b`](https://github.com/Fiestaboard/FiestaBoard/commit/4c1bf0bc6f7ffdeb879339838d31b4c1c78d0fd7) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Settings sections read at the design's scale: a smaller section title with the hub under it, compact card titles without icons, and index rows inset in their card without dividers.

## 11.0.0-alpha.12

### Patch Changes

- [#2605](https://github.com/Fiestaboard/FiestaBoard/pull/2605) [`0635c39`](https://github.com/Fiestaboard/FiestaBoard/commit/0635c397a603aac2ad2dff3eebb8b4422e09c559) Thanks [@jeffredodd](https://github.com/jeffredodd)! - When FiestaBot creates a page on a slow device or with a large Pages list, it now always ends on the saved page: if the new editor opens late, the assistant waits for it before typing, so it no longer stops at a "Discard unsaved changes?" dialog.

- [#2579](https://github.com/Fiestaboard/FiestaBoard/pull/2579) [`f567c73`](https://github.com/Fiestaboard/FiestaBoard/commit/f567c733835eeec8399a6b9d7d56c4b32d5fa8d9) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor's preview card is calmer: its header is one row, the target, board size and board colour sit behind the header's "Kitchen · Flagship 22 × 6" meta instead of a third board picker and a separate size row, and edits update the board instantly. A new Replay button plays the split-flap animation on demand.

- [#2581](https://github.com/Fiestaboard/FiestaBoard/pull/2581) [`3b043f9`](https://github.com/Fiestaboard/FiestaBoard/commit/3b043f9b4fb3b6288ce604b86fa4ee96512e5b1a) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The desktop page editor gets the window: the nav collapses to the icon rail while you edit (your own choice comes back when you leave, and a toggle made in the editor becomes your choice), the Explorer can be hidden, starts closed for single Flagship and Note pages, and now shows only the open page's boards, parts and snippets instead of a list of every page, and the page name always keeps room beside the header actions.

- [#2584](https://github.com/Fiestaboard/FiestaBoard/pull/2584) [`10e5a13`](https://github.com/Fiestaboard/FiestaBoard/commit/10e5a133e197b3ab9dbde6102f9dcd0dbf05205c) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The desktop page editor is one workspace: the Explorer, the template with its Console and Timeline, and the preview with its Inspector sit in three columns under a header and toolbar that stay put while you scroll; a new page has the same layout as a saved one, so the first save moves nothing; and Tab goes column by column.

- [#2576](https://github.com/Fiestaboard/FiestaBoard/pull/2576) [`12a4352`](https://github.com/Fiestaboard/FiestaBoard/commit/12a4352561c21f6b98fd64d8a2cdcdc625aad669) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Home lands a display's board at once on a display switch, and Compose's preview no longer flaps from blank as you type; the display switcher shows each display's type, size and page; the schedule entry sheet on a phone is the short form with Save in view; switching release channel confirms with a destructive button.

- [#2568](https://github.com/Fiestaboard/FiestaBoard/pull/2568) [`8b9c0e4`](https://github.com/Fiestaboard/FiestaBoard/commit/8b9c0e4e742a2cb7e5ea753e2215e82bc6d226d2) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Displays on a phone follow 07d: no card around the section, the list titled "Displays" with Add display beside it, a display page with one "‹ Displays" link over its name and the board edge to edge, causes no longer cut short, and an unknown display reads "Display not found" with Back to Displays and Add a display.

- [#2564](https://github.com/Fiestaboard/FiestaBoard/pull/2564) [`0153d0e`](https://github.com/Fiestaboard/FiestaBoard/commit/0153d0e329c8f6a27b1560e1d8bec6e9b171fd63) Thanks [@jeffredodd](https://github.com/jeffredodd)! - An unknown URL shows a "Page not found" page inside the app shell with a way Home; the app opts into FiestaUI's touch layer so default-sized controls reach 44 px on a phone; Change Page no longer opens the phone keyboard over its list; and the board's scroll hint always reads "swipe" on a touch screen.

- [#2573](https://github.com/Fiestaboard/FiestaBoard/pull/2573) [`db7f641`](https://github.com/Fiestaboard/FiestaBoard/commit/db7f6419ec59861bf3a72e9171990cc531db0b67) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The editor preview on desktop shows a whole Flagship board instead of its first 13 columns, and "Now in this Collection" fits the board to the card instead of cropping it on phones. A new Collection opens on its name and says what Create still needs, and Add page shows each page's size and stays open for several picks. Rule reordering gives touch instructions on touch screens, and a rule's whole expression is readable.

- [#2577](https://github.com/Fiestaboard/FiestaBoard/pull/2577) [`71c87ee`](https://github.com/Fiestaboard/FiestaBoard/commit/71c87ee8ac8aa3b18d5a3020621062e5fb4df9f8) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor measures what the board draws: a colour tile from the rich editor is one column (a 22-tile art row no longer reports "66 of 22 · 44 cut off"), blank padding rows on a smaller board no longer trip the line limit, and an overflow is reported once — one card for every cut line, no repeated banner or status.

- [#2580](https://github.com/Fiestaboard/FiestaBoard/pull/2580) [`4e28410`](https://github.com/Fiestaboard/FiestaBoard/commit/4e2841088d0bf20a2ea2732c6d128dc1605b9752) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The rich template behaves like a text field: multi-line text pasted from another app lands on consecutive rows, copying no longer carries invisible zero-width spaces, Esc from a toolbar picker puts the caret back, the template card shows a focus ring, long rows stay inside the card, and Undo starts disabled on an untouched page.

- [#2592](https://github.com/Fiestaboard/FiestaBoard/pull/2592) [`c25427d`](https://github.com/Fiestaboard/FiestaBoard/commit/c25427df35dccb78b9c0b4c208841546f73263a9) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Pages library cards, list rows and collection cards draw the same three-stop focus ring as every other control, with no white band in dark mode, and list rows use a 1 px border like the grid cards.

- [#2593](https://github.com/Fiestaboard/FiestaBoard/pull/2593) [`6e6a1ed`](https://github.com/Fiestaboard/FiestaBoard/commit/6e6a1ed0d560c0818294aec1453509dda203b9f8) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Variable Collections: each rule row now picks its page from a menu in the row and shows whether the rule is true right now, the Default row says what is showing, and Re-check interval and Pages in Collection open as proper sections.

- [#2585](https://github.com/Fiestaboard/FiestaBoard/pull/2585) [`d94ff42`](https://github.com/Fiestaboard/FiestaBoard/commit/d94ff42402513d827106e691d0e097651453a63d) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Compose a message opens with the caret in the message field, so typing no longer switches the "Show on" display.

## 11.0.0-alpha.11

### Patch Changes

- [#2560](https://github.com/Fiestaboard/FiestaBoard/pull/2560) [`9fdca30`](https://github.com/Fiestaboard/FiestaBoard/commit/9fdca30bcd9c9d852cae5f6780db1ec593a6d0d6) Thanks [@jeffredodd](https://github.com/jeffredodd)! - About FiestaBoard names the real release channel (Alpha preview no longer reads as Stable), shows this page's and the hub's versions and any waiting update, and opens as a bottom sheet on phones.

- [#2555](https://github.com/Fiestaboard/FiestaBoard/pull/2555) [`6d4156c`](https://github.com/Fiestaboard/FiestaBoard/commit/6d4156c2a2e108ae5783fe8465743100e50449e6) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Exporting a backup while the hub can't be reached now says so and keeps you in the app, an export error is reported instead of a false "download started", a hub that refuses the connection shows "Can't reach your hub" within seconds instead of 30 s of "Waiting to start…", and the backup and AI provider messages are translated.

- [#2566](https://github.com/Fiestaboard/FiestaBoard/pull/2566) [`c605e2b`](https://github.com/Fiestaboard/FiestaBoard/commit/c605e2b9845034e5edcfca234b613d7df2eb8a96) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Settings › System & backups now opens its Version card with the running version and whether it is up to date, shows version numbers as written (the running channel shows its own version instead of "Version unavailable"), no longer shows server setup instructions when channel switching is unavailable, and the leave-preview warning names the real Backup & Restore section.

- [#2556](https://github.com/Fiestaboard/FiestaBoard/pull/2556) [`307349e`](https://github.com/Fiestaboard/FiestaBoard/commit/307349e511e530193479cd6a6fc34c5ba0cf3e94) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Add a display: an address with a port is caught at the field instead of a raw server error and is never mistaken for a board already connected, keeping an already connected board reads "Go to <name>" and says nothing was added, and a new FiestaPanel keeps the name you typed instead of gaining " (Panel)".

- [#2569](https://github.com/Fiestaboard/FiestaBoard/pull/2569) [`7598431`](https://github.com/Fiestaboard/FiestaBoard/commit/75984313a75624cf913ae9446cc2caffb67ac2d2) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Setup and Add a display: each display choice shows one short line, so the choices and Continue fit a phone screen, and step 2 of Add a display is titled "Connect <display>" with a back arrow, "Step 2 of 2 · Only what this display needs" and a full-width Test connection on phones.

- [#2553](https://github.com/Fiestaboard/FiestaBoard/pull/2553) [`df25354`](https://github.com/Fiestaboard/FiestaBoard/commit/df253542e5e568e618477269b4a238c847b0416d) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Home, Compose and Change Page agree with the board: the preview catches up within seconds of Show now, the "Until <next Schedule change>" chip stays offered while an Override runs, display detail names the Override's page, Up next lists up to three changes, a Schedule gap reads in plain words, and the display switcher marks a display that needs a look. `GET /v1/boards/{board}` adds `schedule_next_change_at`, `schedule_next_page_id`, `upcoming_changes` and `override_page_id`.

- [#2559](https://github.com/Fiestaboard/FiestaBoard/pull/2559) [`7eda35e`](https://github.com/Fiestaboard/FiestaBoard/commit/7eda35efa66539e7d13a20f2205f34c2310bb6aa) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Phones follow the 07a frames more closely: Home leads with the whole board edge to edge and gives the page title its own line, Compose is a bottom sheet, the board's actions open as a sheet on touch, Back closes Change Page and Compose instead of leaving Home, focus scrolls clear of the bottom nav and header, and a landscape phone keeps the bottom nav.

- [#2570](https://github.com/Fiestaboard/FiestaBoard/pull/2570) [`30d9765`](https://github.com/Fiestaboard/FiestaBoard/commit/30d97652a93d4d0942e185d8ebf4805acbac2d6c) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Page editor fixes:
  - An unknown or deleted page shows "This page doesn't exist" with a way back.
  - Opening a formula on desktop scrolls its editor into view.
  - Builder no longer shows a hand-written formula as an empty recipe.
  - The phone discard sheet names the page and matches the design.
  - Delete and Page transition are labelled in the phone More sheet.
  - Opening or deleting a page no longer logs 404s.
  - The empty band under the preview settings is gone.

- [#2552](https://github.com/Fiestaboard/FiestaBoard/pull/2552) [`7182051`](https://github.com/Fiestaboard/FiestaBoard/commit/71820517551335a8c7eff4612370b61d6a4460f3) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Measure a formula by the value it renders to, so a line with a formula beside other text is no longer reported as cut off; the Problems list now holds the formula errors the board shows (`#DIV/0`, `#VALUE`) and drops a missing source that `IFERROR` handles, and the Data tab lists the data a formula reads.

- [#2561](https://github.com/Fiestaboard/FiestaBoard/pull/2561) [`553d0c2`](https://github.com/Fiestaboard/FiestaBoard/commit/553d0c29650c1d223e65020f679b4f6ca2001c17) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Phone formula editing uses the Formula sheet. It has an Inspect button, and the caret goes back into the template after Done or Cancel. A space typed before a chip is stored as a plain space, lowercase that the board shows in capitals no longer gives one warning per letter, and the Variables picker no longer brings up the keyboard on touch screens.

- [#2574](https://github.com/Fiestaboard/FiestaBoard/pull/2574) [`ef59287`](https://github.com/Fiestaboard/FiestaBoard/commit/ef59287165954238db91373c6960a6c59d44bc3b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Creator IDE and library polish:
  - The console and timeline get half the width, so problems no longer wrap onto four lines.
  - Copying a page to another display shows its result in a sheet on phones, with one close control.
  - Library cards are named consistently, and list rows keep room for the page name.
  - The editor's small controls grow to 44px on touch screens.

- [#2567](https://github.com/Fiestaboard/FiestaBoard/pull/2567) [`924c2db`](https://github.com/Fiestaboard/FiestaBoard/commit/924c2db4452603b3db17b14984a1c7dce2337b94) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The Pages library can search page names and saved content and sort by name, created or updated date, keeping the display filter and preview caching (ported from alpha [#2408](https://github.com/Fiestaboard/FiestaBoard/issues/2408)). Each page card has a menu, opened from its ··· button, a right-click or a long-press, to edit the page, add it to the Schedule, duplicate it or delete it.

- [#2557](https://github.com/Fiestaboard/FiestaBoard/pull/2557) [`bc552b5`](https://github.com/Fiestaboard/FiestaBoard/commit/bc552b5d7caca670c223ff6c895d58ebc5a3177a) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor fills the screen as Figma draws it. On a phone the page name is readable on two lines, the preview stays docked under the header while you type, the line you are typing stays above the toolbar with the keyboard up, and the editor toolbar replaces the tab bar. A landscape phone gets the same full-screen editor, and on a tablet the toolbar no longer covers the rail. At every width the section's card header and breadcrumb no longer sit above the editor, whose own header has the way back to Pages.

- [#2563](https://github.com/Fiestaboard/FiestaBoard/pull/2563) [`84f41a4`](https://github.com/Fiestaboard/FiestaBoard/commit/84f41a48de7238f8bd19e7f6a503b026b98f1559) Thanks [@jeffredodd](https://github.com/jeffredodd)! - After a new page's first save the editor moves to the page's own URL, so a reload, a shared link and Back all find it. The Add to Home Screen offer no longer opens over the editor at the moment of saving; it waits until you leave the editor.

- [#2558](https://github.com/Fiestaboard/FiestaBoard/pull/2558) [`b48de05`](https://github.com/Fiestaboard/FiestaBoard/commit/b48de05d429db096feb87c11c75c29d610a1fe37) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Settings on a phone now opens with "‹ More" and a plain title. Its rows show their current values: account and signed-in device count, notifications on/off, theme, FiestaBot provider, and Wi-Fi network. Signed-in devices sit directly on the page and read times as "just now" or "yesterday, 9:12 PM". Browsers are named "Chrome on macOS", and password sign-ins from apps or scripts are no longer listed as older TV apps.

- [#2554](https://github.com/Fiestaboard/FiestaBoard/pull/2554) [`f394d89`](https://github.com/Fiestaboard/FiestaBoard/commit/f394d89aa360a76e84422330d3ac2e66fbf23415) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Sign-in now follows the 07e design: the hub address and status under the title, a password reveal, "Keep me signed in on this browser", and a forgotten-password line that links to the reset page. A wrong password is explained, cleared and focused, and the sign-in card no longer shows the "change this later" footnote.

- [#2562](https://github.com/Fiestaboard/FiestaBoard/pull/2562) [`75fbf74`](https://github.com/Fiestaboard/FiestaBoard/commit/75fbf74291538c44c277a586b837a32777e4c813) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Integration settings now point at the field the hub rejected (for example a refresh interval below the plugin's minimum) and say so beside Save instead of in a toast over it, ask before leaving with unsaved edits, name each list item and its remove button for screen readers, and show Save Changes in your language.

- [#2572](https://github.com/Fiestaboard/FiestaBoard/pull/2572) [`a45a0c3`](https://github.com/Fiestaboard/FiestaBoard/commit/a45a0c35b13bdad03567e80af1a4ab280b98bddc) Thanks [@jeffredodd](https://github.com/jeffredodd)! - On a phone, the Integrations list now leads with its title and a full-width Installed · n / Marketplace switch, shows each integration's state as a coloured dot, and keeps Check for updates and Auto-update under the list. An integration's settings page drops its second Back link and keeps the demo-page text readable in long languages such as German.

- [#2520](https://github.com/Fiestaboard/FiestaBoard/pull/2520) [`67d8abc`](https://github.com/Fiestaboard/FiestaBoard/commit/67d8abcb3050a42a0836a87d663906e27c1d59bc) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Add CI bundle-size checks against measured published v11 alpha assets to catch unexpected web-code growth.

- [#2565](https://github.com/Fiestaboard/FiestaBoard/pull/2565) [`19dd0d7`](https://github.com/Fiestaboard/FiestaBoard/commit/19dd0d7cb9d8ae701e024dc1ce749791dcbd9c6e) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Schedule: the entry sheet now warns before you save when an entry overlaps another one, says which page the board actually shows during the overlap and offers a one-tap fix; saving an overlapping entry shows a warning instead of "Schedule created", and the conflicts list is translated, names both entries, uses your 12/24-hour setting and no longer hides schedule gaps.

- [#2571](https://github.com/Fiestaboard/FiestaBoard/pull/2571) [`e96e76b`](https://github.com/Fiestaboard/FiestaBoard/commit/e96e76b0c49ee430f3ebe611a86b0539c9793315) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Schedule on a phone: the title sits beside Add, one Schedule Mode row names the display, the day chips and agenda come next (week and "Which page at…" controls move below it), the Week grid is no longer offered, and the current entry or gap is marked "Now". Overnight entries read as their whole range (11:30 PM – 2:00 AM), the day ends at 12:00 AM instead of 11:59 PM, "Which page at…" no longer offers a quick moment that has passed, the entry sheet's subtitle names the display and its days, and the side sheet reaches the bottom of the screen in landscape.

- [#2575](https://github.com/Fiestaboard/FiestaBoard/pull/2575) [`8750829`](https://github.com/Fiestaboard/FiestaBoard/commit/87508295eddeb53760c743aeda058926e404d201) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A sheet or dialog reopened right after closing no longer closes itself again when the browser finishes taking back the old history entry.

## 11.0.0-alpha.10

### Minor Changes

- [#2542](https://github.com/Fiestaboard/FiestaBoard/pull/2542) [`26bb476`](https://github.com/Fiestaboard/FiestaBoard/commit/26bb476a3ead45bd9bf81594b9f23ec98649ad54) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor now helps with big boards and note arrays: a zoom control, column ruler, board overview and "where lines are cut" map for large displays, Go to row and column, movable row bands, Note focus with seam checks, a canvas tool rail with undo and a layers list, and per-line warnings when the hub finds a line wider than the board.

- [#2540](https://github.com/Fiestaboard/FiestaBoard/pull/2540) [`ad8c90d`](https://github.com/Fiestaboard/FiestaBoard/commit/ad8c90d42260dd901ce58a6315230567cba3ac58) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor becomes a Creator IDE on wide screens: an Explorer of pages and collections, a status row that says where the page is showing and whether your edits are a draft, Inspector tabs for Data, Logic, Page, Shows on and History, and a docked Problems / Warnings / Sent console with a week timeline. While a display shows the page you can Save draft or Save & update board, restore an earlier version into a draft, and make a copy sized for another display.

- [#2541](https://github.com/Fiestaboard/FiestaBoard/pull/2541) [`8fffb2b`](https://github.com/Fiestaboard/FiestaBoard/commit/8fffb2bfdb2ff8cdae60bad1bcde743e008c0ddb) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor's formulas now show their live values, open in a docked Code or Builder editor with autocomplete and recipes, and can be inspected step by step; the preview can also show sample data, missing data, or a chosen time.

### Patch Changes

- [#2546](https://github.com/Fiestaboard/FiestaBoard/pull/2546) [`7db3048`](https://github.com/Fiestaboard/FiestaBoard/commit/7db3048031e4beb24c0fa1ef10c86dc0f5a17495) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Undo after cancelling a timed message on one display now keeps working when another display changes in the meantime.

- [#2545](https://github.com/Fiestaboard/FiestaBoard/pull/2545) [`9f3e533`](https://github.com/Fiestaboard/FiestaBoard/commit/9f3e533472837492f3c44b9884aa58f33451e835) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The phone app now asks for a key again in a few more cases where saved settings change, and no longer asks for it when a display edit doesn't need it.

## 11.0.0-alpha.9

### Minor Changes

- [#2538](https://github.com/Fiestaboard/FiestaBoard/pull/2538) [`e54c7f3`](https://github.com/Fiestaboard/FiestaBoard/commit/e54c7f3f976df281a33e5ed0113abfb0b2e05ed5) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The phone app can add, change and remove displays and change display settings. If you move a display to a new address from the phone, you have to enter its key again.

- [#2537](https://github.com/Fiestaboard/FiestaBoard/pull/2537) [`addb149`](https://github.com/Fiestaboard/FiestaBoard/commit/addb149c6c35894d7312cb4c9b6e7524d86ed45d) Thanks [@jeffredodd](https://github.com/jeffredodd)! - FiestaBot works from the phone app. It can only do what the phone can do, and it always asks before sensitive actions, which also need your password re-entered.

## 11.0.0-alpha.8

### Minor Changes

- [#2501](https://github.com/Fiestaboard/FiestaBoard/pull/2501) [`0afe3c8`](https://github.com/Fiestaboard/FiestaBoard/commit/0afe3c8137a280f90eb590df50c948b5935d20d4) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Keep the editor preview visible while editing on touch devices, add responsive kit toolbars and mirroring controls, and save Pages in place before showing them on a display.
  
  Keep plain-text tools and undo history available for unknown displays, offer starter actions on empty pages, and preserve toolbar landmarks, editor focus and the preview when the visible viewport contracts.

- [#2536](https://github.com/Fiestaboard/FiestaBoard/pull/2536) [`5fd4b6b`](https://github.com/Fiestaboard/FiestaBoard/commit/5fd4b6bfb79c68a6a114f65084e85be04537f05a) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The phone app can change general settings and see Wi-Fi status. After you re-enter your password, it can also join or forget Wi-Fi networks, update or restart the hub, change AI providers, and export or restore backups. A phone's backup leaves out passwords and keys.

- [#2535](https://github.com/Fiestaboard/FiestaBoard/pull/2535) [`33be4a0`](https://github.com/Fiestaboard/FiestaBoard/commit/33be4a0a9f03572165f9acb13cfbc44ee5413ded) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The phone app can install plugins from the plugin list, update them and remove them after you re-enter your password. Installing from a Git URL stays in the web app.

- [#2534](https://github.com/Fiestaboard/FiestaBoard/pull/2534) [`823790a`](https://github.com/Fiestaboard/FiestaBoard/commit/823790ad684e0171c1511e417c6c76d00eafcfb0) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Phones can re-enter the account password to unlock sensitive actions for 10 minutes (step-up). The hub asks for it before those actions.

### Patch Changes

- [#2506](https://github.com/Fiestaboard/FiestaBoard/pull/2506) [`cd4cf4f`](https://github.com/Fiestaboard/FiestaBoard/commit/cd4cf4f147a5f7535682a3562be1131045f9a483) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Group integrations that need setup or reconnection, show settings beside the installed list on larger screens, and use compact marketplace results on phones.
  
  Open full integration details on phones, reconnect accounts, and browse settings, live variables and README documentation.

- [#2503](https://github.com/Fiestaboard/FiestaBoard/pull/2503) [`60b33e0`](https://github.com/Fiestaboard/FiestaBoard/commit/60b33e0937ab358ca79e38d2ebb9c0ed56f66494) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Unify Home's silence and out-of-sync banners, retain held messages, and clearly pause sends with a last-known preview when the hub is unreachable.

- [#2530](https://github.com/Fiestaboard/FiestaBoard/pull/2530) [`5e018c4`](https://github.com/Fiestaboard/FiestaBoard/commit/5e018c4534bc3075055e2ecd7b2e1a561c947e9b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The hub's mDNS record now carries its `.local` host name (and its name while sign-in is off) for the TV and phone apps; the phone pairing QR skips a bridged Podman or Docker container's own address whatever its range; and a failed duplicate-display check during a connection test now reads as "not checked" instead of "none found".

- [#2539](https://github.com/Fiestaboard/FiestaBoard/pull/2539) [`a341b0f`](https://github.com/Fiestaboard/FiestaBoard/commit/a341b0ff4aad4d3935bff83583051b935b2d6cb5) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Stop the docs link check from failing CI when a linked host returns a transient 502/503/504; broken links (404s) still fail.

- [#2527](https://github.com/Fiestaboard/FiestaBoard/pull/2527) [`69b0d8c`](https://github.com/Fiestaboard/FiestaBoard/commit/69b0d8c3a93c027d9ebecc40412e29e084939118) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Distinguish failed notification tests from skipped tests in every language and remove unused notification translations.

- [#2531](https://github.com/Fiestaboard/FiestaBoard/pull/2531) [`966bc2a`](https://github.com/Fiestaboard/FiestaBoard/commit/966bc2ad15ff6b42b711e560af75ea170d4c4d4a) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The display connection test now applies the same host checks as the Local API enablement step.

- [#2502](https://github.com/Fiestaboard/FiestaBoard/pull/2502) [`566125d`](https://github.com/Fiestaboard/FiestaBoard/commit/566125d84af677277ef9dac3a310e9d0dbc656cc) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Refresh Schedule with responsive day, list and week views and read-only previews of what a display will show at a chosen time.

- [#2507](https://github.com/Fiestaboard/FiestaBoard/pull/2507) [`c5a403f`](https://github.com/Fiestaboard/FiestaBoard/commit/c5a403f730fdb92be91fab48565a9f3242f8e6af) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Present Settings in individual responsive panels, clarify browser and hub preference scope, and add a FiestaBot section that explains currently supported behavior.

- [#2505](https://github.com/Fiestaboard/FiestaBoard/pull/2505) [`1307989`](https://github.com/Fiestaboard/FiestaBoard/commit/1307989f0b36dfc8b2fb1e9e1dc7e3d4ff3d51d8) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Add atomic, display and session scoped cancellation receipts for restoring a temporary override without replacing newer display changes or extending its original expiry.

- [#2499](https://github.com/Fiestaboard/FiestaBoard/pull/2499) [`e83731f`](https://github.com/Fiestaboard/FiestaBoard/commit/e83731f19c8a45f3e2425d96dd9507e58b11b3fd) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Group Displays by health and show the selected display’s preview, settings, playback and diagnostics beside the list on larger screens.

- [#2532](https://github.com/Fiestaboard/FiestaBoard/pull/2532) [`6098848`](https://github.com/Fiestaboard/FiestaBoard/commit/60988488396a4837ab919d5177e2d659d1b8b157) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Home explains why "Show again" is unavailable while a display is paused, quotes held messages with each language's quotation marks, and no longer starts the out-of-sync sentence with a stray space. Plural selection falls back to English rules instead of failing on an unknown language tag.

## 11.0.0-alpha.7

### Patch Changes

- [#2522](https://github.com/Fiestaboard/FiestaBoard/pull/2522) [`e5194ec`](https://github.com/Fiestaboard/FiestaBoard/commit/e5194ec28324e0b892203edec25ff879a378ea2b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Correct localized Collection rule counts and place the tablet preview immediately after the selection-mode chips.

## 11.0.0-alpha.6

### Minor Changes

- [#2524](https://github.com/Fiestaboard/FiestaBoard/pull/2524) [`b5cad79`](https://github.com/Fiestaboard/FiestaBoard/commit/b5cad79d2685cd940ab402a15638d205ed893e1a) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Add opt-in browser push settings, safe notification routing, sign-out cleanup and feature-detected app attention badges. Clearly distinguish account consent, browser permission and enrollment, and keep automatic alert categories unavailable until hub event sources are implemented.

### Patch Changes

- [#2498](https://github.com/Fiestaboard/FiestaBoard/pull/2498) [`2e072a2`](https://github.com/Fiestaboard/FiestaBoard/commit/2e072a22261c4d212f38a367a41939f5585230dc) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Restore Home's supporting pane with the hub's next change, other displays, and a Schedule Mode switch with Undo.

- [#2523](https://github.com/Fiestaboard/FiestaBoard/pull/2523) [`484854f`](https://github.com/Fiestaboard/FiestaBoard/commit/484854f9db581a696e2bb5dd87abc6021ba117f4) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Refresh the v11 preview guides to the published alpha.5 image and clarify built-in HTTPS and web push availability.

## 11.0.0-alpha.5

### Minor Changes

- [#2504](https://github.com/Fiestaboard/FiestaBoard/pull/2504) [`e779041`](https://github.com/Fiestaboard/FiestaBoard/commit/e779041f7ebd074cb57985413d7c3dcc062fb5f6) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Align first-run setup and display connection with the universal web design, add single-use phone QR pairing and phone/TV sign-out controls, and improve TV approval and password recovery.

### Patch Changes

- [#2517](https://github.com/Fiestaboard/FiestaBoard/pull/2517) [`ae12478`](https://github.com/Fiestaboard/FiestaBoard/commit/ae12478c10eb966327bbda7ca437f2f9de43e517) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Harden hub HTTPS startup with nginx configuration validation and Mozilla intermediate TLS 1.2 ciphers. Make generated public certificates mode 0644 while keeping private keys mode 0600.

- [#2504](https://github.com/Fiestaboard/FiestaBoard/pull/2504) [`e779041`](https://github.com/Fiestaboard/FiestaBoard/commit/e779041f7ebd074cb57985413d7c3dcc062fb5f6) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Match setup and TV approval spacing, display-picker layout, session surfaces, and phone sign-out sheets to the live web designs.

- [#2519](https://github.com/Fiestaboard/FiestaBoard/pull/2519) [`1a1bb61`](https://github.com/Fiestaboard/FiestaBoard/commit/1a1bb615f36d082d5898a1e6bddb21c357ffc897) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Document the v11 Alpha preview, release-channel availability, and 10.x upgrade and recovery procedures, including backup limits and sign-in consequences. Correct outdated update and rollback guidance.

## 11.0.0-alpha.4

### Minor Changes

- [#2500](https://github.com/Fiestaboard/FiestaBoard/pull/2500) [`0441ad7`](https://github.com/Fiestaboard/FiestaBoard/commit/0441ad75e0238d24b40f79cb3c580d23be566f9f) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Arrange the Collection editor with selection-mode chips, header actions, a saved-state preview, accessible rule menus and keyboard ordering.

- [#2509](https://github.com/Fiestaboard/FiestaBoard/pull/2509) [`67d7c40`](https://github.com/Fiestaboard/FiestaBoard/commit/67d7c4086f4fa548c2f376df625cf0a6e702045c) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Expose a versioned, ETag-cacheable catalog of built-in LED fonts and character sets at `GET /v1/render-assets` for native renderers, with recorded response fixtures and a native-client contract guide.

- [#2510](https://github.com/Fiestaboard/FiestaBoard/pull/2510) [`bfd7ff5`](https://github.com/Fiestaboard/FiestaBoard/commit/bfd7ff5362f0b52e7600682bd810b59d1f431883) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Add optional built-in HTTPS with persistent self-signed or operator-supplied certificates, preserving local HTTP and Home Assistant ingress.

- [#2514](https://github.com/Fiestaboard/FiestaBoard/pull/2514) [`a9bc76b`](https://github.com/Fiestaboard/FiestaBoard/commit/a9bc76bd69e4ccda9836358167c4b3b39dda46c5) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Add secure web push enrollment and delivery with persistent private VAPID keys,
  independent account/browser consent, bounded retries, expired subscription cleanup,
  and a rate-limited current-browser test. Expose an honest event-source capability
  list for the upcoming notification settings UI.

- [#2513](https://github.com/Fiestaboard/FiestaBoard/pull/2513) [`98c0acb`](https://github.com/Fiestaboard/FiestaBoard/commit/98c0acb25da7620dcc59a01d93bee9decb72fc93) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Add bounded formula execution traces and per-cell template source maps to render previews for web and native editor debugging.

### Patch Changes

- [#2508](https://github.com/Fiestaboard/FiestaBoard/pull/2508) [`85747d1`](https://github.com/Fiestaboard/FiestaBoard/commit/85747d1739aa32370bd0473191bcd9ee1573c18e) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Fix status polling at temporary-message expiry so each board's pending return to its schedule, saved page, or blank display is preserved for the display engine.

- [#2472](https://github.com/Fiestaboard/FiestaBoard/pull/2472) [`9101893`](https://github.com/Fiestaboard/FiestaBoard/commit/91018934a676b4d9b1ce7fee622ece1bd5f3d603) Thanks [@roblesi](https://github.com/roblesi)! - Docker Compose no longer fails with "env file .env not found" on a fresh install: the `.env` file is now optional, and an unset `FIESTAUPDATER_TOKEN` no longer prints a warning.

## 11.0.0-alpha.3

### Patch Changes

- [#2496](https://github.com/Fiestaboard/FiestaBoard/pull/2496) [`35adf28`](https://github.com/Fiestaboard/FiestaBoard/commit/35adf287ed9ade0d24cc099ad6e4944509f6a0a8) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Keep release-channel exploration separate from confirmation, show channel choices
  while cached version discovery loads, and translate the remaining chooser text.

## 11.0.0-alpha.2

### Minor Changes

- [#2493](https://github.com/Fiestaboard/FiestaBoard/pull/2493) [`3f0a6da`](https://github.com/Fiestaboard/FiestaBoard/commit/3f0a6da0d411f8c556dabad66ddc6011192daaf6) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Choose Stable, Beta, or the isolated FiestaBoard 11 Alpha preview from Settings, with available versions, explicit migration confirmation, and automatic recovery backups. Enable channel switching and isolated in-app updates on v11 previews.

### Patch Changes

- [#2494](https://github.com/Fiestaboard/FiestaBoard/pull/2494) [`8eb393b`](https://github.com/Fiestaboard/FiestaBoard/commit/8eb393b33946613895ab3d8f3efa11a896ff32c4) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Make the slow-plugin circuit-breaker regression deterministic under parallel test load while retaining late-data delivery and quarantine assertions.

## 11.0.0-alpha.1

### Minor Changes

- [#2477](https://github.com/Fiestaboard/FiestaBoard/pull/2477) [`8224f9e`](https://github.com/Fiestaboard/FiestaBoard/commit/8224f9e47f47aacb33de62f6e7bd3af1a39824cb) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Reorder the pages in a Collection by dragging the grip, from the keyboard (Space to lift, the arrow keys to move, Space to drop, Esc to cancel) or with Move up and Move down; every step is announced, and it works with touch.

- [#2478](https://github.com/Fiestaboard/FiestaBoard/pull/2478) [`e579d07`](https://github.com/Fiestaboard/FiestaBoard/commit/e579d0749324c8df2dee708dc44000ff4ca78ddf) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The page editor lists its keyboard shortcuts: press `?` (outside a text field), or use the new Shortcuts button or the "? All shortcuts" hint, to see Undo, Redo, Apply a formula, Close a picker and Leave draw mode, with ⌘ on a Mac and Ctrl elsewhere.

- [#2482](https://github.com/Fiestaboard/FiestaBoard/pull/2482) [`1317f01`](https://github.com/Fiestaboard/FiestaBoard/commit/1317f0131681282430e0356f6e52869a18ecccdb) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Board previews no longer shrink to fit: a board wider than its space keeps its real tiles and scrolls sideways inside its frame, with a fade on the side that has more board, snapping to each Note or column, a "Note 1 of 3" position readout, and ← → / Home / End keys. Fit (press F) is still there as an overview, and your choice lasts the session. Board sizes now read columns × rows ("45 × 3"). The editor shortcut list now includes these preview keys when the split-flap viewport is active. Home board actions sit in the card header so they remain clear of the preview size controls.

- [#2481](https://github.com/Fiestaboard/FiestaBoard/pull/2481) [`2b3311e`](https://github.com/Fiestaboard/FiestaBoard/commit/2b3311e57c7ea75bebdcabd436e86267184ea61f) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Home is rebuilt on the canonical design: one "Compose a message" button in the page header, a Now showing card with Change Page, and both verbs ending in the same duration step (15 min, 1 hr, until the Schedule's next change, until you cancel) and Show now. An Override shows its badge, a countdown and what happens next, with Cancel override and Undo; every display gets its own timed override; and the board has a context menu (right-click, Shift+F10, long-press or the ⋯ button) with Change Page, Compose, Edit page, Copy as text, Refresh and Pause. The old Force Set durations (5 and 30 minutes, and a custom 1–480 minutes) are gone, and Compose in Schedule Mode now holds a message for a set time by default (until the next Schedule change, or 1 hour) instead of until you cancel it.

- [#2480](https://github.com/Fiestaboard/FiestaBoard/pull/2480) [`46053fa`](https://github.com/Fiestaboard/FiestaBoard/commit/46053fa4ae9c3c5751d399d516fe8fc53eeae66f) Thanks [@jeffredodd](https://github.com/jeffredodd)! - New navigation: phones get a bottom tab bar (Home, Pages, Schedule, Displays, More) and tablets get the side rail from 768 px; Settings, Staff Picks and Help & Docs join the nav, Integrations shows a badge when one needs setting up, and Settings is now a list of sections (You, and Hub: Network, AI provider, System & backups, Language & time), each with its own address.

- [#2484](https://github.com/Fiestaboard/FiestaBoard/pull/2484) [`687b0e4`](https://github.com/Fiestaboard/FiestaBoard/commit/687b0e484699d0ddd12250606c758ba7c7c1694f) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Offer installation after a successful save or several sends, with a 30-day snooze. On secure origins that serve the public app shell, allow offline startup with a clearly labelled last-known board; sign-out clears that account’s local frames. Explain HTTPS requirements on insecure addresses and keep authenticated API responses out of the service-worker cache.
  
  Count the shared Home flow's successful timed Show now actions toward the install offer after stack integration.

- [#2479](https://github.com/Fiestaboard/FiestaBoard/pull/2479) [`cfc3b58`](https://github.com/Fiestaboard/FiestaBoard/commit/cfc3b5804b052c79b997b83e44987189779e7d30) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Home and each display's page now show one status banner with its fix: you're offline, can't reach your hub, a display offline (with when it was last connected), paused (Resume), Silence Schedule, or no TV showing a FiestaPanel. The display switcher shows the hub's address and whether it is online, remote or can't be reached.

### Patch Changes

- [#2491](https://github.com/Fiestaboard/FiestaBoard/pull/2491) [`79939b6`](https://github.com/Fiestaboard/FiestaBoard/commit/79939b61ed4848f763ce87f64e2b1e4a1cca1343) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Keep the full release test suite on secure browser origins while retaining plain HTTP PWA checks, and isolate panel migration tests from in-flight display polling between tests.

## 11.0.0-alpha.0

### Major Changes

- [#2445](https://github.com/Fiestaboard/FiestaBoard/pull/2445) [`1e1a4a2`](https://github.com/Fiestaboard/FiestaBoard/commit/1e1a4a25ead5d14fa6b5c92976ea0e55fdcd9138) Thanks [@jeffredodd](https://github.com/jeffredodd)! - FiestaBoard 11: the universal redesign. One design for the web app, TVs, phones and tablets, with a clearer layout, touch-friendly editing, and live board status on every screen.

### Minor Changes

- [#2456](https://github.com/Fiestaboard/FiestaBoard/pull/2456) [`2e23b3c`](https://github.com/Fiestaboard/FiestaBoard/commit/2e23b3ca97a00a98205aa736c0a10fcf98bbcd31) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Each display now says what it can draw — lowercase, colored text, highlights, color tiles, icons, any color, solid shapes and pixel drawings — along with its color model, LED text size and icon names, so editors can offer only the tools that display supports.

- [#2469](https://github.com/Fiestaboard/FiestaBoard/pull/2469) [`23bf754`](https://github.com/Fiestaboard/FiestaBoard/commit/23bf754944be6f0c893c2998eb648a9234b18c09) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The setup wizard can now tell when a display you are adding is already set up on this hub (the same address, cloud key or note-array token).

- [#2455](https://github.com/Fiestaboard/FiestaBoard/pull/2455) [`67f477d`](https://github.com/Fiestaboard/FiestaBoard/commit/67f477d18ca97665c37e9d8ab662a8f3ec97feb0) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Each display now reports its health: when the hub last reached it and how fast, when a frame last landed, and why the last attempt failed (a refused token, an unreachable board, a timeout, and so on).

- [#2432](https://github.com/Fiestaboard/FiestaBoard/pull/2432) [`c7ae9ec`](https://github.com/Fiestaboard/FiestaBoard/commit/c7ae9ec81d53cf0d9a354d4a7aa1e5c9a37e9c33) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The iOS and Android apps can now sign in with a scoped, revocable control token that reaches only the routes the phone apps need, never account, backup, system or install settings; the "TV sign-in" switch is now "Device sign-in" and covers TVs and phones.

- [#2449](https://github.com/Fiestaboard/FiestaBoard/pull/2449) [`b472f19`](https://github.com/Fiestaboard/FiestaBoard/commit/b472f196b79d1b1c00da99ae770715a6258a4d12) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Phones can pair with a one-time QR code from a signed-in browser, approve a TV's sign-in code, and return to the FiestaBoard app after connecting an integration's account.

- [#2452](https://github.com/Fiestaboard/FiestaBoard/pull/2452) [`33772d2`](https://github.com/Fiestaboard/FiestaBoard/commit/33772d26a0532c3920467c0cb81f1ba07eeb9ad6) Thanks [@jeffredodd](https://github.com/jeffredodd)! - `GET /v1/boards/{board}` now says when each display is next expected to change, why, and to which page when that can be known, so apps can show a countdown without re-implementing the schedule.

- [#2463](https://github.com/Fiestaboard/FiestaBoard/pull/2463) [`73dd91a`](https://github.com/Fiestaboard/FiestaBoard/commit/73dd91a1f52c34d925dc3a7a2705475c69985758) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Pages can have a draft that no board shows until you save it to the board, and keep their last 20 saved versions, including how a page looked before its first edit on this release: restore any of them into the draft from the page's history.

- [#2466](https://github.com/Fiestaboard/FiestaBoard/pull/2466) [`bb350b6`](https://github.com/Fiestaboard/FiestaBoard/commit/bb350b6c8ae83842f6a6eb0da23de17667d062dc) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Copy a page for another display at that display's size, with a report of what was cut, and organize pages with tags you can filter the library by. Tags can include emoji, joined ones too. In the API, pages gain an optional `tags` list (on `/v1` as well); a request whose `tags` isn't a list of tags is now rejected.

- [#2464](https://github.com/Fiestaboard/FiestaBoard/pull/2464) [`1d2a871`](https://github.com/Fiestaboard/FiestaBoard/commit/1d2a871263a67bd5bde9307ff5958e63da8d6cc8) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Each page now remembers what happened the last 20 times it was sent: shown on which display, refused while paused or during Silence, held for later, or failed and why. Repeats of the same thing, such as a display that keeps failing or a live page that lands every minute, show as one entry with a count and the last time, so they never push the rest out.

- [#2454](https://github.com/Fiestaboard/FiestaBoard/pull/2454) [`bfaf71b`](https://github.com/Fiestaboard/FiestaBoard/commit/bfaf71b1e7eec24b0663871e7d0eeb13b4e3220d) Thanks [@jeffredodd](https://github.com/jeffredodd)! - TV panel status now says when the display is next expected to change and why, so the TV apps can show "Schedule · next change 9:00 PM".

- [#2431](https://github.com/Fiestaboard/FiestaBoard/pull/2431) [`a29fe69`](https://github.com/Fiestaboard/FiestaBoard/commit/a29fe69fc643a2837ba3d9494b6bd2b4b058e6a5) Thanks [@jeffredodd](https://github.com/jeffredodd)! - `GET /panel/{id}` reports the board's status (override, silence, pause, schedule) so TV viewers can show a status chip.

- [#2470](https://github.com/Fiestaboard/FiestaBoard/pull/2470) [`b422f8e`](https://github.com/Fiestaboard/FiestaBoard/commit/b422f8ebe0899664f54d0cf93062521c79804301) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A lost password can now be reset without deleting your account: run `python -m src.auth.password_reset` inside the container for a one-time code, then choose a new password with it.

- [#2451](https://github.com/Fiestaboard/FiestaBoard/pull/2451) [`7c3332c`](https://github.com/Fiestaboard/FiestaBoard/commit/7c3332cf404e191636ec24f0f3b6ee1e177938e9) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Timed overrides now work per display: each display has its own override, with a start time, and a timed message can be sent to any display, not only the primary one.

- [#2450](https://github.com/Fiestaboard/FiestaBoard/pull/2450) [`3598591`](https://github.com/Fiestaboard/FiestaBoard/commit/3598591f1dac633c3b489d3f55eff13bd9349151) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The phone app can list the TVs signed in to your hub, see which ones it approved, and sign a TV out.

- [#2458](https://github.com/Fiestaboard/FiestaBoard/pull/2458) [`569ac75`](https://github.com/Fiestaboard/FiestaBoard/commit/569ac7593b08d8e88db0d94031a6152ef794d917) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The template preview can now explain itself: what each formula evaluated to (or why it failed), and for each line how many rows it wanted, how many fit on the board, and which line or board edge cut the rest off. Template checks also flag lines that fall past the board's last row.

- [#2460](https://github.com/Fiestaboard/FiestaBoard/pull/2460) [`c58d6ce`](https://github.com/Fiestaboard/FiestaBoard/commit/c58d6cee1d86f4125538823079e5f8d788eb7382) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The template preview can now show "what if": sample values for any variable, a data source treated as missing (so fallbacks can be checked), the board at another time of day, or the last data the hub fetched without waiting for a refresh. Previews never reach a real board.

- [#2462](https://github.com/Fiestaboard/FiestaBoard/pull/2462) [`119c0ce`](https://github.com/Fiestaboard/FiestaBoard/commit/119c0cee8fd566dc7dc4258fc6808d4cccd97074) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Schedules and collections can now be tested ahead of time: ask which page a display's schedule shows at any time of day, or which page a collection's rules would pick at a given time and with sample data, including a timeline of how its choice changes over the day. Rules that read the Date & Time plugin are answered for the time asked, and a timeline too costly to simulate in full says where it stopped.

- [#2467](https://github.com/Fiestaboard/FiestaBoard/pull/2467) [`23c5474`](https://github.com/Fiestaboard/FiestaBoard/commit/23c54741a2f9fcad374f98ede19b548f828c5064) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Signed-in devices now shows which phone or browser approved each TV, and signing out a phone can also sign out the TVs it approved.

- [#2457](https://github.com/Fiestaboard/FiestaBoard/pull/2457) [`a944f23`](https://github.com/Fiestaboard/FiestaBoard/commit/a944f231e9016eeb3ff56706a0d729e0bb4e5974) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Template checks now measure each line at the real width of the display it is for — a Note, a note array, a FiestaPanel, a Pixoo or a TC001 — instead of always 22 columns, honor lines set to wrap, and say what kind of problem each one is.

- [#2433](https://github.com/Fiestaboard/FiestaBoard/pull/2433) [`e516d80`](https://github.com/Fiestaboard/FiestaBoard/commit/e516d80078c41f570243d1175e940baea9786477) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The signed-in devices API (`GET /api/auth/sessions`) now reports when each TV last showed a FiestaPanel, and which panels it showed, for "Shown on" lists in the apps.

### Patch Changes

- [#2471](https://github.com/Fiestaboard/FiestaBoard/pull/2471) [`05c0f1f`](https://github.com/Fiestaboard/FiestaBoard/commit/05c0f1f1f4cda1bd116c77464bfb68c27358aeea) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The web app now builds against @fiestaboard/ui 8.17.0-alpha.2. The alpha adds the touch-size, tint, display-type and editor-mono design tokens and the new redesign components that later updates build on. This makes the released redesign primitives available to subsequent web updates.

- [#2459](https://github.com/Fiestaboard/FiestaBoard/pull/2459) [`34c8916`](https://github.com/Fiestaboard/FiestaBoard/commit/34c8916dd8f4682c5be348dddad5c06479e2339f) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Formulas can no longer build text longer than 64 KB (for example by nesting REPT); such a formula now shows #VALUE instead of tying up the hub for a minute and using gigabytes of memory.

- [#2461](https://github.com/Fiestaboard/FiestaBoard/pull/2461) [`50ca9a9`](https://github.com/Fiestaboard/FiestaBoard/commit/50ca9a99b2781d90a79e0beaf0d858d5270f6dd6) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Formulas now have a work limit: one that would take the hub minutes (for example by nesting FILTER over very long lists) shows #VALUE within a fraction of a second, and a formula nested too deeply shows #SYNTAX instead of breaking the whole preview.

- [#2438](https://github.com/Fiestaboard/FiestaBoard/pull/2438) [`808913a`](https://github.com/Fiestaboard/FiestaBoard/commit/808913a4219f826eea3bab9eac35c8f332df084b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - MQTT's `current_page` sensor now reports the page the board is actually showing (including scheduled, collection, override and silence pages) and publishes as soon as the page changes, instead of reporting the manually selected page.

- [#2468](https://github.com/Fiestaboard/FiestaBoard/pull/2468) [`7b1b9a6`](https://github.com/Fiestaboard/FiestaBoard/commit/7b1b9a65b54cbab4cc8254b1f6daf7d15046f594) Thanks [@jeffredodd](https://github.com/jeffredodd)! - The "Connect a phone" QR code no longer points the phone at localhost when the web app is open on the hub itself; it uses the hub's network name or address instead.

- [#2453](https://github.com/Fiestaboard/FiestaBoard/pull/2453) [`f488d5e`](https://github.com/Fiestaboard/FiestaBoard/commit/f488d5e1551aa6788a3eed55b9159205573f4dbe) Thanks [@jeffredodd](https://github.com/jeffredodd)! - A display's quiet hours can no longer be reset to the install-wide defaults by the deferred silence migration, whatever order startup and edits happen in.

- [#2487](https://github.com/Fiestaboard/FiestaBoard/pull/2487) [`7ea53ae`](https://github.com/Fiestaboard/FiestaBoard/commit/7ea53ae987feeb83eafc23fe26fcdb6db6c8093b) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Keep v11 preview installs isolated from stable and beta updates; update previews manually with the v11-alpha Docker tag.

- [#2489](https://github.com/Fiestaboard/FiestaBoard/pull/2489) [`a774a6e`](https://github.com/Fiestaboard/FiestaBoard/commit/a774a6ec14bb88d5be94f7726662e3f799e4285d) Thanks [@jeffredodd](https://github.com/jeffredodd)! - Keep stable and beta update test scenarios independent of the release version, and verify them alongside v11 update isolation under a v11 alpha package version.

## 10.3.3

### Patch Changes

- [#2428](https://github.com/Fiestaboard/FiestaBoard/pull/2428) [`51f4d33`](https://github.com/Fiestaboard/FiestaBoard/commit/51f4d333c93c54e7717809eb32a4c3578134b1ee) Thanks [@fiestaboard-ci-bot](https://github.com/apps/fiestaboard-ci-bot)! - Upgrade the FiestaUI design system (`@fiestaboard/ui`) to v8.16.0.
