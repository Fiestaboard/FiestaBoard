---
"fiestaboard": patch
---

Schedule asks before discarding unsaved edits and keeps the editor open if you cancel a deletion or it fails. “Move or resize entries” follows the week shown in the header, rejects moves to another day and leaves the end time unset when you move the start of an open-ended entry. Schedule blocks one-tap overlap repair in the workspace until display information is available. For entries that use the default display, the repair request omits the display ID. On an install with no displays, Schedule saves to the default display as before; if the display list cannot be read, it says so instead of "still loading".
