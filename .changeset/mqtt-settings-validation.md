---
"fiestaboard": patch
---

MQTT settings now reject a broker port outside 1–65535 and an external URL that is not an http:// or https:// address; values saved before this change keep loading.
