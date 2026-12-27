---
"fiestaboard": patch
---

When a request fails unexpectedly, the error now names what failed and gives a short reference to find in the log, instead of the raw internal error, which could include upstream addresses and API keys. The log entry redacts API keys and tokens in URLs. Template previews also log only a short, escaped excerpt of the template, at debug level.
