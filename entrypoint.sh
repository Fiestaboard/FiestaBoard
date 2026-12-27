#!/bin/sh
set -e

# Ensure data and log directories exist and are owned by the app user.
# This handles bind-mounted host directories that may be owned by root (common on Linux).
mkdir -p /app/data/logs
chown -R appuser:appuser /app/data 2>/dev/null || true

# Ensure external_plugins directory exists and is writable for marketplace installs.
mkdir -p /app/external_plugins
chown appuser:appuser /app/external_plugins 2>/dev/null || true

# ---------------------------------------------------------------------------
# Self-update sidecar bearer token
# ---------------------------------------------------------------------------
# When `fiestaupdater` is enabled (COMPOSE_PROFILES=fiestaupdater), both this
# container and the sidecar must share a bearer token via the
# FIESTAUPDATER_TOKEN env var.  If the operator hasn't set one, we lazily
# generate a 256-bit hex token to data/.fiestaupdater-token and export it for
# the application process.  The compose service references the same file so
# both containers see the same value.
TOKEN_FILE=/app/data/.fiestaupdater-token
if [ -z "${FIESTAUPDATER_TOKEN:-}" ]; then
    if [ ! -f "$TOKEN_FILE" ]; then
        # 32 bytes -> 64 hex chars.  /dev/urandom is fine for this purpose
        # (sidecar compares via sha256, and the token never leaves the
        # internal docker network).
        head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$TOKEN_FILE"
        chmod 600 "$TOKEN_FILE"
        chown appuser:appuser "$TOKEN_FILE" 2>/dev/null || true
    fi
    FIESTAUPDATER_TOKEN="$(cat "$TOKEN_FILE")"
    export FIESTAUPDATER_TOKEN
fi

# ---------------------------------------------------------------------------
# Frame-embedding headers
# ---------------------------------------------------------------------------
# nginx.conf / nginx-dev.conf each `include` the snippets
# directory inside their `server` block; this function renders the actual
# `add_header` lines into /etc/nginx/fiestaboard/frame-headers.conf so they can
# be controlled by env without baking a value into the image.
#
# Env vars (both optional):
#   FIESTABOARD_X_FRAME_OPTIONS  Defaults to "SAMEORIGIN" (historical
#                                behavior).  Common values: SAMEORIGIN, DENY.
#                                Special value "OFF" omits the header entirely
#                                so a CSP `frame-ancestors` directive can
#                                fully control framing in modern browsers.
#   FIESTABOARD_FRAME_ANCESTORS  Optional CSP `frame-ancestors` value.  When
#                                set, emits `Content-Security-Policy:
#                                frame-ancestors <value>`.  Example values:
#                                "'self'", "'self' https://my.host", "*".
#                                When unset, it follows X-Frame-Options:
#                                SAMEORIGIN -> 'self', DENY -> 'none',
#                                anything else (or OFF) -> no CSP header.
#
# Defaults keep the historical `X-Frame-Options: SAMEORIGIN` and add the
# equivalent `frame-ancestors 'self'`. Home Assistant Ingress is unaffected:
# HA's frontend frames the ingress URL on its own origin, which 'self'
# allows.  When the host has
# /etc/nginx bind-mounted read-only (e.g. some dev compose setups), we
# skip silently and fall back to whatever the mounted config provides.
configure_frame_headers() {
    SNIPPET_DIR=/etc/nginx/fiestaboard
    SNIPPET=$SNIPPET_DIR/frame-headers.conf

    if ! mkdir -p "$SNIPPET_DIR" 2>/dev/null; then
        echo "[entrypoint] cannot create $SNIPPET_DIR; using built-in defaults" >&2
        return 0
    fi
    if ! touch "$SNIPPET" 2>/dev/null; then
        echo "[entrypoint] $SNIPPET is read-only; skipping frame-header setup" >&2
        return 0
    fi

    # Header values are case-insensitive, so normalise: "SameOrigin" and
    # "off" must behave exactly like SAMEORIGIN and OFF.
    XFO="$(printf '%s' "${FIESTABOARD_X_FRAME_OPTIONS-SAMEORIGIN}" | tr '[:lower:]' '[:upper:]')"

    : > "$SNIPPET"
    if [ -n "$XFO" ] && [ "$XFO" != "OFF" ]; then
        printf 'add_header X-Frame-Options "%s" always;\n' "$XFO" >> "$SNIPPET"
    fi
    # Modern browsers prefer CSP frame-ancestors over X-Frame-Options, so
    # mirror the two standard X-Frame-Options values when no explicit
    # value is set. Any other X-Frame-Options value (or OFF) adds nothing.
    ANCESTORS="${FIESTABOARD_FRAME_ANCESTORS:-}"
    if [ -z "$ANCESTORS" ]; then
        case "$XFO" in
            SAMEORIGIN) ANCESTORS="'self'" ;;
            DENY) ANCESTORS="'none'" ;;
        esac
    fi
    if [ -n "$ANCESTORS" ]; then
        printf 'add_header Content-Security-Policy "frame-ancestors %s" always;\n' \
            "$ANCESTORS" >> "$SNIPPET"
    fi
}

# ---------------------------------------------------------------------------
# Reverse-proxy base-path rewriting (e.g. Home Assistant Ingress)
# ---------------------------------------------------------------------------
# Some embedding contexts (HA Supervisor Ingress, Traefik subpath routing)
# mount FiestaBoard under a per-installation URL prefix and signal that
# prefix to the upstream via an `X-Ingress-Path` request header.
#
# Post-migration to React Router v7 (Vite SPA), the UI is built with
# `base: "/"` (absolute paths). When FIESTABOARD_INGRESS_PATH_REWRITE=true
# this snippet runs sub_filter on HTML, JS, and CSS responses to
# prepend `$http_x_ingress_path` to every absolute reference to the
# SPA's asset paths (`/assets/`, `/icons/`, `/manifest.json`,
# `/favicon.ico`) and the API (`/api/`).
#
# Division of labor with the SPA: sub_filter rewrites the build-time
# string literals it can see — asset URLs in HTML/JS/CSS bodies and,
# crucially, the inlined React Router hydration literal
# `"basename":"/"`. API request URLs are NOT rewritten here: the SPA
# constructs them at runtime by concatenating a "/api" constant (no
# trailing slash, so the `"/api/` patterns below never matched — the
# API-404-under-Ingress bug). Instead the SPA reads the rewritten
# basename back via web/src/lib/base-path.ts and prefixes its own
# API calls. The `"/api/` rules below remain only as a fallback for
# full-path literals.
#
# Direct deployments (X-Ingress-Path absent): the variable expands
# to "", every substitution becomes a no-op self-rewrite, and the
# response passes through with the only cost being the disabled
# upstream gzip. Standalone Docker / the public preview site keep
# working unchanged.
configure_ingress_path_rewrite() {
    SNIPPET_DIR=/etc/nginx/fiestaboard/location-root
    SNIPPET=$SNIPPET_DIR/base-path-rewrite.conf

    if ! mkdir -p "$SNIPPET_DIR" 2>/dev/null; then
        echo "[entrypoint] cannot create $SNIPPET_DIR; skipping base-path rewrite" >&2
        return 0
    fi

    # Default OFF -- only enabled when the operator opts in. This keeps
    # direct deployments on the zero-overhead path.
    case "${FIESTABOARD_INGRESS_PATH_REWRITE:-false}" in
        true|TRUE|1|yes|YES)
            ;;
        *)
            # Clear any stale snippet from a previous boot so the include
            # is a no-op next time nginx starts.
            if [ -f "$SNIPPET" ] && ! rm -f "$SNIPPET" 2>/dev/null; then
                echo "[entrypoint] cannot remove stale $SNIPPET; nginx will keep prior behavior" >&2
            fi
            return 0
            ;;
    esac

    if ! touch "$SNIPPET" 2>/dev/null; then
        echo "[entrypoint] $SNIPPET is read-only; skipping base-path rewrite" >&2
        return 0
    fi

    # Use a quoted heredoc so `$http_x_ingress_path` is preserved
    # verbatim for nginx to expand at request time (instead of being
    # interpolated by the shell at config-render time).
    cat > "$SNIPPET" <<'NGINX'
# Strip upstream gzip so sub_filter can see the response body.
# (nginx's outer `gzip on` re-compresses the rewritten response
# before it leaves the box, so the wire-level bytes are still small.)
proxy_set_header Accept-Encoding "";
sub_filter_once off;
# Also rewrite JS and CSS bodies, not just HTML. JS chunks contain
# dynamic-import expressions like `import("/assets/foo.js")` (string
# literals baked at build time). CSS contains `@font-face` `url(...)`
# and CSS `url(/assets/...)` references. Without these the SPA loads
# under HA Ingress but lazy routes 404 against the host origin root.
# Both JS MIME types are listed: Debian nginx <= 1.26 maps `.js` to
# application/javascript, newer mime.types map it to text/javascript.
sub_filter_types application/javascript text/javascript text/css application/json;
# Rewrite double-quoted ("/assets/"), single-quoted ('/assets/'), and
# unquoted (CSS url(/assets/...) ) references. Same shape for /api/,
# /icons/, /manifest.json, /favicon.ico — these are the only absolute
# paths Vite emits.
sub_filter '"/assets/' '"$http_x_ingress_path/assets/';
sub_filter "'/assets/" "'$http_x_ingress_path/assets/";
sub_filter '(/assets/' '($http_x_ingress_path/assets/';
# No /sw.js or /registerSW.js rules (web 2.8): the app registers its
# service worker itself with appUrl("/sw.js") and scope appUrl("/"), which
# already carry the prefix, and vite-plugin-pwa no longer emits
# registerSW.js. A body rewrite here would double the prefix.
# NOTE: keep the trailing slash in the /api patterns. The SPA now
# prefixes its own API URLs at runtime (web/src/lib/base-path.ts reads
# the rewritten React Router basename below), and its bundle contains a
# quote-terminated "/api" literal. A no-slash `"/api"` sub_filter would
# match that literal and double-prefix every request. These rules remain
# only as a fallback for full-path literals emitted by third-party code.
sub_filter '"/api/' '"$http_x_ingress_path/api/';
sub_filter "'/api/" "'$http_x_ingress_path/api/";
sub_filter '"/icons/' '"$http_x_ingress_path/icons/';
sub_filter "'/icons/" "'$http_x_ingress_path/icons/";
sub_filter '"/manifest.json' '"$http_x_ingress_path/manifest.json';
sub_filter "'/manifest.json" "'$http_x_ingress_path/manifest.json";
sub_filter '"/favicon.ico' '"$http_x_ingress_path/favicon.ico';
sub_filter "'/favicon.ico" "'$http_x_ingress_path/favicon.ico";
# Backtick-quoted variants: the Vite 8 toolchain's oxc minifier emits
# template-literal strings (`/assets/...`) where older builds used
# double quotes. Defense-in-depth for third-party code — first-party
# asset references go through the runtime base path instead
# (renderBuiltUrl -> window.__fbAssetUrl, and appUrl() for JSX srcs).
#
# Deliberately NO backtick variants for /icons/, /manifest.json,
# /favicon.ico or /sw.js: every first-party reference to those is wrapped
# in appUrl() (enforced by eslint no-restricted-syntax; the service worker
# is registered with appUrl("/sw.js") since web 2.8), so a body-level
# rewrite would prefix the literal INSIDE the appUrl() call and the
# runtime would prefix it again — double prefix, broken image, or a
# worker that 404s at <prefix><prefix>/sw.js.
sub_filter '`/assets/' '`$http_x_ingress_path/assets/';
sub_filter '`/api/' '`$http_x_ingress_path/api/';
# React Router v7 SPA hydration context. The Vite build inlines
#   window.__reactRouterContext = {"basename":"/", ...}
# into the served HTML. HydratedRouter strips `basename` from
# `location.pathname` before matching, so under an Ingress proxy the
# request lands on `<ingress-path>/`, RR strips "/" (a no-op), and
# the resulting path (still `<ingress-path>/`) has no matching route —
# every page renders the SPA's 404 boundary. Rewriting the literal so
# basename equals the Ingress prefix makes RR strip the prefix and
# match the bare routes (`/`, `/login`, `/integrations/:id`, ...).
sub_filter '"basename":"/"' '"basename":"$http_x_ingress_path/"';
# href="/..." in the SPA's <Link to="/..."> renders are not rewritten —
# React Router resolves them through its history API which honors the
# basename above. If we ever need to surface them through templates,
# add explicit substitutions here.
NGINX
}

# Render the nginx snippets before dropping privileges: /etc/nginx is
# root-owned.
configure_frame_headers
configure_ingress_path_rewrite

# Prepare optional TLS as nginx's runtime user. Invalid enabled configuration
# aborts startup (set -e), before any server can accept plaintext traffic.
# HTTP 3000 remains available alongside the separate TLS listener when enabled.
if [ "$(id -u)" = "0" ]; then
    gosu appuser python -m src.system.tls
else
    python -m src.system.tls
fi

# ---------------------------------------------------------------------------
# If the container is already running as a non-root user (e.g. Docker
# rootless mode, --user flag, or Kubernetes security contexts), skip all
# privilege operations and just exec the CMD directly.
# ---------------------------------------------------------------------------
if [ "$(id -u)" != "0" ]; then
    exec "$@"
fi

# ---------------------------------------------------------------------------
# Docker-socket permission fixup
# ---------------------------------------------------------------------------
# When /var/run/docker.sock is bind-mounted from the host the owning GID
# inside the container usually does not match any group that 'appuser'
# belongs to.  We detect the socket's GID, ensure a matching group exists
# inside the container, and add appuser to it so the Python Docker SDK can
# communicate with the daemon.
# ---------------------------------------------------------------------------
if [ -S /var/run/docker.sock ]; then
    DOCKER_GID=$(stat -c '%g' /var/run/docker.sock)

    # Re-use an existing group that already owns the socket, or create one
    EXISTING_GROUP=$(getent group "$DOCKER_GID" | cut -d: -f1 || true)
    if [ -z "$EXISTING_GROUP" ]; then
        groupadd -g "$DOCKER_GID" dockersock 2>/dev/null || true
        DOCKER_GROUP="dockersock"
    else
        DOCKER_GROUP="$EXISTING_GROUP"
    fi

    usermod -aG "$DOCKER_GROUP" appuser 2>/dev/null || true
fi

# Fix ownership of bind-mounted web directory for dev mode.
#
# The docker-compose.dev.yml mounts a named volume at /app/web/node_modules
# (so that node_modules persists across container restarts independent of
# the host bind mount). On first start that volume is created root-owned,
# which makes start-dev.sh's `npm install` fail with EACCES when it tries
# to mkdir into it as appuser. Same story for /app/web/build (Vite output)
# and /app/web/.react-router (RR7 codegen) — they're created on demand by
# tools that run as appuser.
#
# Chown them here from root before we gosu down to appuser. The 2>/dev/null
# || true protects against the directories not existing yet (e.g. a fresh
# container with no build artifacts), which is fine.
if [ -d /app/web/src ]; then
    chown -R appuser:appuser /app/web/node_modules 2>/dev/null || true
    chown -R appuser:appuser /app/web/build 2>/dev/null || true
    chown -R appuser:appuser /app/web/.react-router 2>/dev/null || true
fi

# Drop to the unprivileged application user and exec the CMD
exec gosu appuser "$@"
