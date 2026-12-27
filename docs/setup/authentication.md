---
sidebar_position: 9
description: "FiestaBoard ships with a built-in username/password login. Decide on first run whether to keep it on or skip it; both options are one click."
keywords: [FiestaBoard authentication, login, security, password, internet exposed, VPS]
---

# Authentication

FiestaBoard ships with a built-in username + password login. The first time
you open the UI on a fresh install you'll be asked whether to keep it on
or skip it:

- **Enable login (recommended).** Required for any FiestaBoard reachable
  from the public internet (e.g. a VPS).
- **Continue without login.** Convenient for a private LAN-only install
  behind your home router.

Your choice is persisted to `data/auth.json` so you'll never see the
picker again on this install. You can override it later with the
`FIESTABOARD_AUTH_ENABLED` env var.

When auth is on, management endpoints require a valid session. Public health,
login and panel display endpoints are listed below.

## Quick start

1. **Open the web UI.** On a fresh install you'll land on `/login` with
   the first-run picker.

2. **Enable login.** Click *Enable login (recommended)*, then set a
   username and password.

3. **Sign in.** You'll be redirected to the dashboard with a session
   cookie. Tick **Keep me signed in on this browser** (on by default) to stay signed in
   across browser restarts; clear it on a shared or public computer so the
   session ends when you close the browser. Manage your account (rename,
   change password, sign out) from **Settings → Account**.

To skip login entirely on a LAN install, click *Continue without login*
on the first-run picker — the middleware will short-circuit on every
future request.

## How it works

- **Auth mode** is a tri-state: `enabled` / `disabled` / `undecided`.
  - `FIESTABOARD_AUTH_ENABLED=true` (or `1`/`yes`/`on`) pins it to
    `enabled`.
  - `FIESTABOARD_AUTH_ENABLED=false` (or `0`/`no`/`off`) pins it to
    `disabled`.
  - Unset → fall back to the persisted preference in `data/auth.json`.
  - No env var, no persisted preference → `undecided`, which is treated
    as *enforced* (secure by default) and surfaces the first-run picker.
- **Passwords** are hashed with `hashlib.scrypt` (N=2¹⁵, r=8, p=1) and
  stored in `data/auth.json` (mode `0600`).
- **Browser sessions** use signed, versioned cookies plus a server-side registry.
  `data/auth_sessions.sqlite3` stores only credential hashes and sign-in metadata
  (mode `0600`). The signing key remains in `data/.session_key`. Each sign-in
  can be revoked independently, including copies of its cookie.
- **Cookies** are `HttpOnly`, `SameSite=Lax`, and `Secure` when the request
  comes in over HTTPS (FiestaBoard trusts the `X-Forwarded-Proto` header
  set by its bundled nginx).
- **"Keep me signed in on this browser"** controls how long the session survives:
  - **Checked** → a *persistent* cookie with a `Max-Age` (30 days by
    default) that outlives browser restarts.
  - **Unchecked** → a *session* cookie (no `Max-Age`) that the browser
    discards when it closes. The token's signed `expires_at` still caps
    the server-side lifetime at the normal session TTL (7 days) so a
    leaked cookie can't live indefinitely on a browser that never closes.
- **Brute-force protection.** After 10 failed logins from the same client
  IP in 60 seconds the endpoint returns `429 Too Many Requests`.
- **Stolen-cookie revocation.** Every password or username change bumps
  the per-user session watermark, so any previously-issued cookies stop
  working.

## Configuration reference

| Variable | Default | Description |
| --- | --- | --- |
| `FIESTABOARD_AUTH_ENABLED` | *(unset, first-run picker)* | `true`/`1`/`yes`/`on` force-enables, `false`/`0`/`no`/`off` force-disables. Unset = use stored preference; if none, show the first-run picker. |
| `FIESTABOARD_SESSION_TTL_SECONDS` | `604800` (7d) | Lifetime for a normal sign-in (without "Keep me signed in on this browser"), in seconds. Caps the session-cookie token. |
| `FIESTABOARD_REMEMBER_ME_TTL_SECONDS` | `2592000` (30d) | Lifetime when "Keep me signed in on this browser" is checked, in seconds. Sets both the persistent cookie's `Max-Age` and the token expiry. |
| `FIESTABOARD_MCP_TOKEN` | *(unset)* | Pre-shared bearer token for `/api/mcp/`. Takes precedence over a token stored from **Settings → AI**, and disables the UI's rotate/revoke buttons. See [MCP clients and the bearer token](#mcp-clients-and-the-bearer-token). |
| `FIESTABOARD_CORS_ORIGINS` | *(unset, no credentialed cross-origin access)* | Comma-separated list of exact origins allowed to send credentials on cross-origin browser requests. See [Cross-origin browser access](#cross-origin-browser-access-cors). |
| `FIESTABOARD_REQUEST_ADDRESS_POLICY` | `warn` | `off`, `warn` or `enforce`: whether requests from an undeclared hostname or browser origin are served, logged, or refused. See [Request addresses](#request-addresses). |
| `FIESTABOARD_ALLOWED_HOSTS` | *(unset)* | Comma-separated extra hostnames this hub answers to, for custom DNS names and reverse proxies. Exact names, no wildcards. See [Request addresses](#request-addresses). |

## Public endpoints

These remain reachable without authentication so health-checks, the login
page itself, and the OpenAPI docs keep working:

- `GET /`, `GET /health`
- Login, setup and status under `/auth/*`; device approval and session management
  explicitly require browser authentication.
- `GET /openapi.json`, `/internal/openapi.json`, `/docs`, `/redoc`
- `GET /panel/{panel}` and `GET /panel/{panel}/frame`, the read-only [frame endpoints](/docs/development/output-stream-api) a FiestaPanel TV reads

Everything else (status, config, pages, plugins, etc.) requires a valid
session cookie.

## MCP clients and the bearer token

External MCP clients — Claude Desktop, Claude Code — can't drive a
cookie-based login, so they authenticate to `/api/mcp/` with a pre-shared
bearer token instead of a session cookie. Configure one in
**Settings → AI**, or by setting `FIESTABOARD_MCP_TOKEN`.

:::warning Behaviour change: a configured token is now enforced in every auth mode

If a token is configured, `/api/mcp/` **requires** it — including when you
chose *Continue without login*. Previously the token was ignored whenever
auth was disabled, so a client could reach `/api/mcp/` without sending it.

If an MCP client that used to work starts returning `401`, put the token in
its config so it sends `Authorization: Bearer <your-token>`. Alternatively,
clear the token in **Settings → AI** if you want `/api/mcp/` to
stay open.

**Installs with no token configured are unaffected** — they behave exactly
as before.
:::

On an install where you chose *Continue without login* there is no session
for the token-management routes (`GET` / `POST` / `DELETE
/auth/mcp-token`) to check, so possession of the current token stands in
for one: once a token exists, managing it requires sending that token as an
`Authorization: Bearer` header, and requests without it get a `401`. Only
the first mint is open — until a token exists the whole API is open anyway,
so gating it would protect nothing. (Earlier releases left these routes
fully open on such installs, so anyone who could reach the port could
rotate or revoke a Settings-stored token — fixed in
Fiestaboard/FiestaBoard#1825.) The stored token also guards the one way
around that gate. With the login disabled by preference, re-enabling it
(`POST /auth/preference` with `enabled: true`) and registering the first
admin (`POST /auth/setup`) would each hand out a session that can rotate or
revoke the token — so while a stored token exists, both of those requests
must present it as an `Authorization: Bearer` header too, and are refused
with a `403` otherwise (Fiestaboard/FiestaBoard#1880). Turning the login
*off* is never gated; it cannot take anything over. If you chose *Continue
without login* and later want to add one, send the token with the request
or clear it in **Settings → AI** first. A token pinned by
`FIESTABOARD_MCP_TOKEN` is not gated this way because there is nothing to
hijack: while it is set, both mutating routes refuse with `409` and the
token cannot be changed over the network at all.

The in-app AI chat (`/api/pages/ai/chat`) runs the same tools as
`/api/mcp/`, so on an install where you chose *Continue without login* a
configured token covers it too. FiestaBot in the FiestaBoard web app keeps
working: a request from the web app's own origin is let through. Any other
caller needs the token as an `Authorization: Bearer` header, or a signed-in
session. A wrong token gets a `401`; no credential gets a `403` with
`"error": "chat_requires_api_token"` and a message saying what this install
lets you change. This keeps other websites' pages from driving the chat; it
is not a lock against a script on your network, which could reach the rest
of the open API anyway. If the hub can't read its stored settings to check
for a token, the chat answers `503` rather than opening. With no token
configured, the chat stays open, like the rest of the API.

While `FIESTABOARD_AUTH_ENABLED=false` pins the login off and
`FIESTABOARD_MCP_TOKEN` is set, creating the first account
(`POST /auth/setup`) also needs that token as a Bearer, so an anonymous
caller can't mint a session the chat would accept. When the login is off
only by preference, setup stays open, because that's how the web UI adds a
login later and a browser can't hold a pinned token. On that configuration
the chat rule is a second line of defense, not a boundary: the rest of the
API is open to anyone who can reach the port anyway.

## Cross-origin browser access (CORS)

The web UI and the API are served from the same origin (nginx fronts both),
so CORS only affects third-party callers — for example a dashboard of your
own, on a different host or port, calling the FiestaBoard API from a
browser.

:::warning Behaviour change: credentialed cross-origin requests need an allowlist

Any origin may still make **anonymous** cross-origin requests, exactly as
before. What changed is that **no** origin may send credentials (cookies,
TLS client certificates) unless you list it. Previously every origin on the
internet held a credentialed grant to the whole API, so any page you
visited could drive your board.

If your own page calls the API with `credentials: "include"`, list its
origin in `FIESTABOARD_CORS_ORIGINS`:

```bash
FIESTABOARD_CORS_ORIGINS=https://dashboard.example,http://192.0.2.10:8080
```

Origins must match exactly — scheme, host, and port. A `*` in the list is
accepted, but drops credentials again: the wildcard and credentials cannot
be combined.
:::

MCP clients such as Claude Desktop and Claude Code are not browsers, so
CORS never applies to them.

## Request addresses

Before any API route, `/api/mcp/` or the service API runs, FiestaBoard
checks two addresses on the request:

- **Host.** The hostname the request was sent to must be one this hub
  answers to. IP addresses, `localhost`, `fiestaboard`, `fiestapi`, their
  `.local` names, the container hostname and `MDNS_HOSTNAME` (with its
  `.local` name) work by default, as do the hostnames of
  `FIESTABOARD_CORS_ORIGINS` and `FIESTABOARD_EXTERNAL_URL`.
- **Origin.** A browser request from a page must come from this hub's own
  address or an origin listed in `FIESTABOARD_CORS_ORIGINS`. The finder at
  `https://fiestaboard.app` may still read `GET /api/discover`, and the
  OAuth sign-in return to `/api/oauth/callback` still works; neither
  exception applies to other routes.

This stops a web page you visit, or a hostname that merely points at your
network, from driving your board. It does not replace sign-in: with sign-in
off, anything that can reach the hub at an accepted address can still
administer it.

### Choosing a mode

`FIESTABOARD_REQUEST_ADDRESS_POLICY` decides what happens to a request the
check would refuse:

| Mode | What happens |
| --- | --- |
| `off` | No check. |
| `warn` *(default)* | The request is served, and a warning is logged that names the address and the setting that would allow it. Each address is logged at most once an hour, and at most 256 addresses an hour are named; past that, one line says the rest are suppressed. |
| `enforce` | The request is refused: `400` for an unknown hostname, `403` for an unlisted origin. Anonymous cross-origin reads from unlisted origins stop too, so CORS grants only the origins you list. |

`warn` is the default so that upgrading never locks you out of a board you
reach through a reverse proxy, Home Assistant or a custom DNS name. If you
reach the board by a machine name it does not know (`raspberrypi.local`,
`nas`, a Tailscale MagicDNS name), expect one or two warnings an hour until
you add that name to `FIESTABOARD_ALLOWED_HOSTS`; they are not a fault.

### Moving to enforce

1. Use the board the way you normally do: the web UI from every address
   you use, Home Assistant, dashboards, MCP clients.
2. Look in the logs for lines starting with `Request address policy:`. Each
   one ends with what would allow that request, for example:

   ```bash
   FIESTABOARD_ALLOWED_HOSTS=board.example,homeassistant.local
   FIESTABOARD_CORS_ORIGINS=https://dashboard.example
   FIESTABOARD_EXTERNAL_URL=https://board.example:8443
   ```

   A request can fail more than one check (an unknown hostname *and* an
   unlisted origin); the line names everything it needs.
3. Add those settings and restart, still in `warn`.
4. Use the board again the same way, including saving a change, and check
   the logs once more. Repeat until no new `Request address policy:` lines
   appear.
5. Set `FIESTABOARD_REQUEST_ADDRESS_POLICY=enforce` and restart.

At startup (unless the policy is `off`), FiestaBoard also logs any entry in these variables that it
cannot use, such as `https://board.example` in `FIESTABOARD_ALLOWED_HOSTS`
(hostnames only, no scheme) or a `*` anywhere. Entries are exact names,
without wildcards. Hostnames with underscores (`fiesta_board`) are accepted.

A few situations need a specific setting:

- **A reverse proxy that terminates HTTPS.** FiestaBoard's own nginx tells
  the API the scheme of its own connection, which is plain HTTP behind such
  a proxy, so the browser's `https://` origin never matches the request on
  its own. Set
  `FIESTABOARD_EXTERNAL_URL` to the public address (for example
  `https://board.example`): that one setting allows both the hostname and
  the origin.
- **Home Assistant ingress.** The same applies: the browser's scheme does
  not reach the API. When Home Assistant is served over HTTPS, declare its
  public address. Ingress headers alone never grant access. In the
  FiestaBoard add-on, the **External URL** option (`fiestaboard_external_url`) sets
  `FIESTABOARD_EXTERNAL_URL`; `FIESTABOARD_ALLOWED_HOSTS` and
  `FIESTABOARD_REQUEST_ADDRESS_POLICY` are not add-on options yet, so the
  add-on always runs in `warn`.
- **Links and embeds from other sites.** A cross-site request without an
  `Origin` header (an image or link on another site, such as a Home
  Assistant dashboard card, pointing at an API URL) cannot be allowed by
  any setting, because there is nothing to match. Under `enforce` it is
  refused, except the OAuth sign-in return.

Restart the service after changing any of these variables.

## Managing your account

**Settings → Account** is available when auth is enabled and you are signed in:

- **Change username** — requires your current password.
- **Change password** — requires your current password, plus the new one
  twice for confirmation.
- **Sign out** — revokes this browser session, clears its cookie, and opens `/login`.
- **Signed-in devices** — lists browsers and TVs, including approximate last-active
  and expiry times. Revoke one, sign out other devices, or sign out everywhere.
  Device names are descriptive labels, not verified hardware identities.
  A TV that signed in with a code also says who approved it: the phone's name,
  or the browser as `<Browser> on <OS>` (from its user agent; "a web browser"
  when that says neither). Signing out a phone can also sign out the TVs that
  phone approved, even a phone that has already signed itself out.

The corresponding API endpoints are also available:

| Method | Path | Body |
| --- | --- | --- |
| `POST` | `/api/auth/change-username` | `{ "current_password", "new_username" }` |
| `POST` | `/api/auth/change-password` | `{ "current_password", "new_password" }` |
| `POST` | `/api/auth/logout` | *(none)* |
| `GET` | `/api/auth/sessions` | *(none)*: each TV row has `approved_by` (`session_id`, `kind`, `label`, `signed_in`) or `null` |
| `DELETE` | `/api/auth/sessions/{id}?include_approved=true` | *(none)*: signing out a phone also signs out the TVs it approved, listed in `also_signed_out` |

These session routes are for a signed-in browser only (with its CSRF token for
`DELETE`); phones never see approver ids.

## TV sign-in

**Device sign-in** is enabled by default when account login is configured. No
separate beta opt-in is needed. Manage it in **Settings → Account**. The one switch
covers TVs and phones. On a compatible Apple TV or
Android TV app, choose **Sign in with a phone or computer**:

1. Scan the QR code, or open the displayed `/activate` URL on a desktop or phone
   and enter the eight-character code.
2. Sign into that same FiestaBoard instance. Both devices need network access to it.
3. Check the displayed TV and matching code, then explicitly allow or deny access.
   Scanning alone never approves a TV. Codes expire after ten minutes.

**Use username and password** remains available on the TV. With device sign-in enabled,
it creates the same individually revocable TV credential and does not retain the
account password after secure storage succeeds. Compatible apps migrate previously
saved passwords once. Older servers keep their existing password flow.

TV credentials expire after one year and permit panel display and screen presentation
settings only. They cannot manage accounts, edit content, or access AI/MCP. Revoke a
TV from **Signed-in devices**; its next authenticated request is rejected. A revoked
TV asks you to sign in again rather than replaying a saved password.

Turning **Device sign-in** off stops new TV and phone sign-ins and cancels pending
codes. Existing TV and phone credentials remain valid until revoked or expired. Use the device list to remove
existing access. Password or username changes revoke all existing browser and TV
sessions. Public panel URLs remain public even after revoking a TV credential.

## Phone sign-in

The FiestaBoard iOS and Android apps sign in with your username and password
(`POST /auth/device/login`, `client_id` `fiestaboard-ios` or `fiestaboard-android`).
The hub returns a long-lived credential with the `control` scope and does not keep
the password on the phone. The **Device sign-in** switch in **Settings → Account**
controls new phone sign-ins, as it does for TVs. A phone can also pair with a QR code
instead of a password (see below). The TV-style code on `/activate` is not offered to
phones.

A phone credential can do what the app needs: add, change and remove displays (every
display type, MQTT included), show and change what each display shows, start and end overrides, edit pages, collections and schedules, configure
installed integrations and their sign-ins, manage TVs, run device actions such as
**Identify**, and read status and diagnostics. It also has the whole `/v1` API.

A phone credential **cannot**:

- manage accounts, passwords, signed-in browsers or phones, or the API token;
- create pairing codes for other phones;
- export a backup with its secrets, or reinstall plugins while restoring a backup;
- change the update channel, turn automatic updates on or off, or roll back an update;
- install plugins from a Git URL, or install outputs;
- read stored secrets, or change MQTT settings (except by restoring a backup, which needs
  step-up);
- move an AI provider or a display to new connection settings without typing its key
  again.

### Step-up on the phone

Some phone actions ask for your password again first. They are called **step-up**
actions. When the hub answers one with `403` and `"error": "step_up_required"`, the
app asks for the account password and sends it to `POST /auth/device/elevate`.

- A correct password lets **this phone** do step-up actions for **10 minutes**.
  Other phones, TVs and browsers don't get it.
- Wrong passwords count toward the same lockout as signing in. Each phone can also try
  at most 10 times a minute.
- The step-up is never a new credential. It ends when the 10 minutes are up, when the
  app ends it (`DELETE /auth/device/elevate`), or when this phone is signed out.
- `GET /auth/device/elevate` says whether the phone is stepped up, and for how long.

These actions need step-up on the phone:

- installing a plugin from the plugin list, updating one or all plugins, and removing
  a plugin;
- joining, disconnecting from or forgetting a Wi-Fi network;
- updating the hub's software, restarting the hub and shutting it down;
- changing AI provider settings;
- exporting a backup and restoring one.

A phone's backup is **redacted**: passwords, keys and tokens are replaced with `***`,
and the file says so. If you restore it, enter those secrets again afterwards. A phone
restores a backup without reinstalling its plugins (`reinstall_plugins=false`).

A phone reads AI provider keys and custom header values as `***`. If it changes a
provider's address or protocol, it has to send the key again, or the hub answers `400`
with `"error": "key_required"`. A phone can test a saved provider. It can test an
unsaved one only with the key typed in.

A phone reads display and plugin keys as `***`. If it changes where a saved key is
sent (a display's or tile's address, port or mode, or a plugin's address, protocol or
sign-in settings), it has to send the key again, or the hub answers `400` with
`"error": "key_required"`. Other edits, such as renaming a display, moving or switching
off a tile, or changing a plugin's other settings, keep the stored key. A connection
test on edited settings follows the same rule, and so does FiestaBot. Leaving a
display's key out of a save clears it.

Checking for plugin updates doesn't need step-up. Neither do general settings
(`PUT /config/general`), reading Wi-Fi status, saved networks and scan results, or
reading and testing AI providers. Installing a plugin from a Git URL
stays in the web app.

### FiestaBot on the phone

A phone can chat with FiestaBot (`POST /pages/ai/chat`) and run its operations
(`POST /ai/operations`). FiestaBot can only do what the phone itself may do:

- Tools that match what a phone can already do run as they do in the web app.
- Step-up tools always stop for **Approve** on the phone, even with **Auto** approval
  or "don't ask again". When an approved call runs, the phone also needs a live
  step-up. If it has lapsed, the call is blocked with `step_up_required` and nothing
  changes.
- Everything else is blocked: installing from a Git URL, importing pages, adding or
  changing displays, debug tools, and any tool the hub doesn't list for phones.
  Through FiestaBot's settings tool, a phone can change only the active page, general,
  display, transition, polling and location settings, the silence schedule and schedule
  behaviour: the same settings its own routes reach.

FiestaBot conversations are shared by everyone signed in to the hub, on any device.

The hub checks every call when it runs, including one approved from an earlier
message. What the app sends can't widen this.

Step-up never opens account, password, session, pairing or API-token management to a
phone.

A phone can edit the non-secret fields of an installed integration, the same as the
web app can. Stored secrets such as API keys stay masked, and the hub keeps the saved
value when a form sends the mask back.

Like a TV, a phone credential expires after one year. You can revoke it from
**Signed-in devices**, with **Sign out everywhere**, or by changing the password or
username. Its next request is then rejected. A phone can also sign itself out
(`DELETE /auth/device/session`).

### Pair a phone with a QR code

In the web app, signed in, **Settings → Account → Connect a phone** shows a QR code.
Scan it with the FiestaBoard app and tap **Connect**. The phone gets the same `control`
credential as a password sign-in, listed in **Signed-in devices** as a QR / code approval.

- The code works **once**, for **five minutes**, and only the newest code is live:
  showing a new one, closing the dialog, signing that browser out, **Sign out everywhere**,
  a password change or turning off **Device sign-in** cancels it. **Sign out other
  devices** keeps the code the current browser is showing.
- The code is inside the QR's `#` fragment and the app's request body. It never appears
  in a web address the hub receives, so it is not in any log.
- Each address may try 10 codes a minute, and wrong codes count toward the same
  lockout as wrong passwords.
- The QR never tells the phone to use `localhost`. When you open the web app on the
  hub itself, the QR carries an address a phone can reach instead: in order,
  `FIESTABOARD_EXTERNAL_URL` if you set one, the hub's `<hostname>.local` name
  (while mDNS is advertising), then its LAN address. The response lists them all as
  `hub_addresses`, and the web app may ask for another one from that list. If the hub
  knows no such address, it says so instead of showing a QR: open the web app at the
  hub's network address, or set `FIESTABOARD_EXTERNAL_URL`.
  `FIESTABOARD_EXTERNAL_URL` must be `scheme://host[:port]` with no path (a reverse
  proxy on a sub-path isn't supported here); a value that isn't is logged once and
  skipped. In a bridged Docker or Podman container the hub's own LAN address is the
  container's, whatever its range, so it's left out; with host networking
  (`network_mode: host`, `--network host`) it's kept. Some setups read as bridged even
  though the address is reachable: a container on a `macvlan` or `ipvlan` network, rootless
  Podman with `--network host`, or a host with Docker's or Podman's default bridge
  (`docker0`, `podman0`) removed. In those, set `FIESTABOARD_EXTERNAL_URL`.

The endpoints are `POST /auth/pairing` (browser session), `GET /auth/pairing/{id}`,
`DELETE /auth/pairing` and `POST /auth/pairing/claim` (the app).

### Approve a TV from the phone

A signed-in phone can approve or decline a TV's sign-in code, as the `/activate` page
does in a browser (`POST /auth/device/inspect`, `approve`, `deny` with the phone's
credential). A phone can approve TV codes only. If the phone is signed out before the
TV picks up its approval, the TV must ask for a new code.

### Manage TVs from the phone

A signed-in phone can list the account's signed-in TVs (`GET /auth/device/tvs`) and
sign one out (`DELETE /auth/device/tvs/{id}`). Each TV shows whether this phone
approved it. A phone sees and signs out **TVs only**: browsers and other phones are
managed from **Signed-in devices** in the web app, and a phone signs itself out with
`DELETE /auth/device/session`.

A phone can make 20 sign-out attempts a minute, including attempts on ids that don't
match a TV. That limit slows a stolen phone down; it does not stop it from signing out
every TV over a few minutes. If a phone is lost, revoke it in **Signed-in devices**. Every
sign-out of another device, from a browser or a phone, is logged with the session ids
and device names involved (never the credentials).

### Plugin sign-in from the phone

When the app connects an integration to its provider, it passes
`app_return: "fiestaboard://oauth"` to `POST /oauth/connections/{id}/authorize`. After
the provider sign-in, the hub sends the app's in-app browser to
`fiestaboard://oauth?connection=…&oauth=connected` (or `oauth=error&reason=…`). That
address carries the outcome only, never the provider's code. The hub accepts that one
exact address, and only from a phone's sign-in. Sign-ins that finish without coming back
to the hub (a device code, Plex, a pasted code) refuse `app_return`; the app watches the
connection's status instead.

### Upgrade and rollback

The first upgrade to the session registry signs existing browsers out once. Sign in
again to create tracked sessions. Ordinary restarts retain valid sessions. A legacy
client that still stores the password can create a new session after revocation;
update that client, or change the password if it should lose future access.

Managed image rollback and **Leave beta** invalidate sessions before switching images.
Before a manual image downgrade, use **Sign out everywhere** and then stop the
container. Back up authentication data securely; restoring an older copy of the data
can restore credentials and their earlier revocation state. Never copy the registry
or signing key into public diagnostics.

## Recovering from a lost password

FiestaBoard has no email, so a reset starts where only the owner can act:
inside the container.

1. Mint a one-time reset code, as the user the hub runs as:

   ```bash
   docker compose exec -u appuser fiestaboard python -m src.auth.password_reset
   ```

   It prints a code starting with `fb_reset_`. The code works **once**, for
   **15 minutes**, and only the newest code works. On a Raspberry Pi image, run
   the same command over SSH from the folder you start FiestaBoard in. In the
   Home Assistant add-on, run it from the **Terminal & SSH** add-on (with
   protection mode off so it can reach the FiestaBoard container), or use the
   last resort below.
2. Choose a new password with the code. Until the web app's **Reset password**
   page ships, send it with the API, typing the password at a hidden prompt so
   it stays out of your shell history:

   ```bash
   python3 -c 'import getpass, json; print(json.dumps({"code": input("Code: "), "new_password": getpass.getpass("New password: ")}))' |
     curl -sS -X POST -H 'Content-Type: application/json' --data-binary @- \
     http://fiestaboard.local:4420/api/auth/password-reset
   ```

3. Sign in with the new password. A reset signs out every browser, TV and
   phone, the same as a password change. No web request can start a reset,
   and the code is never written to the logs. Wrong codes count toward the
   same lockout as wrong passwords.

A reset does **not** change the MCP/API token. It's recovery from a lost
password, not from a compromise: if you think the token leaked, rotate it in
**Settings**.

Wrong codes and wrong passwords share one lockout per client address (10 a
minute). Behind a reverse proxy or Home Assistant ingress every visitor shares
one address, so other people's failed attempts can make you wait a minute
before trying again.

As a last resort, stop the container, delete `data/auth.json` and restart.
That also forgets the stored MCP token and your sign-in choice, and the next
visit walks you through the first-run picker again.
