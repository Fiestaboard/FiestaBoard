---
"fiestaboard": patch
---

The API now checks the hostname and browser origin of every request. By default it only logs requests from undeclared addresses, with the setting that would allow them; set `FIESTABOARD_REQUEST_ADDRESS_POLICY=enforce` to refuse them.
