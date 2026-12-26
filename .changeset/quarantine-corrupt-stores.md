---
"fiestaboard": patch
---

Start up instead of crash-looping when config.json, settings.json or pages.json is corrupt: the bad file is moved aside as `*.corrupt-<time>` and the newest valid pre-restore snapshot, or the defaults, are used.
