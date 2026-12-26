---
"fiestaboard": patch
---

A request body nested thousands of levels deep now gets a 422 instead of a 500 with a large traceback in the log, and 422 responses list only each field's location, message and type, so a rejected sign-in no longer echoes the submitted password.
