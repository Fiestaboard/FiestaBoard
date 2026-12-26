---
"fiestaboard": patch
---

A FiestaPanel board no longer gets stuck "out of sync" on the page it showed before after you change its page. `GET /v1/boards/{id}` now resolves the page the way the display engine does: Schedule Mode beats a page pinned before it was turned on, and a running timed message reports `source: "override"`. A new board with no active page now defaults only to a page that fits its size, never a page it cannot show.
