---
"fiestaboard": patch
---

Every page, script, service worker and manifest the web UI serves now carries the security headers (X-Content-Type-Options, X-Frame-Options with a matching CSP `frame-ancestors`, Referrer-Policy and Permissions-Policy), so the UI can no longer be framed by another site; nginx also stops advertising its version and drops the obsolete X-XSS-Protection header.
