---
sidebar_position: 9
description: "Draw full-color pixel art, shapes, and plugin-generated pictures inside a page on an LED pixel display like the Divoom Pixoo, with text hidden under or flowing around each canvas."
keywords: [FiestaBoard pixel canvas, pixel art, LED matrix display, Divoom Pixoo, page canvas, generative art, pixel drawing, LED pixel board]
---

# Pixel Canvases

A pixel canvas is a drawing that lives inside a page: a block of character cells where an LED pixel display shows any picture you like, in any RGB color, next to the page's text.

## Overview

A page's template fills the board with characters. A canvas claims a rectangle of those character cells and draws pixels there instead. You can paint it by hand, describe it with shapes, or let a plugin draw it for you.

- **A page can hold up to 8 canvases.** Each one is placed by character cells, so it lines up with the text around it.
- **Canvases draw on LED pixel-matrix displays only**, such as a Divoom Pixoo. A split-flap board (a Vestaboard) or another fixed-character display shows the page's text and leaves each canvas area blank.
- **Text can hide under a canvas or flow around it.** With `hide` (the default), the text under the canvas is blanked. With `flow`, the canvas's columns are taken out of each row it covers and the text wraps into the space that is left.
- **A canvas can bleed to the edge of the panel.** A pixel display has a thin margin around its character grid; bleed lets a canvas that touches the grid edge cover that margin too.

## Adding a Canvas in the Page Builder

The canvas tools appear in the page builder when the page is being edited for an LED pixel board. For any other board they are hidden; a page that already has canvases shows a short notice that this board leaves canvas areas blank.

1. Open a page in the page builder and select **Canvases** beside **Text**.
2. Select **Add canvas**. The new canvas gets an id (lowercase letters, digits, `_` or `-`, up to 16 characters) that you can change.
3. Place it on the board. On the **Canvases** surface the live board is the stage: the canvas you are working on is bright with its name, the rest of the board is dimmed, and the page's other canvases show as dashed outlines. Click the canvas to select it, then drag it to move it, or drag an edge or corner to resize it, in whole character cells. A readout under the board gives the canvas's row, column and size as you drag. Dragging the top or left edge keeps what you have drawn where it is on the board; shrinking from the top or left cuts the painted pixels in the strip that goes, and the readout says how many before you let go. You can also type the first row and column (counted from 1) and how many rows and columns it covers, or step them with − and +; those move the canvas together with its drawing.
   - **Keyboard**: Tab to the board, press ↓ to hear the canvas, Enter to select it, then the arrow keys move it a cell and Alt+arrow keys resize it. Esc steps back: it deselects, then shows the true board. With the board focused, + and − zoom and 0 fits the whole board.
   - **Undo**: one history covers every canvas change — moves, resizes, strokes, shape edits, Source, adding, renaming and deleting canvases. Ctrl/⌘+Z and Shift+Ctrl/⌘+Z step through it on the Canvases surface.
   - **On a phone** the board fills the top of the screen with Undo and Redo on it, the canvas menu (switch, add, rename, delete) is on the board's name pill, and the row, column and size steppers sit under the board. **Layers** opens the shape list under the board, **Shapes** offers Rectangle, Ellipse and Line to draw, and **Text** arms the Text tool (see [Drawing and text](#drawing-and-text)), and **Brush** paints on the board with a row of colors under it (see [Painting](#painting)). Source opens as a sheet over the board; close it to get back to the board.
4. Choose the canvas options:
   - **Bleed**: which sides extend to the panel edge (top, left, right, bottom; all four is stored as `"all"`). A side only bleeds where the area touches that edge of the grid.
   - **Scale**: how many panel pixels each canvas pixel takes, from 1 to 8. A scale of 2 draws chunky, double-size pixels.
   - **Text**: **Hide** blanks the text under the canvas; **Flow** wraps the text around it.
5. Draw the canvas: paint it on the board (see [Painting](#painting)), add and arrange shapes on the board (see [Shapes](#shapes)), or let a plugin draw it from **Source**. The server renders the preview for the board, and any problem it finds (a bad color, a variable with no value) is listed in the canvas section.

An existing canvas opens in **Source** when a plugin draws it, and in **Draw** otherwise. Switching tools or canvases keeps your unfinished edits while the page remains open.

To remove a canvas, select **Delete** on it. The plain-text template view shows a read-only `{canvas:<id>}` marker on the canvas's first row so you can see where it sits; the marker is not part of the template text.

The **Rich** editor shows each canvas as a shaded, outlined rectangle labeled
with its name. The rectangle follows the area set in the canvas controls, so
blank cells reserved for an image are visible beside your text. These guides
are not template content: copying, saving, and undoing text edits do not add
canvas labels to your page. Click a canvas guide to switch to **Canvases** and select its
existing settings; keyboard users can Tab to a guide and press
Enter or Space. Focus moves to the canvas ID field. Moving, resizing, or
renaming a canvas keeps its guide and settings in sync.

Canvas areas are protected in the Rich editor: the caret skips their cells,
and edits that would change text inside them are rejected with an explanation.
Existing text is preserved. Move or remove the canvas in its settings to edit
that area, or use the plain-text view. **Hide** suppresses the covered text on
the display and **Flow around** moves it around the canvas.
Use **Preview** to check the final layout, particularly for variable values,
alignment, and flowing text.

### Painting

Paint a canvas's pixels right on the live board. Choose a paint tool in the Canvases toolbar, or **Brush** on a phone:

- **Brush** (B) paints the pixels you drag over, in sizes 1, 2 and 3. A tap or click paints one pixel.
- **Eraser** (E) makes pixels transparent, so the board shows what is under them.
- **Fill** (G) paints every connected pixel of the same color.
- **Pick colour** (I) takes a color from the board: a painted pixel first, else the shape under it. It then goes back to the tool you were using.

What you paint shows on the board at once and is replaced by the server's render a moment later. Each stroke, fill or clear is one undo step. Painted pixels are always drawn on top of the canvas's shapes. A canvas drawn by a plugin source, or one whose content is a different size from its area, can't be painted until you edit its source or match its size.

- **On a desktop** the paint panel beside the board has recent colors, a hex field, the brush size and **Clear pixels**. Hover the board to see which pixel you are over and its color. Shift+click paints a straight line from the last pixel you painted, Alt+click picks a color without changing tool, and `[` and `]` change the brush size.
- **On a phone** **Brush** puts a row of colors under the board, with an eraser swatch, a `#` field and the brush size; the board stays in view. One finger paints and two fingers pan or pinch to zoom; a stroke that turns into a pinch paints nothing. While your finger is down, a loupe above it shows the pixel under it. **More** has Eraser, Fill and Pick colour.
- **From the keyboard**, with a paint tool chosen and the board focused, the arrow keys show and move a pixel cursor and Space paints there (hold Space and use the arrows to paint a run, as one step). X erases the pixel under the cursor. The cursor's place and color are read out.

A canvas keeps its palette for you: each color you use gets a one-character key, up to 62 colors. A stroke that would need a 63rd color is refused, and the board says why.

### Shapes

A canvas's shapes are drawn in order: rectangles, circles, ellipses, lines, polygons, text, and gradients. You edit them on the board itself.

- **Select** a shape by clicking it on the board, or in **Layers**. A shape with no fill is picked by its outline; click the same spot again a moment later to reach the shape underneath.
- **Move** it by dragging it, and **resize** it by dragging one of its handles, in whole pixels. Shift keeps its proportions and Alt resizes from its centre. A readout under the board gives its position and size, and what it was while you drag. On a phone, drag the shape itself to move it; a small shape has no handles, so use the stepper under the board.
- **Layers** lists the shapes top first. Each row has an eye that hides the shape from every board (without touching its **Only if** condition) and a menu to move it up or down, rename, duplicate or delete it. **+ Add** adds any kind of shape in the middle of the canvas. Painted pixels are always drawn on top of the shapes; their row can only be cleared.
- **The inspector** under Layers shows every field of the selected shape. Every number and color has **ƒ**, which opens the variable picker and puts the variable in the field, so you never type `{{` yourself. A field that comes from a variable shows what it is now, with **Edit formula** and **Unbind** (which keeps today's value as a fixed one). Text shapes also choose their font and their alignment: left, centre or right against their x.
- **A value that comes from a variable** shows **ƒ** on the handle that would change it. Dragging that handle, or pressing an arrow key that would move it, asks first: **Unbind and set** writes the number, **Keep the formula** leaves it as it was.
- **Keyboard**: on the focused board, ↓ walks from the canvas through its shapes, top first, and Enter selects one. The arrow keys then move it a pixel (Shift: ten), Alt+arrow keys resize it, and Esc steps back to the canvas. In Layers, ↑ and ↓ move through the rows, Enter selects, Alt+↑ or ↓ reorders, Space hides or shows, and F2 renames.

#### Drawing and text

The toolbar over the board has **Select**, **Rectangle**, **Ellipse**, **Line**, **Text** and **Pan**. With the board or the toolbar focused, the keys V, R, O, L, T and H choose them.

- **Draw** a rectangle, ellipse or line by dragging on the canvas. It snaps to whole pixels whichever way you drag, and its outline and a readout ("Rectangle · x 4 y 2 · 12 × 6") follow the pointer. Hold Shift for a square or a circle. A click without a drag places a 10 × 6 rectangle or ellipse, or a 10-pixel line, starting at that pixel; with the board focused, Enter places one at the selected shape or the canvas's middle. A new shape takes the color you last used for that kind, is one undo step, and is selected, and the tool goes back to Select. Esc (or a second finger) cancels a drag. A drag can run past the canvas's edge: the shape is clipped there, not cut.
- **Text**: click where the text starts. Its **Text** field opens with the caret in it, and the board shows the caret after the last letter as you type, in the board's own LED font. Type `{` (or use **ƒ**) to pick a variable: it goes in at the caret, and the inspector shows what it says now and how many characters fit before the canvas's edge. Enter, Esc or clicking elsewhere finishes the text; placing it and typing it is one undo step, and a text left empty is taken away. Double-click a text on the board to type into it again.
- **On a phone**, typing never hides the board: the board takes the space above the keyboard with one row for the text, a **{ }** button and **Done**. **{ }** puts the variable list where the keyboard was; searching it brings the keyboard back over a smaller board. **Done** finishes the text.
- **A new canvas** offers quick starts: **Rectangle** and **Text** choose that tool, **Variable** chooses Text and opens the variable picker as soon as the text is placed, and **Brush** chooses the brush.
- The tools are off on a canvas a plugin draws (its Source) and on one whose art is another size until you match the canvas size.

To edit the shapes as JSON, use the JSON editor in the **Source** tab; the server's validation errors show next to it.

### Source

The **Source** tab lets a plugin draw the canvas. Pick one of your plugins' canvas variables (a variable whose manifest marks it `"format": "canvas"`), such as `{{generative_ai_art.canvas}}`, or type any expression that yields a drawing. When the source has no value, the canvas falls back to its own drawing, or stays empty if it has none.

## Canvas Format

Pages store each canvas as JSON beside the template. You can write this JSON yourself in the Source tab's JSON editor, in the API, or by asking the AI assistant.

```json
{
  "id": "sky",
  "area": {"row": 1, "col": 1, "rows": 4, "cols": 16},
  "bleed": ["top", "left", "right"],
  "scale": 1,
  "text": "hide",
  "content": {
    "size": [64, 32],
    "background": "#000000",
    "palette": {"k": "#000000", "y": "#ffcc00"},
    "shapes": [],
    "pixels": ["kkyy..", "kyyy.."]
  },
  "source": "{{generative_ai_art.canvas}}"
}
```

| Field | Required | Meaning |
|---|---|---|
| `id` | Yes | 1–16 characters of `a-z`, `0-9`, `_`, `-`; unique in the page |
| `area` | Yes | `row`, `col` (1-based), `rows`, `cols`: the character cells it covers |
| `bleed` | No | Sides that extend to the panel edge: `top`, `left`, `right`, `bottom`, or `all` |
| `scale` | No | Panel pixels per canvas pixel, 1–8 (default 1) |
| `text` | No | `hide` (default) or `flow` |
| `content` | One of the two | The drawing itself (see below) |
| `source` | One of the two | A `{{…}}` expression that yields a content object; when it has no value, `content` is drawn instead |

### Area and size

An area must start inside the page grid, but it may run past the right or bottom edge: it is clamped to the board it draws on. So `{"row": 1, "col": 1, "rows": 96, "cols": 128}` means "the whole board" on every board size. When a board's grid changes (for example, switching an LED board's text size), FiestaBoard scales each canvas area to the new grid.

### Content

| Field | Meaning |
|---|---|
| `size` | `[width, height]` the drawing is made at, each 1–128. Default: the canvas's own pixel size. A drawing at another size is scaled to fit (nearest-neighbor, aspect kept, centered), so a plugin can draw at 64×64 without knowing the area |
| `background` | A color that fills the canvas first. Default: transparent |
| `palette` | Up to 62 one-character keys (`A-Z`, `a-z`, `0-9`) mapped to colors, used by `pixels` and usable anywhere a color goes |
| `shapes` | Up to 256 shapes, drawn in order after the background |
| `pixels` | Up to 128 rows of up to 128 characters, drawn last: each character is a palette key, or `.` for transparent |

**Colors** can be `#rgb`, `#rrggbb`, a palette key, a board color name (`red`, `orange`, `yellow`, `green`, `blue`, `violet`, `white`, `black`), or `none` / `transparent`.

### Shapes

Coordinates are in the content's own space; numbers may have decimals.

| `type` | Fields |
|---|---|
| `rect` | `x`, `y`, `w`, `h`, optional `fill`, `stroke` |
| `circle` | `cx`, `cy`, `r`, optional `fill`, `stroke` |
| `ellipse` | `cx`, `cy`, `rx`, `ry`, optional `fill`, `stroke` |
| `line` | `x1`, `y1`, `x2`, `y2`, `stroke`, optional `width` (1–16, default 1) |
| `polygon` | `points` (3–256 `[x, y]` pairs), optional `fill`, `stroke` |
| `text` | `x`, `y`, `text`, `color`, optional `font` (`"3x5"` or `"5x7"`, default `"5x7"`), optional `align` (`"left"`, the default, `"center"` or `"right"`) |
| `gradient` | `from`, `to`, optional `x`, `y`, `w`, `h` (default: the whole canvas), `angle` in degrees (0 = left to right, 90 = top to bottom, the default) |

### Expressions, conditions, and loops

Any shape field can be a `{{…}}` expression, using the same language as page templates (see [Template Expressions](../reference/template-formulas.md)). A field that is one expression takes its value as is (a number stays a number).

Every shape also accepts:

- `"if": "{{…}}"`: the shape is skipped when the expression is false or empty.
- `"foreach": "{{…}}"` and `"as": "p"`: the shape repeats for each item of a list. Inside it, `p.index` is the item's position (from 0), `p.value` is the item, and a field of an object item is `p.<field>`. Without `as`, the name is `item`.
- `"name": "…"`: a label for the shape in the editor. One line, up to 40 characters, and never an expression.
- `"hidden": true`: the shape is not drawn on any board. Its `if` and `foreach` are not worked out.

Text `align` places each line against `x`. With `left`, the line starts at `x`. With `right`, it ends just before `x`. With `center`, it starts half its width before `x`. So a right-aligned temperature keeps its right edge in place as the number gets longer or shorter.

A field that cannot be worked out (a variable with no value, text where a number belongs) skips that shape, or that one loop item, and is reported as an issue; the rest of the canvas still draws.

## Examples

A sun in the top-right corner that only shows when it is warm, with the text flowing around it:

```json
{
  "id": "sun",
  "area": {"row": 1, "col": 12, "rows": 3, "cols": 5},
  "bleed": ["top", "right"],
  "text": "flow",
  "content": {
    "size": [24, 24],
    "shapes": [
      {"type": "circle", "cx": 12, "cy": 12, "r": 7, "fill": "#ffcc00", "if": "{{weather.temperature > 60}}"},
      {"type": "circle", "cx": 12, "cy": 12, "r": 7, "stroke": "#88aaff", "if": "{{weather.temperature <= 60}}"}
    ]
  }
}
```

A small bar chart, one bar per item in a plugin's list, over a sky gradient:

```json
{
  "id": "chart",
  "area": {"row": 4, "col": 1, "rows": 4, "cols": 16},
  "content": {
    "size": [64, 32],
    "shapes": [
      {"type": "gradient", "from": "#001133", "to": "#334477"},
      {"type": "rect", "foreach": "{{my_plugin.readings}}", "as": "p",
       "x": "{{p.index * 8}}", "y": "{{32 - p.level}}", "w": 6, "h": "{{p.level}}", "fill": "green"}
    ]
  }
}
```

A hand-drawn heart in pixel rows:

```json
{
  "id": "heart",
  "area": {"row": 2, "col": 7, "rows": 1, "cols": 2},
  "content": {
    "palette": {"r": "#ff2244"},
    "pixels": [".r.r.", "rrrrr", "rrrrr", ".rrr.", "..r.."]
  }
}
```

## Limits

| Limit | Value |
|---|---|
| Canvases per page | 8 |
| Palette keys | 62 |
| Shapes per canvas | 256 (1024 after `foreach` repeats) |
| `pixels` | 128 rows × 128 characters |
| Content `size` | 1–128 each way |
| `scale` | 1–8 |
| Polygon points | 3–256 |
| Text shape length | 256 characters |

## AI Assistant and API

The AI assistant and the MCP tools can create canvases too: `create_page` and `update_page` accept a `canvases` list in the format above, `render_page_preview` previews a page with canvases on a pixel board and reports any canvas issues, and `validate_template` checks canvases before you save. Ask, for example, "add a full-board canvas drawn by the generative art plugin to my morning page".

In the REST API, `canvases` is a field of a page (see the [API reference](../reference/api-endpoints.md)). Responses for a pixel board carry the drawn canvases as `layers`, and any drawing problems as `canvas_issues`.

## For Plugin Developers

A plugin can draw canvases by exposing a variable with `"format": "canvas"` whose value is a content object. See [Drawing pixel canvases](../development/plugin-guide.md#pixel-canvases) in the Plugin Development Guide.
