---
"fiestaboard": patch
---

Restoring a backup now refuses a page, collection, schedule or panel that FiestaBoard cannot use (for example a page with an unknown type, a schedule starting at 99:99, or two records with the same id), naming the store, the entry and the reason, and changes nothing. Before, the restore succeeded and wrote the bad entry, where it stayed hidden or misbehaved. A backup exported by a newer version of FiestaBoard still restores: entries this version cannot read are kept unchanged and listed as warnings in the result (duplicate ids and invalid schedules are still refused). Valid backups from older versions, update rollback and returning from the beta are unaffected.
