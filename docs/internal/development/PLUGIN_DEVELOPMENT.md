# FiestaBoard Plugin Development Guide

This guide explains how to create plugins for FiestaBoard. Whether you're building a quick display for personal data or an advanced multi-variable integration, this guide has you covered.

## Your First Plugin in 5 Minutes

The fastest way to get started: return a dictionary from `fetch_data()` and every key automatically appears in the editor. No variable declarations needed.

### 1. Copy the template

```bash
cp -r plugins/_template plugins/my_plugin
```

### 2. Write a minimal manifest

Only three fields are required:

```json
{
  "id": "my_plugin",
  "name": "My Plugin",
  "version": "1.0.0"
}
```

That's it. No `variables` section, no `max_lengths`. FiestaBoard auto-discovers everything.

### 3. Implement `fetch_data()`

```python
from src.plugins.base import PluginBase, PluginResult

class MyPlugin(PluginBase):
    @property
    def plugin_id(self) -> str:
        return "my_plugin"

    def fetch_data(self) -> PluginResult:
        return PluginResult(
            available=True,
            data={
                "score": 42,
                "status": "All systems go",
                "label": "My Widget",
            }
        )
```

### 4. Use it in a template

Every key in your `data` dictionary becomes a variable:

```jinja
{{my_plugin.score}}
{{my_plugin.status}}
{{my_plugin.label}}
```

They also appear in the editor's variable picker automatically.

### 5. Run the dev container

```bash
docker compose -f docker-compose.dev.yml up
```

Your plugin shows up in Integrations and your variables appear in the editor.

---

## How Auto-Discovery Works

When your manifest has **no** `variables` section (or it's empty), FiestaBoard automatically:

1. Calls your `fetch_data()` method during startup
2. Inspects the top-level keys in `PluginResult.data`
3. Exposes every scalar value (strings, numbers, booleans) as a template variable
4. Leaves `max_length` unset, so the template engine truncates to the board width at render time

This means beginners can skip the entire `variables` and `max_lengths` configuration and just focus on returning data. Lists and dicts in `data` are skipped by auto-discovery — declare them under `variables.arrays` if you need them as template variables.

### When auto-discovery is active

| Manifest state | Auto-discover? |
|---|---|
| No `variables` section at all | **Yes** |
| Empty `variables: {}` | **Yes** |
| `variables` with `simple` or `arrays` declared | **No** (but undeclared data keys still appear in a "General" group) |
| Explicit `"auto_discover": true` | **Yes** (even with declared variables) |
| Explicit `"auto_discover": false` | **No** (strict mode — only declared variables) |

---

## Adding Variable Metadata

As your plugin matures, you'll want to add descriptions, types, and examples to make the editor experience richer. The `variables.simple` field accepts two formats:

### List format (basic)

```json
"variables": {
    "simple": ["temperature", "humidity", "status"]
}
```

This is backward-compatible with the original format. Variables show up in the editor with their raw field names.

### Dict format (rich metadata)

```json
"variables": {
    "simple": {
        "temperature": {
            "description": "Current temperature in configured units",
            "type": "number",
            "max_length": 3,
            "group": "current",
            "example": "72"
        },
        "humidity": {
            "description": "Relative humidity percentage",
            "type": "number",
            "max_length": 3,
            "group": "current",
            "example": "65"
        }
    }
}
```

With this format, the editor shows:

- **Descriptions** as tooltips when hovering over variable pills
- **Live preview values** next to each variable
- **Type hints** for validation

### Metadata fields

| Field | Type | Description |
|-------|------|-------------|
| `description` | string | Tooltip text shown in the editor |
| `type` | string | `"string"`, `"number"`, or `"boolean"` |
| `max_length` | integer | Max characters this variable can produce |
| `group` | string | Group ID to organize this variable under |
| `example` | string | Example value shown in documentation |
| `format` | string | `"text"` (default): the value is data, and braces other than color tiles and end tags draw as `(`/`)`. `"markup"`: the value passes through as markup (plan D19). `"canvas"`: the value is a pixel-canvas content object (a dict) for a canvas `source`; it is empty text in a template line |

All fields are optional. You can mix and match — add just `description` if that's all you need.

The `max_length` field in metadata replaces the need for a separate top-level `max_lengths` section. If both are present, the top-level `max_lengths` takes precedence.

---

## Config variable interpolation (dynamic URLs and strings)

Related: [GitHub issue #537](https://github.com/Fiestaboard/FiestaBoard/issues/537) (Generic Data and other plugins that call HTTP APIs with non-static URLs).

Board templates use `{{plugin_id.field}}` syntax, but **plugin settings** are plain JSON until your code resolves them. FiestaBoard provides **`{{variable}}` placeholders inside string settings** so URLs and headers can include the current date, time, and other built-ins.

### Built-in placeholders

Use double braces in any string field in your plugin config (same style as templates, but resolved in Python when you ask for it):

| Placeholder | Meaning |
|-------------|---------|
| `{{date}}` | Current date `YYYY-MM-DD` (board timezone when available) |
| `{{year}}`, `{{month}}`, `{{day}}`, `{{hour}}`, `{{minute}}` | Calendar / clock parts |
| `{{timestamp}}` | Unix epoch seconds |
| `{{date:%Y%m%d}}`, `{{date:%m/%d/%Y}}`, … | `strftime` after `date:` (see `src/plugins/config_interpolation.py`) |

Unknown placeholders are **left unchanged** so you can detect typos or missing context.

### API on `PluginBase`

- **`resolve_config_variables(extra_variables=None, timezone=None)`** — deep copy of `self.config` with every string interpolated.
- **`get_resolved_config_value(key, default=None, ...)`** — one key from that resolved dict.
- **`get_url(key="url", default="", ...)`** — convenience for a single URL-like string (e.g. Generic Data’s `url` field).

Optional **`extra_variables`** is a `dict` of name → string for values you compute in code (e.g. `{"weather.location": "sf"}` for a placeholder `{{weather.location}}`). There is **no** automatic wiring from other plugins’ live data into these placeholders unless your plugin supplies that map.

### What you must do in the plugin

Before `requests.get` / `httpx` / etc., resolve strings:

```python
def fetch_data(self) -> PluginResult:
    url = self.get_url()  # or self.get_url("api_url") if your schema uses another key
    # ...
```

If you read nested structures, call `resolved = self.resolve_config_variables()` and walk the dict/list you need.

The **`POST /generic-data/test-fetch`** endpoint applies the same built-in interpolation to the URL, header values, and string POST body so the Integrations UI preview matches date-aware URLs.

---

## Board awareness (`self.board`)

FiestaBoard renders a plugin onto whatever board the user owns, and that is a
**range of shapes, not two sizes**:

| Device type | Geometry |
|---|---|
| `flagship` | 22×6 tiles (fixed) |
| `note` | 15×3 tiles (fixed) |
| `note_array` | any grid of 15×3 Notes, 1–8 per axis — **15×3 up to 120×24** |
| `panel` | **any** grid of characters — **15×3 up to 128×96**, not a multiple of anything |

A **FiestaPanel is a `panel`**: a virtual board auto-fitted to a TV one
character at a time, so a 32″ screen is 17×7, a 55″ is 29×12, a 65″ is 34×14,
a 55″ in portrait is 16×21 and a 200″ is 106×44. Widths like 17 and 29 and
heights like 7 are normal. There is no separate panel API — a plugin that
derives its layout from `board.cols` / `board.rows` (and never assumes a
multiple of 15 or 3) already supports panels.

A single plugin instance can be shown on several of these at once, so a plugin
**reads the board it is currently rendering on** and adapts. There is no
per-board configuration and no separate instances — one setup adjusts itself.

### Arrays are not simply "bigger"

This is the assumption that breaks plugins. A note array can be **narrower**
than a Flagship and much taller, or wider and shorter:

| Array | Geometry | vs Flagship (22×6) |
|---|---|---|
| 1 wide × 4 tall | **15×12** | 7 columns *narrower*, twice as tall |
| 8 wide × 1 tall | **120×3** | 5× wider, *half* the height |
| 2 wide × 4 tall | 30×12 | a 65″ FiestaPanel |
| 8 wide × 8 tall | 120×24 | 2,880 tiles |

So `if cols >= 22` is not "is this a Flagship" — it is true for every array
from 30 to 120 columns wide, and those boards then get a 22-tile layout with
up to 98 columns left blank. **Derive dimensions; do not branch on a
threshold.**

Inside `fetch_data()`, read `self.board`:

```python
def fetch_data(self) -> PluginResult:
    board = self.board                      # BoardContext | None
    width = board.width if board else 22    # cols
    height = board.height if board else 6   # rows

    # Size the layout from the board, in both axes.
    rows_for_items = max(0, height - 1)          # one row for the header
    items = self._items()[:rows_for_items]       # more rows => more items
    lines = [self._title().center(width)]
    lines += [self._line(item, width) for item in items]  # wider => more label

    return PluginResult(available=True, data={...}, formatted_lines=lines)
```

`BoardContext` is a small read-only object:

| Attribute | Meaning |
|---|---|
| `device_type` | `"flagship"`, `"note"`, `"note_array"`, `"panel"` |
| `cols` / `width` | board width in tiles (aliases) |
| `rows` / `height` | board height in tiles (aliases) |
| `display` | what the display can draw (`src.outputs.display_profile.DisplayProfile`): technology, colour, lowercase, coloured text, backgrounds, tiles, icons, an LED board's text face (`font`: `"5x7"` / `"3x5"`), plus `supports()`, `ai_brief()` and `check()`. `None` without a board; treat as split-flap |
| `key` | identity for per-board state: size plus `display.key`, exactly what `get_data()` caches on |

### Rules

- **Derive every width and height from `board.cols` / `board.rows`.** No `22`,
  `6`, `15` or `3` literals on a layout path.
- **Never emit more than `board.rows` rows, or a row wider than `board.cols`.**
  Width is counted in **tiles, not characters** — `{66}` is one tile and four
  characters. Use `src.text_to_board.count_tiles`.
- **Reflow, don't truncate.** More rows means more list items; more columns
  means longer labels; fewer of either means abbreviate.
- **Don't cap content independently of the board.** A fixed `MAX_ITEMS = 10` or
  a fixed character budget leaves a 24-row panel mostly blank. Size the cap
  from `board.rows`.
- **`self.board` is `None` outside a board-scoped render** (unit tests, legacy
  callers). Default to the Flagship 22×6 — never crash.
- **Don't ask the user for the board size.** A settings field for device type
  or width is always wrong: the platform already knows, and one config has to
  serve every board the user owns.
- **Adapt to the display, not just its size.** `board.display` says whether
  the board is split-flap or LED, and what markup it draws. An AI plugin puts
  `board.display.ai_brief()` in its prompt; never hard-code "split-flap" or
  "uppercase only".
- **Key any cache of your own on `board.key`.** `PluginBase.get_data()`
  already caches results on it (size plus `display.key`), but a cache or
  simulation state you hold yourself must use it too, or one board's frame is
  served to another. Never key on `device_type` alone: a board's size can
  change at runtime (an LED board's text size moves a Pixoo between 10x16 and
  8x10 under `device_type` `"panel"`), and two boards of one size (a
  split-flap panel and an LED panel) draw differently.
- **Fit 10 columns.** A Pixoo or 64x32 LED board in its large face is as
  narrow as 10x4; the conformance suite renders every plugin at 10x8 and 10x4.
  An LED board in pixels can be smaller still (a one-row Ulanzi TC001 is 1x8,
  the floor is 1x5); pages for it are made for its size and anything wider or
  taller is cut off.

### Prove it with the conformance suite

`src/plugins/geometry_conformance.py` renders a plugin across every shape above
— including the awkward 15×12 and 120×3 arrays and real per-character panel
fits (15×5, 17×7, 29×12, a 16×21 portrait TV and 106×44) — and checks the rules
on this page. Plugin repositories get FiestaBoard core on `PYTHONPATH` in CI, so they
import it directly:

```python
from src.plugins.geometry_conformance import assert_board_conformance

def test_board_conformance():
    assert_board_conformance(make_plugin, manifest=MANIFEST, strict_growth=True)
```

`strict_growth=True` additionally requires that a taller board render more
rows whenever the shorter one was full — the objective form of "don't leave a
panel empty". Pass `require_note_array_preview=True` once the manifest ships a
`note_array` preview.

If your fixture is intentionally over-provisioned (you know it contains more
than a 12-row board can show), pass `near_full_slack_rows=1` to also fail the
common `3 -> 11 -> 11` cap shape.

The bundled **Date & Time** and **Countdown** plugins are worked examples of
reading `self.board` — see `plugins/date_time/__init__.py`.

---
---

## Organizing with Groups

When a plugin has many variables, groups help users find what they need:

```json
"variables": {
    "groups": {
        "current": { "label": "Current Conditions" },
        "forecast": { "label": "Forecast" }
    },
    "simple": {
        "temperature": {
            "description": "Current temperature",
            "group": "current"
        },
        "high_temp": {
            "description": "Today's high",
            "group": "forecast"
        }
    }
}
```

In the editor, variables render under their group headings:

```text
▼ Weather
  Current Conditions
    [temperature] [humidity] [condition]
  Forecast
    [high_temp] [low_temp] [chance_rain]
```

Variables without a group (or with an unrecognized group ID) appear under "General".

---

## Array Variables

For plugins that expose lists of items (transit stops, stock tickers, locations), use the `arrays` schema:

```json
"variables": {
    "simple": {
        "last_updated": { "description": "Last data refresh time" }
    },
    "arrays": {
        "locations": {
            "label_field": "name",
            "item_fields": ["name", "temperature", "humidity", "condition"]
        }
    }
}
```

In templates, one item is reached by index:

```jinja
{{my_plugin.locations.0.name}}: {{my_plugin.locations.0.temperature}}F
```

But page authors mostly consume the whole array through the formula functions,
which means **what you declare here is what they can use**:

```jinja
{{= COUNT(my_plugin.locations) }} SITES
{{= FOREACH(my_plugin.locations, item.name & PADLEFT(item.temperature, 4), 4) }}
```

Two consequences for a plugin author:

- **Declare the array.** An undeclared list is skipped by auto-discovery, so it
  reaches no template, no autocomplete, and no AI surface.
- **Set `label_field`.** It is the field the editor uses as an item's heading
  and the one FiestaBot puts in the `FOREACH` example it is shown, so make it
  the field that identifies an item.

The editor shows an expandable list of items with their label field as the heading.

`item_fields` also accepts the same rich dict format as `simple`, so array fields can carry a description, type, max length and group:

```json
"arrays": {
    "games": {
        "label_field": "formatted",
        "item_fields": {
            "formatted": { "description": "One-line game summary", "group": "game" },
            "minutes_until_game": {
                "description": "Minutes until first pitch",
                "type": "number",
                "max_length": 4,
                "group": "game"
            }
        }
    }
}
```

The parser keys this metadata by wildcard path (`games.*.minutes_until_game`), the same key plugins use in `max_lengths`. A field's `max_length` merges into `max_lengths` unless that key is already set there. Sub-array `item_fields` accept either form too.

### Sub-arrays (nested)

For deeply nested data (e.g., transit stops with multiple lines):

```json
"arrays": {
    "stops": {
        "label_field": "stop_name",
        "item_fields": ["stop_name", "stop_code"],
        "sub_arrays": {
            "lines": {
                "key_type": "dynamic",
                "key_field": "line",
                "item_fields": ["line", "next_arrival", "is_delayed"]
            }
        }
    }
}
```

Template usage:

```jinja
{{my_plugin.stops.0.lines.N.next_arrival}}
{{my_plugin.stops.0.lines.KT.is_delayed}}
```

---

## Auto-Discovery Deep Dive

### How it works under the hood

1. When `auto_discover` is active, the plugin registry calls `fetch_data()` once during startup
2. It inspects `PluginResult.data` for top-level keys
3. Scalar values (string, int, float, bool) become simple variables
4. Lists and dicts are skipped (those should be declared as arrays in the manifest)
5. A successful result is cached until the plugin's config is saved or the plugin is reloaded, so keys that depend on config (e.g. one per configured entity) appear as soon as the user saves
6. A failed fetch is retried after `DISCOVERY_RETRY_SECONDS` (60s), so a data source that was down at startup still gets its variables listed

### Mixing declared and undeclared variables

When your manifest declares some variables but your `fetch_data()` returns extra keys, those extras appear in the editor under a "General" group by default. This is by design — it means you can declare metadata for your main variables while still allowing new keys to be discovered.

### Strict mode

If you want only your declared variables to appear (hiding any extra data keys):

```json
"variables": {
    "auto_discover": false,
    "simple": { ... }
}
```

### Best practice

- **Getting started**: Omit `variables` entirely. Let auto-discovery handle everything.
- **Polishing**: Add metadata to your most important variables. Keep auto-discovery on.
- **Publishing**: Consider declaring all variables with descriptions for the best editor experience.

---

## Board Previews

The plugin directory and FiestaBoard's own marketplace both render your plugin
as a real split-flap board built from manifest metadata — not a screenshot.
Declare two fields:

```json
{
  "teaser": "{66}AAPL +1.88%",
  "previews": [
    {"device_type": "flagship", "rows": ["… up to 6 rows × 22 tiles …"]},
    {"device_type": "note",     "rows": ["… up to 3 rows × 15 tiles …"]}
  ]
}
```

`teaser` is one line (max **15 tiles**, the Note width) shown on your plugin's
directory and marketplace cards. `previews` is a list of literal boards, each
declaring its own shape — add one per board family you have composed for; they
become the shape tabs on the plugin detail page.

Registry plugins that a user hasn't installed have no manifest on the box to
read, so FiestaBoard falls back to the rendered copies in the root
`plugin-previews.json` (refreshed by `scripts/sync_plugin_previews.py`). Your
manifest always wins over that seed once the plugin is installed.

Widths are counted in **tiles, not characters**: a color marker such as `{66}`
occupies one flap regardless of how many characters it takes to write, and
closing tags like `{/green}` occupy none. Content must be literal — a
`{{variable}}` reference is rejected, because previews render with no plugin
data to resolve against.

Check your work with `python scripts/validate_plugins.py --verbose`. Transition
plugins do not declare these fields.

See the [plugin guide](https://fiestaboard.app/docs/development/plugin-guide#board-previews)
for the full field reference.

## Settings Options From Live Data (`remote-options`)

When a setting is a choice out of your service's catalog — a ticker, a transit
stop, a station — do not make the user hand-type it into a bare array. Declare
the field as a remote-options field in the manifest and implement one method.
No core change is needed for a new plugin.

```json
{
  "settings_schema": {
    "type": "object",
    "properties": {
      "symbols": {
        "type": "array",
        "title": "Symbols",
        "ui:widget": "remote-options",
        "ui:options": {
          "options_id": "symbols",
          "multiple": true,
          "cache_seconds": 300
        }
      }
    }
  }
}
```

`ui:options` understands these ten keys:

| Key | Meaning |
| --- | --- |
| `options_id` | Which catalog this field wants. `^[a-z][a-z0-9_]*$`, unique across the schema. Required. |
| `depends_on` | Sibling or root property names whose values scope the catalog. |
| `multiple` | Multi-select. Requires `"type": "array"`. |
| `cache_seconds` | How long the UI may reuse the list. Integer, 0–3600. |
| `searchable` | Render a filter box over the options already fetched. Boolean. |
| `server_search` | Send the filter text to `get_options()` as `query`, debounced. Boolean. Turns the box on by itself, so `searchable` may be omitted — but `"server_search": true` with an explicit `"searchable": false` is rejected rather than quietly resolved. |
| `reorderable` | Up/down arrows on the chosen items. Boolean. Requires `multiple`. |
| `allow_custom` | Accept a typed value the catalog does not offer. Boolean. |
| `placeholder` | Trigger placeholder text. String. |
| `labels_field` | Name of a sibling property collecting a short display name per chosen option. String. Requires `multiple`. |

### Forward compatibility: keys from a newer core

**You may use a `ui:options` key that the user's core does not have yet.** A
core that does not recognize a key ignores it, records a warning against your
plugin in `GET /plugins/errors`, and loads the plugin normally. The field still
renders and still calls `get_options()` — it simply goes without whatever that
key was going to add.

This matters because the two halves update on different clocks. Plugin
auto-update runs hourly and is on by default; core updates are a manual image
pull. Your plugin therefore lands on cores older than the one you wrote it
against, routinely. When `disney-parks-times` adopted `labels_field` (added in
core 8.25.0), every board still on 8.24.x would have lost the plugin outright
at the next auto-update, because an unrecognized `ui:options` key used to be a
hard validation error and a manifest that fails validation does not load at
all.

So adopt new grammar freely, but treat it as an enhancement: keep the field
usable for someone whose core ignores the key. Prefer a picker that degrades to
"no custom labels" over one that is meaningless without them.

The forgiveness covers **unknown keys only**. A key core does know, carrying a
value core knows is wrong, is unambiguously your bug and still fails the whole
manifest:

- a malformed value for a known key — `"cache_seconds": "soon"`,
  `"labels_field": true`
- `"ui:widget": "remote-options"` with no `options_id`, or an `options_id` that
  is not `^[a-z][a-z0-9_]*$`
- the same `options_id` declared twice anywhere in the schema
- `depends_on` naming a property that does not exist
- `labels_field` without `multiple`, or naming a non-sibling
- `"multiple": true` on a field that is not `"type": "array"`
- `ui:options` that is not an object at all

The warning names the key and the field path, so a typo (`cache_second`) shows
up in `GET /plugins/errors` and the container log rather than disappearing. If
you meant the key, the warning is the expected cost of shipping ahead of core;
if you did not, it is the typo report. An unrecognized `ui:widget` behaves the
same way and always has.

### Per-choice display names (`labels_field`)

A board row is 22 tiles wide, so "Seven Dwarfs Mine Train" has to be shortened
before it will fit. `labels_field` gives every *chosen* row of a multi-select a
small text box, and collects what the user types into the sibling property it
names — a plain object keyed by the option's value:

```json
{
  "type": "object",
  "properties": {
    "ride_ids": {
      "type": "array",
      "title": "Rides",
      "items": { "type": "integer" },
      "ui:widget": "remote-options",
      "ui:options": { "options_id": "rides", "multiple": true, "labels_field": "custom_names" }
    },
    "custom_names": {
      "type": "object",
      "title": "Custom ride names",
      "additionalProperties": { "type": "string" }
    }
  }
}
```

```python
custom_names = self.config.get("custom_names") or {}
label = custom_names.get(str(ride_id)) or ride.name
```

Rules, all enforced at manifest validation time:

- `labels_field` must be a string naming a property declared **in the same
  object** as the picker. On an array row that means a property of the row, not
  a same-named one at the root
- it requires `"multiple": true` — a single choice is already named by the
  field's own title, and the widget renders no box for it

**Keys are always the value stringified.** Look them up as `str(value)` in
Python, exactly as above: the widget writes `String(value)` whatever the
declared item type is, so integer option values arrive as `"284"`, not `284`.
Indexing with the raw integer happens to work through a JSON round trip in
JavaScript and does not in Python.

Removing a chosen row deletes that one key; reordering rows changes nothing,
because the map is keyed by value rather than by position. A name for a value
the catalog no longer offers is kept, not pruned — the catalog going quiet is
not the user un-choosing anything.

The sibling is an ordinary schema property and the settings form still renders
it as one, so give it a `title` that reads sensibly on its own.

Then implement `get_options()` — one method serves every `options_id`:

```python
from src.plugins.base import Option, OptionsRequest, OptionsResult, OptionsUnavailable

class StocksPlugin(PluginBase):
    def get_options(self, request: OptionsRequest) -> OptionsResult | list[Option]:
        if not self.config.get("api_key"):
            raise OptionsUnavailable("Add an API key first")
        if request.options_id != "symbols":
            raise NotImplementedError(request.options_id)

        matches = search_symbols(request.query, timeout=5)
        return [Option(value=m.ticker, label=m.name, group=m.exchange) for m in matches]
```

Returning a bare list is fine; return an `OptionsResult` when you need
`has_more`/`cursor` paging.

**This is not `fetch_data()`.** `fetch_data` returns board content for items the
user has *already* chosen; `get_options` browses the whole upstream catalog so
they can choose something new. It runs while the settings dialog is open,
potentially on every keystroke, on a plugin that may not be configured yet:

- Be safe when disabled or unconfigured — raise `OptionsUnavailable` rather than
  assuming credentials exist
- Put a timeout on every outbound call
- Never mutate persisted state (no config writes, no cache priming, no
  background threads or connections)

The registry runs `get_options()` on a **throwaway instance** with your stored
config applied, and calls `cleanup()` afterwards — your live instance is never
touched, so a search box cannot disturb a running listener.

A manifest that declares `remote-options` on a plugin that does not implement
`get_options()` still loads, but the mismatch is reported by
`GET /plugins/errors`. An unrecognized `ui:widget`, or an unrecognized
`ui:options` key, is reported the same way and is likewise not fatal — see
[Forward compatibility](#forward-compatibility-keys-from-a-newer-core).

### The HTTP route

The settings form reaches your `get_options()` through one core route:

```text
POST /plugins/{plugin_id}/options/{options_id}
```

It is a POST rather than a GET because `parent` carries arbitrary JSON and
`draft_config` carries credentials — neither belongs in a URL, an access log,
or browser history.

Request body, all fields optional:

| Field | Meaning |
| --- | --- |
| `parent` | Values of the fields this one `depends_on`. |
| `query` | Free text the user has typed. |
| `limit` | Page size. Clamped to 1–1000. |
| `cursor` | Continuation token from a previous result. |
| `refresh` | Bypass the cache. Rate-limited to once a second per question. |
| `draft_config` | Unsaved settings values, layered over the stored config. |

The response always carries the same keys: `plugin_id`, `options_id`,
`options`, `has_more`, `cursor`, `total`, `error`, `cached`, `stale`,
`cache_seconds`.

Things core does for you, so your plugin does not have to:

- **Authorization.** Only `options_id`s your own manifest declares can be
  dispatched; anything else is a 400 and never reaches your code.
- **Off the event loop.** Your method runs on a worker thread with a 20-second
  ceiling, at most four at a time. Still set your own HTTP timeouts — a
  timeout here abandons the *wait*, not your thread.
- **Caching.** Per `ui:options.cache_seconds` (default 300, `0` disables),
  keyed by the full instance id and a fingerprint of the effective config, so
  two differently-credentialed installs never share a list.
- **Sanitisation.** Options are capped at `min(limit, 1000)`; `label` and
  `description` at 200 characters, `preview` at 120, `group` at 80; the whole
  payload at 512KB. An option whose `value` is not a JSON scalar is dropped.
- **Un-masking.** The browser holds sensitive fields as `"***"`; core swaps in
  the stored secret before your method sees the draft config.

What each failure means to the user:

| Your plugin | Response |
| --- | --- |
| raises `OptionsUnavailable` | 200 with `error` set and `options: []` — shown as an inline hint, because "not configured yet" is the normal mid-setup state |
| does not implement `get_options` | 501 |
| raises anything else | 502, or 200 with `stale: true` if a previous answer is cached |
| takes longer than 20s | 504, or 200 with `stale: true` |

Options work while your plugin is **disabled** — users browse the catalog in
order to configure it, before they ever turn it on.

## Mapping A JSON Response Onto Variables (`json-path-mapper`)

When your plugin fetches a document the *user* chooses — an arbitrary JSON or
XML feed — you cannot declare its variables in advance, because you do not know
what is in it. `json-path-mapper` gives that field a helper: the user probes
the endpoint, browses the parsed response as a tree, and clicks a value to turn
it into a template variable.

```json
{
  "mappings": {
    "type": "array",
    "title": "Variable Mappings",
    "ui:widget": "json-path-mapper",
    "ui:options": {
      "probe": {
        "url": "url",
        "format": "format",
        "method": "method",
        "headers": "headers",
        "body": "body"
      },
      "keys": { "variable": "variable", "path": "path", "default": "default" }
    },
    "items": {
      "type": "object",
      "properties": {
        "variable": { "type": "string", "title": "Variable Name" },
        "path": { "type": "string", "title": "Data Path" },
        "default": { "type": "string", "title": "Default Value" }
      },
      "required": ["variable", "path"]
    }
  }
}
```

Neither block is required. Both exist so the widget never has to know your
field names:

| Key | Meaning |
| --- | --- |
| `probe` | Maps each part of the probe request core knows how to send — `url`, `format`, `method`, `headers`, `body` — onto the settings property you keep it in. Omitted parts are not sent. |
| `keys` | Maps each part of a mapping row core knows how to edit — `variable`, `path`, `default` — onto the key you store it under. |

Anything you leave out defaults to the same name as the part itself
(`"url": "url"`, `"variable": "variable"`), which is what a manifest written
before these blocks existed gets.

The template hint under each row (`{{your_plugin.temperature}}`) is built from
the plugin whose settings are open, not from a fixed name.

### What is rejected

The left-hand side of both blocks is *core's* vocabulary, so an unrecognized
entry there cannot be grammar from a newer core — it is a typo, and the field
would silently probe with that part missing. These fail the whole manifest:

- an unknown key inside `probe` or `keys`
- a `probe` or `keys` value that is not a non-empty string
- a `probe` or `keys` that is not an object

An unknown key at the *top level* of `ui:options` stays a warning, exactly as
it is for `remote-options` — see
[Forward compatibility](#forward-compatibility-keys-from-a-newer-core).

### The deprecated name

This widget shipped as `generic-data-mapping-helper`, named after the first
plugin to use it. That name is still accepted and still renders the same
widget, so a manifest does not have to move in lockstep with a core release.
New manifests should declare `json-path-mapper`; a core too old to know the
name warns and falls back to a plain array field rather than refusing to load
the plugin.

## Signing In With OAuth (`oauth`)

A plugin that reads a user's account on another service declares the provider
in its manifest and asks the platform for a token. The platform runs the
sign-in, stores the tokens, refreshes them, and draws the **Account
connection** section in the plugin's settings.

```json
"oauth": {
  "provider_name": "Example Music",
  "flows": ["relay"],
  "authorization_url": "https://example.com/oauth/authorize",
  "token_url": "https://example.com/oauth/token",
  "scopes": ["user-read-currently-playing"]
}
```

```python
def fetch_data(self) -> PluginResult:
    token = self.get_oauth_token()
    if not token:
        return PluginResult(available=False, error="Not signed in. Open this plugin's settings and sign in.")
    response = requests.get(URL, headers={"Authorization": f"Bearer {token}"}, timeout=10)
    ...
```

The full author's guide is published, and is the one place the details live:
[`docs/development/plugin-oauth.md`](../../development/plugin-oauth.md)
(every field, the two flows, whose app signs in, error handling, testing with
`scripts/mock_oauth_provider.py`, and a checklist). How the platform side
works, and what must not change, is in
[`docs/internal/reference/OAUTH.md`](../reference/OAUTH.md).

The rules that are not negotiable:

- **Never hand-roll an OAuth flow or store a token in a plugin.** Call
  `self.get_oauth_token()` on every fetch and use what it returns.
- **Never a client secret in a manifest.** It is refused at load. A secret is
  entered by the user through `client_secret_setting`.
- **`None` means "not signed in or must sign in again".** Return
  `PluginResult(available=False, ...)` and make no request.
- **Set `"fiestaboard_version": ">=9.5.0"`**, and pin the plugin's CI to a
  release that has OAuth.
- **Handle `401`, `403`, and `429` with your own cooldown.** Unavailable
  results are not cached, so without one the provider is called on every
  render.

The reference implementation is
[fiestaboard-plugin--spotify](https://github.com/Fiestaboard/fiestaboard-plugin--spotify).

## Plugin Structure

```text
plugins/my_plugin/
├── __init__.py           # Required: Plugin implementation
├── manifest.json         # Required: Plugin metadata + previews
├── README.md             # Required: Developer documentation
├── docs/                 # Required: User documentation + images
│   ├── SETUP.md          # Setup guide (API keys, configuration)
│   ├── board-display.png # Required: Primary screenshot (hero image)
│   ├── configuration.png # Optional: Config dialog screenshot
│   └── integrations.png  # Optional: Integrations list screenshot
└── tests/                # Required: Plugin tests (>80% coverage)
    ├── __init__.py
    └── test_plugin.py
```

### A plugin must be self-contained

Ship every data file your plugin reads, and never resolve a path outside your
own plugin directory.

The tree above is the **development** layout. Installed from the registry, your
plugin lives one directory deeper:

```text
data/external_plugins/my_plugin/     # where users actually run it
plugins/my_plugin/                   # bundled/dev layout only
```

So a path written against the bundled layout silently resolves somewhere else
once installed:

```python
# WRONG — reaches into the platform. Resolves to data/src/utils/ on a real
# install, so the file is never found and every variable renders "???".
data = Path(__file__).parent.parent.parent / "src" / "utils" / "data.json"

# RIGHT — relative to the plugin, valid in both layouts.
data = Path(__file__).parent / "data.json"
```

This is not hypothetical: the Star Trek Quotes plugin shipped this way for
months, serving `???` to every user, because its data file was never committed
and its fallback pointed at the platform copy.

Three rules follow:

- **Declare your data files** in `manifest.json`, so a broken install is
  rejected before the plugin ever runs:

  ```json
  {
    "id": "star_trek_quotes",
    "data_files": ["quotes.json"]
  }
  ```

  Paths are relative to your plugin directory. Absolute paths and `..`
  segments are rejected — a plugin may only declare files it ships.

- **Commit your data files.** Do not generate or symlink them in CI. If your
  test workflow creates a file the shipped plugin lacks, your suite is testing
  a tree no user has.
- **Do not rely on third-party packages.** The platform does not install a
  plugin's `requirements.txt` (see
  [#1671](https://github.com/Fiestaboard/FiestaBoard/issues/1671)); anything
  beyond the standard library plus the platform's own dependencies will be
  missing at runtime. Vendor it or do without.

### Reloading plugin source

Core reads ordinary Python source directly when importing a plugin and its
local packages. An explicit reload therefore cannot reuse old compiled code
just because source length and modification times match. Existing cache files
are left alone; code and output seed trees can remain read-only.

This applies inside the verified plugin tree. Imports elsewhere, custom import
finders, native extensions and modules shipped only as compiled files keep
their normal behavior, including custom hooks installed by the entry module.
A lazy path hook delegates normal finder selection only within registered
plugin roots; it does not delete caches or change interpreter flags. This
also covers first-party output packages. Importing source costs compilation
and scoped path checks; this is not isolation for imports already running in
another thread or process.

### What a plugin may import from the platform

Self-containment applies to imports as well as to files. The supported
plugin-facing surface is small and deliberately so — everything else in
`src/` is platform internals that get renamed, moved, and deleted without
notice, and without a deprecation window.

| Module | What it gives you |
|---|---|
| `src.plugins.base` | `PluginBase`, `TransitionPluginBase`, `PluginResult`, `TriggerResult`, `PluginInfo`, `Option`, `OptionsRequest`, `OptionsResult`, `OptionsUnavailable`, `normalise` |
| `src.plugins.testing` | `PluginTestCase`, `create_mock_response`, and the other test helpers — tests only |
| `src.plugins.manifest` | Manifest validation helpers (`validate_manifest`, `validate_settings_schema_ui`, `collect_options_ids`) |
| `src.board_chars` | `BoardChars` — the character-code table |
| `src.triggers` | `TriggerPriority` |
| `src.config` | `Config`, for the handful of global settings a plugin legitimately reads (e.g. `Config.GENERAL_TIMEZONE`) |
| `src.devices` | `BoardContext` — the board shape passed to `self.board` |
| `src.oauth.provider` | `validate_provider_block`, `parse_provider_block` — tests only, to validate your manifest's `oauth` block |

Anything not in that table — `src.utils.*`, `src.formatters.*`,
`src.api_server`, `src.templates.*`, `src.pages.*`, the service singletons —
is **not** a plugin API. Importing it works right up until it doesn't.

**This includes your tests.** A plugin extracted out of the FiestaBoard repo
usually leaves its data-source logic behind in `src/utils/`, and its tests
keep importing the platform copy instead of the code the plugin actually
ships. That is a suite testing a module its own users never load, and it
breaks the day the platform deletes the leftover. The Phase 2 config cleanup
removed `src/utils/{air_fog,muni,star_trek_quotes,surf,weather}.py`,
`MessageFormatter.format_muni`, and the `get_*_source()` factories in
`src/utils/{baywheels,traffic,stocks}.py`, and six plugin repos' suites went
red on the import — every one of them in `tests/`, none in production code
(see [#1879](https://github.com/Fiestaboard/FiestaBoard/issues/1879)).

Two rules follow:

- **Test the code you ship.** Import and patch `plugins.<your_id>`, not the
  platform module your logic used to live in. `@patch('src.utils.surf.requests.get')`
  should be `@patch('plugins.surf.requests.get')`.
- **Pin the platform in CI.** A plugin repo's workflow checks out
  `Fiestaboard/FiestaBoard` with no `ref:`, so it floats on the platform's
  default branch and breaks the moment a platform PR merges, with no signal
  beforehand. Pin a `ref:` to a released tag and bump it on purpose.

### How this is enforced

| when | what happens |
|------|--------------|
| **Install** | A plugin that declares a file it does not ship, reads a file that is missing, or needs a package FiestaBoard lacks is **refused**, and the clone is removed. |
| **Update** | The same failure is reported through `GET /plugins/errors` and the Integrations page, but the plugin is **left installed** — an update should not silently pull a working board out from under someone. |
| **Startup** | Every installed plugin is re-checked; findings appear in `GET /plugins/errors`. |
| **Registry review** | `validate_plugins.py --strict` escalates the advisory "reads a file it does not declare" into a failure. |
| **Daily** | `scripts/plugin_health_sweep.py` sweeps every registry plugin and files an issue. |

Run the checks locally before publishing:

```bash
docker compose -f docker-compose.dev.yml exec fiestaboard \
  python scripts/plugin_health_sweep.py --plugin=my_plugin --no-fetch
```

## Documentation Standards

Each plugin has two documentation layers you are responsible for:

| Layer | File | Audience | Purpose |
|-------|------|----------|---------|
| README | `README.md` | Developers, GitHub browsing | How the plugin works, variables, examples |
| Setup guide | `docs/SETUP.md` | End users | Step-by-step setup, screenshots, troubleshooting |

> **Note:** The public docs site at fiestaboard.app (`docs/plugins/<name>.md`) is
> maintained separately by the maintainer team. You do not need to create or update a docs site
> page as part of a plugin contribution.

### README.md Format

Every plugin README must follow this section order:

```markdown
# {Plugin Name} Plugin

{One-sentence description.}

![{Plugin Name} Display](./docs/board-display.png)

**→ [Setup Guide](./docs/SETUP.md)**

## Overview
{2-3 sentences on what the plugin does and why it is useful.}

## Template Variables
### {Group Name}
{Variable table or code block, grouped to match manifest groups}

## Example Templates
### {Template Name}
{Code block with template content}

## Configuration
{Table of settings from settings_schema}

## Features
{Bullet list of key capabilities}

## Author
{Author name}
```

The hero image is always `./docs/board-display.png`, matching the `primary: true` screenshot in the manifest.

### docs/SETUP.md Format

Every plugin setup guide must follow this section order:

```markdown
# {Plugin Name} Setup Guide

{One-sentence description.}

## Overview
**What it does:** {bullet list}
**Prerequisites:** {requirements, or "None - works out of the box!"}

## Quick Setup
### 1. Enable the Plugin
{Steps with optional screenshot: integrations.png}
### 2. Configure {Plugin Name}
{Steps with optional screenshot: configuration.png}
### 3. Create a Board Template
{Example template}
### 4. View on Your Board
{Reference to board-display.png}

## Template Variables
{Variable table}

## Configuration Reference
{Full settings table}

### Environment Variables
{Env var code block if applicable}

## Troubleshooting
{Common issues and solutions}
```

### Image Naming Convention

All plugin images live in `plugins/<id>/docs/` with standardized names:

| Filename | Purpose | Required? |
|----------|---------|-----------|
| `board-display.png` | Primary hero image showing the board output | Yes (for published plugins) |
| `configuration.png` | Plugin config dialog in the web UI | No |
| `integrations.png` | Plugin card on the Integrations page | No |

Additional screenshots use descriptive kebab-case names (e.g., `color-rules.png`, `symbol-picker.png`).

### Screenshots in the Manifest

The `screenshots` field in `manifest.json` makes images programmatically discoverable. Any tool, API, or build process can read the manifest to find a plugin's images without parsing markdown.

```json
{
  "screenshots": [
    {
      "src": "docs/board-display.png",
      "alt": "My Plugin displayed on a Vestaboard",
      "caption": "Default template showing the main output",
      "primary": true
    }
  ]
}
```

| Property | Required | Description |
|----------|----------|-------------|
| `src` | Yes | Relative path from the plugin directory |
| `alt` | Yes | Alt text for accessibility |
| `caption` | No | Human-readable description |
| `primary` | No | Exactly one screenshot should be `true` (used as hero image in galleries and the registry) |

On the docs site (built from the separate [Fiestaboard/fiestaboard.github.io](https://github.com/Fiestaboard/fiestaboard.github.io) repo), **the board itself is no longer a screenshot.** Pages render it live from the `previews` your plugin publishes (see [Board previews](#board-previews)), through a `<BoardShot plugin="your_id" />` component backed by `plugin-previews.json`.

This matters for what you ship: **declare `teaser` and `previews` in your manifest and your documentation draws itself**, in both board colors and every device shape you support, and it updates when you change what the plugin puts on a board. A plugin with no `previews` entry renders nothing there.

Screenshots in `screenshots[]` are still used for anything that is not a board — configuration UI, wiring diagrams, photos of hardware.

---

## Manifest Reference

### Required Fields

| Field | Description |
|-------|-------------|
| `id` | Unique identifier (must match directory name) |
| `name` | Human-readable name |
| `version` | Semantic version (e.g., "1.0.0") |

### Recommended Fields

| Field | Description |
|-------|-------------|
| `description` | Brief description of the plugin |
| `author` | Author name |
| `icon` | Lucide icon name (default: "puzzle") — shown in the editor |
| `category` | Category for grouping: `art`, `data`, `entertainment`, `home`, `transit`, `utility`, `weather` |

### Optional Fields

| Field | Description |
|-------|-------------|
| `repository` | GitHub repository URL |
| `documentation` | Path to documentation file |
| `env_vars` | Environment variables the plugin uses |
| `settings_schema` | JSON Schema for configuration UI |
| `variables` | Variable declarations with optional metadata and groups |
| `max_lengths` | Max character lengths (alternative to per-variable `max_length`) |
| `color_rules_schema` | Schema for dynamic color rules (see [Color Rules](#color-rules)) |
| `min_refresh_seconds` | Hard floor for refresh interval |
| `live_data` | When `true`, bypasses caching entirely — `fetch_data()` is called on every render tick. Use for clocks, animations, or anything driven by the current time. Defaults to `false`. |
| `screenshots` | Array of screenshot entries for galleries, docs, and the registry (see Documentation Standards) |
| `plugin_type` | `data` (default), `transition`, or `output` (beta — see below) |

#### Output plugins (`plugin_type: "output"`, beta)

An output plugin drives a display device instead of producing content. It
subclasses `OutputPluginBase` (`from src.plugins import OutputPluginBase`),
is instantiated **once per board** (`cls(board_id, output_config)`), and
implements at least `write(frame, *, native, cancel) -> WriteResult`; core
keeps the send lock, floor (keyed by your `device_key()`), dedupe and
transitions. The manifest carries an `output` block — `output_api` (currently
`1`), `device_models` (FiestaUI DeviceModel objects or built-in ids, inline or
`{"$ref": "output/device-models.json"}` listed in `data_files`), an optional
`character_set`, `delivery`, `min_interval_ms`, `read_back`,
`native_transitions`, and the `settings_schema` of each board's settings
(mark credentials `"secret": true`). Output plugins declare no `variables`,
`teaser` or `previews`; registry repos use the `fiestaboard-output--` prefix.
No opt-in gates an output plugin: since settings v7 every installed one can
drive a board, and the **Displays** page's **Marketplace** tab lists them all
(installed, bundled with the image, and registry entries with
`"plugin_type": "output"`). The
in-repo test kit is `tests/fixtures/plugins/recording_output`; the contract
is described in `src/outputs/plugin_base.py` and
`src/outputs/output_manifest.py`. The published author guide is
`docs/development/output-plugins.md` (with `output-stream-api.md` for pull
viewers and `integrations-overview.md` as the landing page): keep it in step
when the contract changes.

Talk to the device **only** through `self.http` (`get`/`post`/`put`/
`delete`, the `requests` keywords you know): it refuses hosts outside
`FIESTABOARD_OUTPUTS_ALLOW_HOSTS` before a socket opens, applies `(connect,
read)` timeouts when you give none, never follows redirects, and stops at
the next request once the write is cancelled. Pass `setup=True` for a
request that is not the board write itself (a reset, a brightness command).
The conformance suite fails a plugin that opens its own connections.

What core resolved for the board is on the instance: `self.device_model`
(the FiestaUI model dict), `self.character_set` (materialised) and
`self.board_geometry` (`(rows, cols)`). Everything you need to render comes
from `src.plugins`: `BoardToken`, `cells_from_codes`, `layout_message`,
`rasterize`, `plan_transition`, `transition_frames`,
`resolve_led_transition`, `led_flip_seed`, `led_spec_for_model`. An LED
plugin overrides `write_cells` to receive rich frames and
`write_transition(before, after, transition, *, cancel)` to animate each
change with the board's resolved LED transition — the flip FiestaUI
previews.

Outputs may optionally implement device-owned page rotation through
`sync_native_playlist(playlist, *, cancel) -> WriteResult`. Core calls this
only when the board's `output_config.native_rotation` is the literal boolean
`true` and the method is overridden. The default remains ordinary writes.
See [the native rotation contract](../../development/output-plugins.md#native-page-rotation)
for snapshots, selection feedback, cleanup, cancellation, and recovery rules.

`output_api` is a hard gate, applied three times: the update check never
offers a commit whose manifest declares an `output_api` this core does not
implement; an update that fails verification or does not load is **rolled
back** to the commit it replaced (data plugins stay installed and report
the error); and at load, an installed copy that cannot run falls back to the
image's seed copy, if FiestaBoard ships one, with an error on
`GET /plugins/errors`. An output plugin a board uses cannot be uninstalled.
A release that was rolled back is remembered by commit and not offered again
until a newer commit appears.

External-plugin uninstall stages code before committing config removal and
retires live objects only after that commit. See [uninstall and recovery
boundaries](./PLUGIN_UNINSTALL.md) for failure handling, retained code caches
and the limits of crash recovery.

The updater holds the plugin's directory fence from reading its previous
commit through verification, reload and any rollback. Install verification
uses the same fence, including an install over an existing copy. Nested clone
operations can acquire it again on the owning thread; another plugin's update
remains independent. This coordinates source mutations in one process. It
does not make running plugin file reads, other processes, or the registry's
later load after a separate install call part of the same transaction.

Core does not trust a write to return. Each `write`/`write_sequence` gets 30 s
(lower it with `output.write_timeout_ms`; it cannot be raised): past that,
core stops waiting, fails the write and fires `cancel` — so honour `cancel` in
every wait. Three failed writes in a row (raised, timed out, or
`success=False`; a partial write does not count) open a circuit breaker for
that device (`device_key()`): writes are refused for 300 s without calling
the plugin, and the board's send error says why.

Boards for an output plugin are created with
`POST /outputs/{output_id}/boards` — `{"device_model": "<one you declare>",
"output_config": {...}, "name": "...", "geometry": {...}}`. The board's
character grid comes from the device model: a `pixels` model fits as many
glyphs of its LED font as the matrix holds (a 64×64 Pixoo at 3×5 is 10×16); a
`panel` or `note_array` model takes `geometry` (`rows`/`cols`, or
`notes_wide`/`notes_tall`). A model below its floor — the 3×15 Note, or
1×5 for a `pixels` model (a 64×64 Pixoo at 5×7 is 8×10) — is refused (400),
never enlarged, so declare only models that reach it.

**The board settings screen** is rendered from the manifest, never from
plugin JS. The `settings_schema` may group fields and hide them, with three
core widgets on top of the usual ones:

- `"ui:sections": [{"id", "title", "fields": [...], "collapsible"?, "collapsed"?}]`
  on the schema root groups properties (each in at most one section; the
  rest render first).
- `"ui:visible_when"` on a property shows it only when its siblings match.
  The whole grammar: `{"field": value}` (equals), `{"field": [v1, v2]}` (one
  of), several pairs (all hold), `{"not": cond}`, `{"any": [cond, ...]}`.
  Values are JSON scalars compared without coercion (`true` is not `1`); an
  absent field reads as its `default`, else `null`. A hidden field is not
  validated. A name starting with `@` reads the board, not a sibling:
  `@device_type`, `@device_model` (`null` with no board). Python
  (`src/plugins/settings_ui.py`) and the web
  (`web/src/lib/visible-when.ts`) run the same vectors
  (`web/src/lib/visible-when.cases.json`).
- `"ui:widget": "mode-cards"` (a string `enum` as selectable cards;
  `ui:options.cards: [{value, title, description}]`), `"tile-grid"` (an
  array of `{row, col, ...}` items; `ui:options.rows_field`/`cols_field` name
  the integer properties that size it, or `layout: "board"` the board's own
  tile layout; `item_actions` run on one tile from its dialog;
  `unique_fields` warn on repeats) and `"device-picker"` (a string filled
  from a discovery; `ui:options.action` defaults to `discover`,
  `value_key` to `ip`; its button is named by that action's `label`. Every
  other scalar a found device carries (a Pixoo's `host`, `mac`) reaches the
  web UI under the device's `fields`: `value_key` is read there first, and
  picking the device also fills the same-named settings).

An output may use only the widgets of its `output_api` major (an unknown one
is an error, not a warning). `output.actions` declares the screen's buttons:
`[{"id", "label", "description"?, "input_schema"?, "result_fields"?,
"visible_when"?, "auto_apply"?}]` (`visible_when` in the field grammar;
`auto_apply` applies a detected geometry without asking).
`test_connection`, `discover`, `identify` and `detect_geometry` call your
`check_connection()`, `discover(timeout)`, `identify()` and
`detect_geometry()`; any other id calls `action_<id>(inputs)` (or override
`run_action(action, inputs)`; an output that needs more overrides the class
method `handle_action(ctx)`, whose `ActionContext` lends a throwaway
instance, the board's live one under its send lock, a reader and a
re-send — see `docs/development/output-plugins.md`). Return an `ActionOutcome(status, message,
guidance, fields, geometry, devices)`; mark a credential you hand back
`ActionField(value, secret=True)` and declare it in `result_fields`
(`{"token": {"secret": true, "fills": "token"}}`) — core never logs it.
Actions run on a throwaway instance (closed afterwards) through
`POST /outputs/{output_id}/actions/{action}` (draft settings, before the board
exists) or `POST /boards/{board_id}/actions/{action}` (a saved board; `"***"`
in edited settings is restored from storage). `GET /outputs` lists every
installed output with its schema and actions; `GET /outputs/available` adds
the seed's loadable outputs and the registry's `plugin_type: "output"`
entries, and `POST /outputs/{output_id}/install` installs one (offline from
the seed, else through the registry install path) — the setup wizard's first
step uses both (`src/outputs/install.py`).

Every output plugin repo runs the shared conformance suite in its CI:
`OutputConformanceSuite(plugin_dir, factory, config).assert_conformant()`
from `src/outputs/conformance.py`, where `factory(board_id, config,
transport)` just builds the plugin: the suite routes its `self.http` to the
suite's `FakeTransport`. It checks the manifest and character set, the
geometry floor (3×15; 1×5 for a `pixels` model), no network at import, a stable credential-free
`device_key()`, the send floor, that device traffic goes through
`self.http`, `WriteResult` shapes (including partial writes; `setup=True`
requests are not counted as the board write), cancellation, sequence
uploads and `check_connection()`. The
module docstring has a complete example; core runs it against the test kit
in `tests/test_output_conformance.py`.

First-party outputs are pinned in `outputs.lock.json` (repo URL, commit,
`output_api`, tree digest; `"loadable": false` for a repo carried for its
device data only) and baked into the image's read-only seed by
`scripts/seed_outputs.py` (`src/outputs/seed.py`). To bump a pin: check out
the new commit cleanly, run `python scripts/seed_outputs.py digest <dir>` for
`tree_sha256`, update the entry, and let CI's image build fetch and verify it.

#### `live_data` vs `min_refresh_seconds`

Use `live_data: true` when your plugin's output is derived entirely from the current time — clocks, countdowns, animations — and stale data would produce a wrong display. The platform calls `fetch_data()` every render tick, so there is no cache at all.

Use a short `min_refresh_seconds` (e.g., `5` or `10`) when your plugin calls an external API that changes frequently. The cache still exists; `min_refresh_seconds` just sets a floor so the user can't accidentally DDoS the API by setting a zero refresh. If you use `live_data: true` with an external API, every render tick hits the network — avoid this.

> **Rule of thumb:** if `fetch_data()` reads from `datetime.now()` only, use `live_data`. If it calls a network endpoint, use `min_refresh_seconds` with a sensible floor instead.

### env_vars

`env_vars` is an array of environment variables the plugin reads at runtime. Each entry accepts the following fields:

| Field | Required | Type | Description |
|-------|----------|------|-------------|
| `name` | Yes | string | The environment variable name (uppercase, underscores) |
| `required` | No | boolean | Whether the plugin fails without this variable |
| `description` | No | string | What the variable controls; include UI alternative if one exists |
| `default` | No | string | Value used when the variable is absent |

```json
{
  "env_vars": [
    {
      "name": "MY_PLUGIN_API_KEY",
      "required": false,
      "description": "API key for the data provider (can also be set in the UI)"
    },
    {
      "name": "MY_PLUGIN_TIMEZONE",
      "required": false,
      "description": "IANA timezone (e.g., America/New_York)",
      "default": "America/New_York"
    }
  ]
}
```

> **Tip:** Prefer UI configuration over environment variables for settings that change often — environment variables are a good fallback for secrets that must come from a secrets manager, or for values shared across multiple plugins (e.g., a shared `TIMEZONE`).

### Settings Schema

Use JSON Schema to define configuration fields:

```json
{
  "settings_schema": {
    "type": "object",
    "properties": {
      "api_key": {
        "type": "string",
        "title": "API Key",
        "description": "Get your key from example.com",
        "ui:widget": "password"
      },
      "refresh_seconds": {
        "type": "integer",
        "title": "Refresh Interval",
        "default": 300,
        "minimum": 60
      }
    },
    "required": ["api_key"]
  }
}
```

#### UI Widgets

- `password` - Masked input for secrets
- `textarea` - Multi-line text
- `select` - Dropdown (automatic for `enum` fields)
- `array-input` - Array of items
- `datetime` - Date/time picker
- `timezone` - Timezone selector
- `page-picker` - Choose an existing page
- `remote-options` - Choices from your own `get_options()` — see [Settings Options From Live Data](#settings-options-from-live-data-remote-options)
- `json-path-mapper` - Probe a URL and map paths in the response onto variables — see [Mapping A JSON Response Onto Variables](#mapping-a-json-response-onto-variables-json-path-mapper)

### Color Rules

`color_rules_schema` lets you declare which variables support automatic color coding. When a rule fires, FiestaBoard prepends a color tile before the variable value in the template. No plugin code is needed — the template engine handles it automatically.

```json
{
  "color_rules_schema": {
    "status": {
      "type": "threshold",
      "description": "Color based on status value",
      "default_rules": [
        { "condition": "==", "value": "OK",      "color": "green"  },
        { "condition": "==", "value": "WARNING",  "color": "yellow" },
        { "condition": "==", "value": "CRITICAL", "color": "red"   }
      ]
    },
    "temp_f": {
      "type": "threshold",
      "description": "Color based on temperature",
      "default_rules": [
        { "condition": ">=", "value": 90, "color": "red"    },
        { "condition": ">=", "value": 70, "color": "yellow" },
        { "condition": "<",  "value": 70, "color": "blue"   }
      ]
    }
  }
}
```

Each top-level key is a variable field name. The value is an object with:

| Key | Required | Description |
|-----|----------|-------------|
| `type` | No | Informational label (e.g., `"threshold"`, `"exact"`) — not enforced by the engine |
| `description` | No | Human-readable description shown in the UI |
| `default_rules` | No | Array of rule objects used when the user has not set custom rules |

Each rule object has three fields:

| Field | Description |
|-------|-------------|
| `condition` | Comparison operator: `==`, `!=`, `>`, `<`, `>=`, `<=` |
| `value` | The value to compare against (number or string) |
| `color` | Color name: `red`, `orange`, `yellow`, `green`, `blue`, `violet`, `white`, `black` |

Rules are evaluated in order. The first rule that matches fires; the rest are ignored. Numeric operators (`>`, `<`, `>=`, `<=`) coerce both sides to float before comparing. `==` and `!=` always do case-insensitive string comparison.

#### How it works in templates

Color is applied automatically when the variable is rendered. Use the variable as normal:

```jinja
{{my_plugin.status}}
{{my_plugin.temp_f}}°F
```

If the `status` value is `"WARNING"`, the output on the board is a yellow tile followed by `WARNING`. No special template syntax is required.

> **Note:** A colored line takes 2 characters of width (the tile + a space), which reduces the space available for the variable value. FiestaBoard accounts for this automatically in max-length calculations.

#### User overrides

Users can configure their own color rules through the FiestaBoard web UI, per field. When custom rules exist they replace the `default_rules` entirely. The `color_rules_schema` tells the UI which fields are eligible for color customization.

If you omit `default_rules`, the field still appears in the color-rules UI but starts with no rules applied.

## Plugin Implementation

Your plugin must inherit from `PluginBase`:

### PluginBase Methods

| Method | Required | Description |
|--------|----------|-------------|
| `plugin_id` | Yes | Property returning the plugin ID; must match `manifest.json` `id` |
| `fetch_data()` | Yes | Return a `PluginResult` with the data dict for templates |
| `validate_config(config)` | No | Return a list of error strings; empty list means valid |
| `on_config_change(old, new)` | No | Hook called after settings are updated |
| `get_formatted_display()` | No | Legacy hook — not called by the platform; see note below |
| `cleanup()` | No | Release resources the instance owns (threads, connections). Called when the plugin is unloaded, deleted, or replaced by a reload — on a background thread, so it may overlap the replacement instance and must not block |
| `check_triggers()` | No | Return a list of `TriggerResult` if `supports_triggers` is set |
| `receive_payload(payload, headers, raw_body)` | No | Handle inbound webhooks (raise `PermissionError` → 403, `ValueError` → 400) |

During reload, the loader cleans up the object it owns; the registry does not
retire that same object a second time. Distinct registry objects and named
instances still receive their own cleanup. This does not suppress cleanup
across separate disable and enable operations.

### Properties and helpers

Access settings and metadata through these properties on `PluginBase`:

| Member | Kind | Description |
|--------|------|-------------|
| `self.config` | property | Current settings dict (call `.get("key", default)` on it) |
| `self.manifest` | property | Parsed `manifest.json` as a dict |
| `self.info` | property | `PluginInfo` dataclass with `id`, `name`, `version`, `author`, etc. |
| `self.enabled` | property | Whether the plugin is currently enabled |
| `self.refresh_seconds` | property | Effective refresh interval (clamped to `min_refresh_seconds`) |
| `self.resolve_config_variables(extra_variables=None, timezone=None)` | method | Resolved copy of config with `{{var}}` strings interpolated |
| `self.get_resolved_config_value(key, default=None, ...)` | method | One resolved value from the config |
| `self.get_url(key="url", default="", ...)` | method | Resolved string setting (for HTTP endpoint fields) |
| `self.get_settings_schema()` | method | The `settings_schema` block from the manifest |
| `self.get_env_vars()` | method | The `env_vars` array from the manifest |
| `self.clear_cache()` | method | Force a fresh `fetch_data()` on the next `get_data()` |

Clearing the cache also invalidates results from fetches already in flight:
they are not returned as available or republished into the cache. Calling
`clear_cache()` inside `fetch_data()` therefore discards that fetch too. Use
it from a change callback when older work must be discarded; do not call it
inside every fetch expecting that fetch's value to remain available.

> **Heads up:** The base class does **not** expose a `self.get_config(...)` method — call `self.config.get(...)` instead.

### PluginResult

Return this from `fetch_data()` (see `src/plugins/base.py`):

```python
@dataclass
class PluginResult:
    available: bool                              # True if data fetched successfully
    data: dict[str, Any] | None = None           # Template variables
    error: str | None = None                     # Error message
    formatted_lines: list[str] | None = None     # Pre-formatted display (line count matches board height)
```

### Pre-formatted content: `formatted_lines` vs `get_formatted_display()`

Both `PluginResult.formatted_lines` and the `get_formatted_display()` method appear to serve the same purpose. Here is when each one applies.

**`PluginResult.formatted_lines` is the correct approach for new plugins.** Set it inside `fetch_data()` when you want the platform to render pre-formatted lines instead of passing raw data through the template engine.

The number of lines must match the target board's row count, which ranges from 3 (a Note, or a 1×1 array) to 24 (an 8×8 array) — see [Board awareness](#board-awareness-selfboard). `src/displays/service.py` joins the list with `\n`; **no truncation to the board height happens at the platform level**, so emitting more lines than the board has is the plugin's bug to avoid. Read `self.board.height` to produce the right count:

```python
def fetch_data(self) -> PluginResult:
    height = self.board.height if self.board else 6
    lines = self._build_display(height)   # returns a list of `height` strings
    return PluginResult(
        available=True,
        data={"summary": lines[0]},   # template variables still work alongside formatted_lines
        formatted_lines=lines,
    )
```

When `formatted_lines` is present, the template engine is bypassed entirely for that render.

**`get_formatted_display()` is not called by the platform.** The base class defines it as an optional override, and two bundled plugins (`date_time`, `countdown`) implement it, but no part of the platform render pipeline invokes it. It exists as a standalone utility that tests and external tools can call directly — not as an integration point for board rendering.

> **Rule of thumb:** return your formatted lines in `PluginResult.formatted_lines` from `fetch_data()`. Do not implement `get_formatted_display()` in new plugins — the platform will never call it.

## Triggering Pages from a Plugin

Most plugins are passive — they provide template variables that get rendered on a schedule. **Triggers** let a plugin push a page to the board the moment something happens: a doorbell ring, a weather alert, a flight landing, the dryer finishing. The trigger wins over the scheduled or manually-selected page until it expires (or the user changes the page).

A few real examples of when a trigger is the right tool:

- A doorbell plugin fires a `"Someone at the door"` page when its webhook receives a press.
- A weather plugin fires a severe-storm alert whenever a new NWS warning lands.
- A countdown plugin fires a `"T-minus 60 seconds"` page in the final minute before zero.

If your plugin just polls and displays steady-state data (weather, transit, stocks), you don't need triggers — return data from `fetch_data()` and let users put it on a page.

There are two ways to surface a trigger:

1. **Poll**: override `check_triggers()` and the display loop evaluates it every tick.
2. **Push**: call `self.fire_trigger(...)` from `receive_payload()` (or any other event handler) the moment something happens.

### 1. Declare trigger support in the manifest

Set `supports_triggers: true` at the top level of `manifest.json`. Without this flag the trigger service skips your plugin entirely, even if you override `check_triggers()` or call `fire_trigger()`.

```json
{
  "id": "doorbell",
  "name": "Doorbell",
  "version": "1.0.0",
  "supports_triggers": true,
  "settings_schema": {
    "type": "object",
    "properties": {
      "refresh_seconds": {
        "type": "integer",
        "default": 60,
        "minimum": 10
      }
    }
  }
}
```

When `supports_triggers: true`, the manifest loader **auto-injects** a `trigger_page_id` field into the plugin's effective `settings_schema` so it shows up as a page-picker in the configuration UI. You no longer have to hand-roll the field. If you need a custom title or description, declare `trigger_page_id` explicitly in `settings_schema.properties` — your override wins and the auto-injection is suppressed.

### 2. Implement `check_triggers()` on your plugin

`PluginBase` defines `check_triggers()` with a no-op default. Override it to evaluate your conditions and return a list of `TriggerResult` objects. Only entries with `triggered=True` activate; `triggered=False` entries are ignored (returning a non-firing result is fine — handy for state-machine clarity).

```python
from src.plugins.base import PluginBase, PluginResult, TriggerResult
from src.triggers import TriggerPriority


class DoorbellPlugin(PluginBase):
    @property
    def plugin_id(self) -> str:
        return "doorbell"

    def fetch_data(self) -> PluginResult:
        # Passive data — used when no trigger is active.
        return PluginResult(available=True, data={"last_ring": self._last_ring_iso()})

    def check_triggers(self) -> list[TriggerResult]:
        ring = self._pending_ring()  # your own state, e.g. from receive_payload()
        if ring is None:
            return []

        return [
            TriggerResult(
                triggered=True,
                trigger_id=f"doorbell_ring_{ring.id}",   # stable per event — see dedup notes
                priority=TriggerPriority.URGENT,         # see priority scale below
                duration_seconds=45,                      # auto-expires after this
                data={
                    "visitor": ring.visitor_label,        # available as {{doorbell.visitor}}
                    "timestamp": ring.timestamp_iso,
                },
                message="Someone at the door",            # fallback if no trigger_page_id
            )
        ]
```

The `TriggerResult` fields are defined in `src/plugins/base.py`:

| Field | Type | Default | Purpose |
|-------|------|---------|---------|
| `triggered` | bool | (required) | Whether the trigger fires. `False` entries are ignored. |
| `trigger_id` | str | `""` | Stable identifier. Same id replaces the prior trigger (dedup). Defaults to the plugin id when omitted on a `fire_trigger()` call. |
| `priority` | int \| `TriggerPriority` | `0` | Higher wins when multiple triggers are active simultaneously. Prefer the `TriggerPriority` enum (see below). |
| `duration_seconds` | int | `30` | How long the trigger stays active before auto-expiring. |
| `data` | dict \| None | `None` | Template context exposed as `{{<plugin_id>.*}}` when rendering `trigger_page_id`. |
| `message` | str \| None | `None` | Plain-text fallback sent to the board if no `trigger_page_id` is configured. |
| `formatted_lines` | list[str] \| None | `None` | Pre-formatted board content; takes precedence over `message`. Line count must match the board height (3–24 depending on the board) — use `self.board.height if self.board else 6`. |

#### Priority scale: `TriggerPriority`

Use the published `TriggerPriority` enum (`src/triggers/priority.py`) so triggers from different plugins compose predictably:

| Tier       | Value | When to use                                                    |
|------------|------:|----------------------------------------------------------------|
| `AMBIENT`  |    10 | Passive surfacing (e.g. "now playing" updates).                |
| `NOTABLE`  |    50 | Worth interrupting the current page (e.g. weather alert).      |
| `URGENT`   |    80 | Must surface immediately (e.g. doorbell, garage left open).    |
| `CRITICAL` |   100 | Safety / security override (e.g. smoke alarm, severe weather). |

Raw integers still work for backwards compatibility (`priority=42`), but plugins **should prefer the enum** so the ecosystem stays predictable.

### 3. Push pattern — `fire_trigger()` from `receive_payload`

Webhook-driven plugins shouldn't have to wait for the next polling tick. Call `self.fire_trigger(...)` directly from `receive_payload`:

```python
from src.plugins.base import PluginBase, PluginResult, TriggerResult
from src.triggers import TriggerPriority


class WebhookDoorbellPlugin(PluginBase):
    @property
    def plugin_id(self) -> str:
        return "doorbell"

    def fetch_data(self) -> PluginResult:
        return PluginResult(available=True, data={})

    def receive_payload(self, payload, headers, raw_body=b""):
        self.fire_trigger(
            TriggerResult(
                triggered=True,
                trigger_id=f"ring_{payload['event_id']}",
                message="DOORBELL",
                priority=TriggerPriority.URGENT,
                duration_seconds=60,
                data={"who": payload.get("visitor")},
            )
        )
```

`fire_trigger()` resolves the active `TriggerService` singleton (the same one the display loop uses), so the board reflects the event on the next render — no waiting for the next polling tick. It is a no-op when:

- the plugin's manifest doesn't set `supports_triggers: true`,
- the passed `TriggerResult.triggered` is `False`, or
- the trigger id has been user-dismissed (suppression is honoured exactly like `check_triggers()`).

If `trigger_id` is omitted it defaults to the plugin id so simple fire-and-forget handlers don't collide on an empty key.

### 4. Lifecycle: when triggers fire and what they replace

The display loop ticks at the configured polling interval. Each tick, **before** evaluating the scheduled or manual page, it calls `check_triggers()` on every enabled plugin where `supports_triggers` is `true`. The order of operations:

1. **Silence mode wins.** If the board is in silence mode, triggers are *not* evaluated — no plugin code runs at all. The silence indicator stays on the board.
2. **Each trigger-capable plugin is asked.** `check_triggers()` is called; any returned `triggered=True` results are recorded in the `TriggerService`.
3. **Highest-priority non-expired trigger is selected.** Ties are broken by insertion order. Expired triggers (older than their `duration_seconds`) are dropped first.
4. **The page is chosen.** In priority order:
   - If the plugin's config has `trigger_page_id` set and that page exists and is a `template` page, it is rendered with `{plugin_id: trigger.data}` as template context — so a doorbell trigger with `data={"visitor": "UPS"}` makes `{{doorbell.visitor}}` resolve to `"UPS"` in that page.
   - Else, if the `TriggerResult` has `formatted_lines`, those are sent as-is.
   - Else, if it has `message`, that text is sent.
   - Else, fall through to the normal scheduled/manual page.
5. **The previously-displayed page is replaced.** When the trigger expires (or is dismissed), the next tick falls through to the scheduled/manual page automatically — no special handling needed.

#### Dedup

Re-emitting a `TriggerResult` with the same `trigger_id` *replaces* the existing active trigger (same id, refreshed `activated_at` and `duration_seconds`). This means it's safe — and expected — to keep returning the same trigger every tick while the underlying condition holds. The board doesn't flicker because the `TriggerService` only sends content to the board when the rendered content actually changes.

Pick `trigger_id` values that are **stable per event** (e.g. `"doorbell_ring_<event_uuid>"`, `"storm_alert_<nws_id>"`). Using a fixed string like `"doorbell"` works too, but means a second ring within the duration window can't visibly re-fire — it just refreshes the existing trigger's clock.

#### User override

If the user manually changes the page (e.g. via the "Change Page" button on the home screen), every active trigger is dismissed *and* suppressed for the remainder of its natural duration (`dismiss_active_for_user_override()` in `src/triggers/service.py`). A plugin can keep returning the same `TriggerResult` every tick — it won't re-activate until the suppression window lapses. This is what makes manual page changes "stick" against a chatty plugin.

#### Rate limiting

The trigger service does not rate-limit firing — that's your plugin's job. The simplest pattern is to track the last-fired timestamp per condition and return `[]` until enough time has passed.

### 5. Inspecting and controlling triggers via the API

The platform exposes triggers over HTTP for the UI and external systems:

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/triggers` | List all active triggers (sorted by priority desc). |
| `GET` | `/triggers/active` | Return the single highest-priority active trigger, or `null`. |
| `POST` | `/triggers/{trigger_id}/dismiss` | Remove a specific trigger. |
| `POST` | `/triggers/clear` | Remove all active triggers. |
| `POST` | `/triggers/check` | Force an immediate evaluation of every trigger-capable plugin. |

`POST /triggers/check` is useful in tests and for external systems that want to force an evaluation pass. For webhook-driven plugins, prefer `self.fire_trigger(...)` from `receive_payload()` — it's a direct in-process call and avoids the HTTP round-trip.

### 6. Common patterns

**Event-on-state-change.** Compare the latest fetched state against the previous one and fire when something crosses a boundary. Don't fire on every tick the condition is true — track the transition.

```python
def check_triggers(self) -> list[TriggerResult]:
    current = self._read_sensor()
    if current == self._last_state:
        return []
    self._last_state = current
    if current != "alert":
        return []
    return [TriggerResult(
        triggered=True,
        trigger_id=f"sensor_alert_{current.event_id}",
        priority=TriggerPriority.NOTABLE,
        duration_seconds=120,
        data={"reading": current.value},
    )]
```

**Threshold alert.** Fire when a numeric value crosses a configured threshold and stay active until it recovers.

**Webhook-driven.** Override `receive_payload()` to handle an incoming webhook and call `self.fire_trigger(...)` directly — no need to wait for the next polling tick or hit `POST /triggers/check`.

**Scheduled interrupt.** A countdown plugin can fire a high-priority trigger in the final minute before an event so the board interrupts whatever else is showing.

### Gotchas

- ❌ **Don't fire on every tick without a stable `trigger_id`.** Without an id the trigger replaces itself anyway, but using event-derived ids makes dedup, dismiss, and API inspection sane.
- ❌ **Don't return `triggered=True` for steady-state data.** Triggers preempt the user's scheduled page. Reserve them for genuine events.
- ❌ **Don't raise from `check_triggers()` and assume the loop handles it gracefully.** It does (`src/triggers/service.py:235-239`), but the error is silently logged — your trigger just stops firing. Catch and log inside the method if you need visibility.
- ❌ **Don't store secrets or PII in `TriggerResult.data`.** It's exposed via `GET /triggers` and the page template engine.
- ❌ **Don't expect triggers to fire during silence mode.** They're explicitly suppressed.
- ⚠️ **Prefer `TriggerPriority` over raw integers.** Raw `priority=42` still works, but the enum (`AMBIENT`/`NOTABLE`/`URGENT`/`CRITICAL`) is the published scale and keeps triggers from different plugins composing predictably.

## Testing Your Plugin

**All plugins must include tests with a minimum of 80% code coverage.** CI will fail if coverage is below this threshold.

### Test Directory Structure

```text
plugins/my_plugin/tests/
├── __init__.py       # Required (can be empty)
├── conftest.py       # Test fixtures
└── test_plugin.py    # Test cases (must start with test_)
```

### What to Test

1. **Plugin ID** matches directory name
2. **Successful data fetch** returns expected variables
3. **Missing/invalid config** returns appropriate errors
4. **Network errors** are handled gracefully
5. **Config validation** catches invalid input
6. **Variable output** matches manifest declarations
7. **Manifest metadata** has descriptions and valid groups (if using rich format)

### Running Tests

```bash
# Single plugin
python scripts/run_plugin_tests.py --plugin=my_plugin

# All plugins
python scripts/run_plugin_tests.py

# With verbose output
python scripts/run_plugin_tests.py --verbose

# Without coverage enforcement (for development)
python scripts/run_plugin_tests.py --no-coverage
```

### Coverage Requirements

| Requirement | Value |
|-------------|-------|
| Minimum coverage | **80%** |
| Coverage scope | Per-plugin (not global) |
| CI enforcement | Yes - builds fail below threshold |

## Best Practices

### Error Handling

```python
def fetch_data(self) -> PluginResult:
    try:
        data = self._call_api()
        return PluginResult(available=True, data=data)
    except requests.RequestException as e:
        logger.warning(f"Network error: {e}")
        return PluginResult(available=False, error="Network unavailable")
    except Exception as e:
        logger.exception("Unexpected error")
        return PluginResult(available=False, error=str(e))
```

### Configuration

Prefer UI configuration over environment variables. Settings live on `self.config`:

```python
def fetch_data(self) -> PluginResult:
    api_key = self.config.get("api_key") or os.getenv("MY_PLUGIN_API_KEY")
```

For settings that contain `{{date}}` / `{{year}}` placeholders (e.g. dynamic URLs), use `self.get_resolved_config_value("api_url")` or the URL-specific shortcut `self.get_url("api_url")`.

### Logging

```python
logger.debug("Detailed info for debugging")
logger.info("Plugin initialized successfully")
logger.warning("Non-critical issue occurred")
logger.error("Failed to fetch data")
```

## Plugin Updates

External plugins installed from the registry or a git URL are updated automatically. A background task in `src/api_server.py` polls every hour, calls `registry.check_for_updates()`, and — when the user's **Auto-update plugins** setting is on — silently pulls the latest commit for any plugin that has changed.

The behaviour is controlled by the **Auto-update plugins** switch in the Integrations page header (beside **Check for updates**; it was a Settings card before 10.0). Users can choose between automatic application and a manual flow that surfaces the available update on the Integrations page (per-plugin update button or the bulk "Apply all updates" action).

For plugin authors this means users on the default settings will receive fixes and new variables shortly after changes land on the plugin's default branch. Keep the default branch stable — breaking changes should be gated behind a version bump in `manifest.json`.

## Publishing to the Plugin Registry

The FiestaBoard plugin registry (`plugin-registry.json` at the repository root) is the catalog that powers the Integrations page. When a user clicks "Install", FiestaBoard clones the matching repository into its `external_plugins/` directory and loads it alongside built-in plugins.

**There is no automatic discovery.** Your repository will not appear on the Integrations page unless an entry is added to `plugin-registry.json`. The `fiestaboard-plugin--{name}` naming convention is required, but following the convention alone is not enough — you must also open a PR.

### Naming convention

Repository names must match:

```text
fiestaboard-plugin--{name}
```

The `{name}` part is lowercase and hyphenated. FiestaBoard derives the plugin id by replacing hyphens with underscores, so `fiestaboard-plugin--my-cool-plugin` produces the plugin id `my_cool_plugin`. That id must match the `id` field in your `manifest.json`.

> **Note:** Users can also install any public git repo directly by URL from the Integrations page, without the naming convention. Registry listing is only needed for your plugin to appear in the built-in catalog.

### Submission process

Open a pull request against the FiestaBoard repository that adds one entry to the `plugins` array in `plugin-registry.json`. Keep entries alphabetical by `id`:

```json
{
  "id": "my_cool_plugin",
  "name": "My Cool Plugin",
  "description": "One sentence describing what users see on the board.",
  "repository": "https://github.com/your-username/fiestaboard-plugin--my-cool-plugin",
  "author": "Your Name",
  "fiestaboard_version": ">=2.10.0",
  "icon": "puzzle",
  "category": "utility",
  "added": "2026-09-14"
}
```

Set `fiestaboard_version` to the minimum FiestaBoard version your plugin requires. Use an existing `category` value (`art`, `data`, `entertainment`, `home`, `transit`, `utility`, `weather`).

`added` is the date your entry lands, as `YYYY-MM-DD`. The marketplace's **Added** column sorts by it, so users can find what is new in a catalogue too large to read end to end. `scripts/extract_plugin.py` stamps it for you when it publishes a plugin, and carries the original date forward if that plugin is ever re-published — leave it alone after the first time, or the plugin will resurface as new. An entry without one still loads; it just sorts last.

#### `fiestaboard_version` gates auto-update

The same field in your plugin's own `manifest.json` decides whether installed
copies of your plugin will pick up a new commit. Before offering an update,
FiestaBoard reads `manifest.json` at your repository's remote head (without
checking anything out) and compares its `fiestaboard_version` against the
running core. If the incoming manifest needs a newer core than the user is on,
no update is offered and the reason is reported through `GET /plugins/updates`
(`blocked`) and each plugin's `update_blocked_reason`.

This matters because plugin auto-update is on by default and polls hourly,
while core updates are a manual image pull. Raising the floor in the same
commit that starts using newer manifest grammar keeps users on the last commit
their core can load, instead of pulling a manifest the loader rejects — which
removes the plugin from their board.

### Registry checklist

Before submitting your PR, verify all of the following:

- [ ] Repository name matches `fiestaboard-plugin--{name}` (lowercase, hyphens)
- [ ] `manifest.json` `id` matches the name derived from the repo (hyphens → underscores)
- [ ] `docs/board-display.png` exists — the hero image shown in the Integrations catalog
- [ ] `manifest.json` includes a `screenshots` array with exactly one entry marked `"primary": true`
- [ ] CI passes on your repository's default branch
- [ ] Tests exist with >80% coverage
- [ ] `README.md` and `docs/SETUP.md` follow the canonical section orders (see Documentation Standards)
- [ ] No real API keys, credentials, or personal information in the code or docs

Once your PR is merged, users can find and install your plugin directly from the Integrations page.

---

## Contributing Plugins

To contribute a plugin to the FiestaBoard repository:

1. Create a feature branch: `git checkout -b feat-plugin-name`
2. Copy the template: `cp -r plugins/_template plugins/my_plugin`
3. Implement your plugin following this guide
4. Add tests with >80% coverage
5. Add documentation in `README.md` and `docs/SETUP.md`
6. Add your plugin to the main `README.md` "Available Plugins" list (in alphabetical order by plugin name)
7. Submit a pull request

### PR Checklist

- [ ] Plugin ID matches directory name
- [ ] `manifest.json` has at least `id`, `name`, `version`
- [ ] `manifest.json` includes `screenshots` array with `primary: true` entry
- [ ] `__init__.py` implements `PluginBase` correctly
- [ ] Tests exist in `tests/` with >80% coverage
- [ ] `README.md` follows the canonical section order (see Documentation Standards)
- [ ] `docs/SETUP.md` follows the canonical section order (see Documentation Standards)
- [ ] `docs/board-display.png` exists (primary screenshot)
- [ ] No hardcoded secrets or personal information
- [ ] Plugin added to main README.md "Available Plugins" list (alphabetical order)

## Calling a Language Model (`ai_complete`, 9.11.0)

A plugin that needs an LLM never carries its own AI setup or sign-in. It calls
`self.ai_complete(messages, *, provider_id=None, model=None, temperature=None,
max_tokens=None, json=False)`, which goes through the providers in
**Settings → AI Providers** exactly as FiestaBot does (`src/ai/plugin_api.py`):
same provider resolution, protocols, sign-in tokens, and `enabled: false`
honoured. Errors are `AINotConfiguredError`, `AIRejectedError`, and
`AIProviderError`, all `AIError` (= `AIGenerationError`). A settings field with
`"ui:widget": "remote-options"` and `"options_id": "ai_providers"` is answered by
`PluginBase.get_options` itself. A plugin's own saved `api_key` keeps working and
wins when set. Published guide:
[`docs/development/plugin-ai.md`](../../development/plugin-ai.md).

### Private settings and masked round-trips

Mark private settings with `"secret": true` or `"ui:widget": "password"` in
`settings_schema`, including nested object properties and array items. Public
configuration projections use these annotations in addition to legacy sensitive
field names. A plugin whose manifest is unavailable has its configuration
withheld from these projections.

Clients may echo `"***"` to retain a stored private value. Array entries need a
unique stable `id`, `name`, or `key`, or an unambiguous unchanged public-field
signature, so restoration cannot transfer a value to another entry. Ambiguous
masked values must be re-entered. Environment overrides remain runtime-only.

Schema branches the walker in `src/config_manager.py` cannot follow (any keyword
outside `_WALKABLE_KEYWORDS`, such as `allOf`, `$ref`, `patternProperties`, or a
list-form `items`) are opaque: every string below them is masked and every echoed
`"***"` below them is restored or refused, as for a declared secret. A manifest
whose `settings_schema.properties` is not an object is treated as unavailable.
Published contract: `docs/development/plugin-guide.md#private-settings`.
