---
"fiestaboard": major
---

BREAKING: the 37 API routes that reached their 1 December 2026 sunset now answer 410 Gone. That covers the 26 internal routes `/api/v1` replaced (for example `GET /api/pages` and `PUT /api/plugins/{id}/config`) and the 11 plugin-specific helpers (`/api/baywheels/*`, `/api/muni/stops*`, `/api/stocks/*`, `/api/traffic/routes/*`, `/api/transit/cache/status`). Each 410 names its replacement in the response body and in a `Link: rel="successor-version"` header.
