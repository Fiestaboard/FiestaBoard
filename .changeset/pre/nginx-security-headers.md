---
"fiestaboard": patch
---

Every page, script, service worker and manifest the web UI serves now carries the security headers (X-Content-Type-Options, X-Frame-Options with a matching CSP `frame-ancestors`, Referrer-Policy and Permissions-Policy), so the UI can no longer be framed by another site; nginx also stops advertising its version and drops the obsolete X-XSS-Protection header. If you frame the UI from another origin, such as a Home Assistant Webpage card pointing straight at port 4420 or a panel viewer inside another dashboard, the frame now stays blank: allow that page with `FIESTABOARD_FRAME_ANCESTORS` (or opt out with `FIESTABOARD_X_FRAME_OPTIONS=OFF`), as described in the production deployment guide.
