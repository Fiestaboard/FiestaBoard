---
"fiestaboard": minor
---

Pixel canvas shapes can carry a `name` (a label for the editor) and `hidden: true` (kept off every board without touching `if`), and text shapes can `align` each line `left`, `center` or `right` against `x`. The page editor's preview (`POST /templates/render`) can also return each canvas's resolved shape geometry (`include_geometry`) and echo a client `request_seq`, which the upcoming on-board canvas editor uses.
