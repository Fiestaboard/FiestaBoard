---
"fiestaboard": patch
---

Restoring a backup now refuses a page, collection, schedule or panel that FiestaBoard cannot use (for example a page with an unknown type, or a schedule starting at 99:99), naming the store, the entry and the field, and changes nothing. Before, the restore succeeded and wrote the bad entry, where it stayed hidden or misbehaved. Valid backups from older versions still restore.
