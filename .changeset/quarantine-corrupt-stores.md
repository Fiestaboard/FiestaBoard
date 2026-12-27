---
"fiestaboard": patch
---

Start up instead of crash-looping when config.json, settings.json, pages.json, collections.json, schedules.json or panels.json is corrupt. The bad file is moved aside as `*.corrupt-<time>`, and the newest valid snapshot (pre-restore or pre-update) or the defaults are used. `GET /health` lists the quarantined stores in `quarantined_stores`.
