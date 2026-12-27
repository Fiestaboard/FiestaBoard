---
"fiestaboard": patch
---

Backup restore loads every store through its real loader before writing anything, so a backup with an unreadable settings section or a board of unknown type is refused with a clear message instead of breaking the install. Sections the build does not restore are listed in `ignored_sections`.
