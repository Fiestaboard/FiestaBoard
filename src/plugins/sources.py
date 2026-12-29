"""External plugin source management.

Handles loading plugins from three sources:
1. Built-in  – plugins shipped in the repository's ``plugins/`` directory.
2. Registry  – plugins listed in ``plugin-registry.json`` (git repos in the
   FiestaBoard organisation that follow the ``fiestaboard-plugin--{name}``
   naming convention).
3. Git URL   – arbitrary public git repositories specified by the user.

External plugins (registry and git) are cloned into a persistent
``external_plugins/`` directory so they survive container restarts.
"""

import json
import logging
import os
import re
import shutil
import subprocess
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from src.paths import get_data_dir

logger = logging.getLogger(__name__)

# ── constants ────────────────────────────────────────────────────────────────

# Conservative git ref pattern for branch/tag names supplied by users.
# Disallows whitespace, shell/control chars, path traversal, and refs that
# start with '-' (option-like).
GIT_REF_RE = re.compile(r"^(?!-)(?!.*\.\.)(?!.*//)[A-Za-z0-9._/-]{1,255}$")

REGISTRY_FILENAME = "plugin-registry.json"
EXTERNAL_PLUGINS_DIR = "external_plugins"

# Naming convention for registry plugins.  Data plugins use the
# ``fiestaboard-plugin--<name>`` prefix; transition plugins use the
# distinct ``fiestaboard-transition--<name>`` prefix, and output plugins
# ``fiestaboard-output--<name>``, so the loader and UI can distinguish them
# by repo name alone before any cloning happens.
REGISTRY_PREFIX = "fiestaboard-plugin--"
REGISTRY_TRANSITION_PREFIX = "fiestaboard-transition--"
REGISTRY_OUTPUT_PREFIX = "fiestaboard-output--"
REGISTRY_PREFIXES = (REGISTRY_PREFIX, REGISTRY_TRANSITION_PREFIX, REGISTRY_OUTPUT_PREFIX)
REGISTRY_NAME_RE = re.compile(
    r"^(?:fiestaboard-plugin--|fiestaboard-transition--|fiestaboard-output--)[a-z][a-z0-9-]*$"
)

# Plugin id must be a safe single-segment identifier so it can be used as a
# directory name without enabling path traversal.  Same character set as a
# Python identifier with optional leading lowercase letter.
PLUGIN_ID_RE = re.compile(r"^[a-z][a-z0-9_]{0,63}$")

# Constant character allow-list used to rebuild a validated plugin id from
# scratch before passing it to the filesystem.  Keeping this as a literal
# string (not derived from user input) gives static analysers a clear
# barrier for path-injection flows.
_PLUGIN_ID_ALLOWED = "abcdefghijklmnopqrstuvwxyz0123456789_"

# Simple allow-list for git URL schemes
_ALLOWED_SCHEMES = ("https://",)

# Where the plugin code lives inside a cloned repo (root by default)
_PLUGIN_SUBDIR = ""

# One lock per plugin directory (#1828): two concurrent clone_or_update_repo
# calls for the same plugin would run ``git fetch``/``git reset --hard`` in the
# same working tree at once and trip over each other's index.lock.  Keyed by
# plugin id so operations on *different* plugins still run in parallel.
_repo_dir_locks: dict[str, threading.Lock] = {}
_repo_dir_locks_guard = threading.Lock()


def _dir_lock(plugin_id: str) -> threading.Lock:
    """Return the lock serializing git operations in *plugin_id*'s directory."""
    with _repo_dir_locks_guard:
        lock = _repo_dir_locks.get(plugin_id)
        if lock is None:
            lock = threading.Lock()
            _repo_dir_locks[plugin_id] = lock
        return lock


# ── data classes ─────────────────────────────────────────────────────────────


@dataclass
class PluginSource:
    """Describes where a plugin was loaded from."""

    #: "builtin", "registry", or "git"
    source_type: str

    #: For registry/git sources, the git URL.  Empty for built-in plugins.
    repository_url: str = ""

    #: The directory on disk where the plugin lives after checkout/clone.
    local_path: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "source_type": self.source_type,
            "repository_url": self.repository_url,
            "local_path": self.local_path,
        }


@dataclass
class RegistryEntry:
    """A single entry in ``plugin-registry.json``."""

    #: Plugin id (manifest id) – derived from the repo name.
    plugin_id: str

    #: Display name.
    name: str

    #: Short description.
    description: str = ""

    #: HTTPS URL of the git repository.
    repository: str = ""

    #: Which branch/tag to clone.  Defaults to the repo's default branch.
    branch: str = ""

    #: Plugin author.
    author: str = ""

    #: Minimum FiestaBoard version required (semver constraint, e.g. ">=2.10.0").
    fiestaboard_version: str = ""

    #: Lucide icon name.
    icon: str = "puzzle"

    #: Plugin category.
    category: str = "utility"

    #: "data", "transition" or "output".  Registry entries predating
    #: transition plugins omit the key entirely, so the default has to be the
    #: data plugin.
    plugin_type: str = "data"

    #: ISO date (``YYYY-MM-DD``) the plugin became installable from the
    #: registry, so the marketplace can sort by newness.  Empty for an entry
    #: that predates the field; the UI sorts those last rather than guessing.
    added: str = ""

    #: Optional product discovery metadata for display plugins.
    display: dict[str, Any] = field(default_factory=dict)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "RegistryEntry":
        return cls(
            plugin_id=data.get("id", ""),
            name=data.get("name", ""),
            description=data.get("description", ""),
            repository=data.get("repository", ""),
            branch=data.get("branch", ""),
            author=data.get("author", ""),
            fiestaboard_version=data.get("fiestaboard_version", ""),
            icon=data.get("icon", "puzzle"),
            category=data.get("category", "utility"),
            plugin_type=data.get("plugin_type", "data"),
            added=data.get("added", ""),
            display=data.get("display", {}),
        )


@dataclass(frozen=True)
class PluginUpdateCheck:
    """Outcome of an upstream update check for one cloned external plugin.

    ``blocked_reason`` is non-empty only when an upstream commit exists but was
    deliberately withheld — currently because the incoming manifest requires a
    newer FiestaBoard core.  It is carried on the result rather than fetched by
    a separate call because it falls out of the same network round trip that
    decides ``available``; a companion function would either double the git
    traffic on an hourly poll or need its own cache.
    """

    #: True when an upstream commit exists that this core can actually run.
    available: bool

    #: Human-readable explanation when an update exists but is being held back.
    blocked_reason: str = ""


# ── registry loading ────────────────────────────────────────────────────────


def load_registry(registry_path: Path | None = None, *, strict: bool = False) -> list[RegistryEntry]:
    """Load the plugin registry JSON file.

    Args:
        registry_path: Explicit path.  When *None* the file is located
            relative to the project root.
        strict: Raise for missing, malformed or unreadable catalog data so
            discovery can distinguish an incomplete catalog from an empty one.

    Returns:
        List of :class:`RegistryEntry` objects.  Returns an empty list when the
        file is missing or unparseable.
    """
    if registry_path is None:
        project_root = Path(__file__).parent.parent.parent
        registry_path = project_root / REGISTRY_FILENAME

    if not registry_path.exists():
        if strict:
            raise FileNotFoundError(registry_path)
        logger.debug("Plugin registry not found at %s", registry_path)
        return []

    try:
        with open(registry_path, encoding="utf-8") as fh:
            data = json.load(fh)
    except (json.JSONDecodeError, OSError) as exc:
        if strict:
            raise
        logger.error("Failed to read plugin registry %s: %s", registry_path, exc)
        return []

    if not isinstance(data, dict) or not isinstance(data.get("plugins"), list):
        if strict:
            raise ValueError("Plugin registry must contain a plugins array")
        return []
    entries: list[RegistryEntry] = []
    for item in data["plugins"]:
        if not isinstance(item, dict):
            if strict:
                raise ValueError("Plugin registry entries must be objects")
            continue
        if strict and any(
            not isinstance(item[key], str)
            for key in ("id", "name", "repository", "description", "icon", "plugin_type")
            if key in item
        ):
            raise ValueError("Plugin registry identity and description fields must be strings")
        entry = RegistryEntry.from_dict(item)
        if not entry.plugin_id or not entry.repository:
            if strict:
                raise ValueError("Plugin registry entries need an id and repository")
            logger.warning("Skipping invalid registry entry: %s", item)
            continue
        entries.append(entry)

    logger.info("Loaded %d entries from plugin registry", len(entries))
    return entries


# ── naming convention helpers ────────────────────────────────────────────────


def validate_registry_repo_name(repo_url: str) -> tuple[bool, str]:
    """Check that a repository URL follows the registry naming convention.

    Registry plugins **must** live in a repository whose name matches
    `fiestaboard-plugin--{name}`.

    Args:
        repo_url: Full HTTPS URL of the repository.

    Returns:
        ``(True, "")`` when valid, ``(False, reason)`` otherwise.
    """
    repo_name = repo_name_from_url(repo_url)
    if not repo_name:
        return False, f"Cannot extract repository name from URL: {repo_url}"
    if not REGISTRY_NAME_RE.match(repo_name):
        return (
            False,
            f"Repository name '{repo_name}' does not follow the required "
            f"'{REGISTRY_PREFIX}{{name}}', "
            f"'{REGISTRY_TRANSITION_PREFIX}{{name}}' or "
            f"'{REGISTRY_OUTPUT_PREFIX}{{name}}' naming convention",
        )
    return True, ""


def plugin_id_from_repo_name(repo_name: str) -> str:
    """Derive the plugin id from a registry repo name.

    Accepts ``fiestaboard-plugin--{name}`` (data plugins),
    ``fiestaboard-transition--{name}`` (transition plugins) and
    ``fiestaboard-output--{name}`` (output plugins).  Dashes in the suffix
    are converted to underscores to match manifest id conventions.

    >>> plugin_id_from_repo_name("fiestaboard-plugin--my-weather")
    'my_weather'
    >>> plugin_id_from_repo_name("fiestaboard-transition--my-fade")
    'my_fade'
    >>> plugin_id_from_repo_name("fiestaboard-output--divoom-pixoo")
    'divoom_pixoo'
    """
    for prefix in REGISTRY_PREFIXES:
        if repo_name.startswith(prefix):
            return repo_name[len(prefix) :].replace("-", "_")
    return repo_name.replace("-", "_")


def repo_name_from_url(url: str) -> str:
    """Extract the repository name from a git URL.

    >>> repo_name_from_url("https://github.com/Org/fiestaboard-plugin--foo.git")
    'fiestaboard-plugin--foo'
    """
    url = url.rstrip("/")
    if url.endswith(".git"):
        url = url[:-4]
    return url.rsplit("/", 1)[-1] if "/" in url else ""


# ── git operations ───────────────────────────────────────────────────────────


def _validate_git_url(url: str) -> tuple[bool, str]:
    """Very basic validation that *url* looks like an HTTPS git URL.

    In addition to scheme checking we reject characters that could confuse
    ``git`` into treating the URL as an option (a leading ``-`` after the
    scheme), or shell metacharacters that have no business appearing in a
    repository URL.  This keeps the URL safe to pass to ``subprocess.run``
    even though we already invoke ``git`` without a shell.
    """
    if not isinstance(url, str) or not url:
        return False, "URL must be a non-empty string"
    if not any(url.startswith(s) for s in _ALLOWED_SCHEMES):
        return False, f"Only HTTPS URLs are supported (got {url!r})"
    if ".." in url or any(c in url for c in "\n\r\t \"'`$;|&<>\\"):
        return False, "URL contains invalid characters"

    # Parse and sanity-check the URL structure.
    from urllib.parse import urlparse

    try:
        parsed = urlparse(url)
    except ValueError:
        return False, "URL could not be parsed"
    if parsed.scheme != "https" or not parsed.hostname:
        return False, "URL must be a fully-qualified https URL"
    # Embedded credentials (https://user:pass@host) are not needed for
    # public clones and would leak into logs / process listings.
    if parsed.username is not None or parsed.password is not None:
        return False, "URL must not contain credentials"
    # Defence in depth: even after the scheme check, refuse to pass a value
    # that could be parsed as a CLI option.
    if url.lstrip().startswith("-"):
        return False, "URL must not start with '-'"
    return True, ""


def _validate_plugin_id(plugin_id: str) -> tuple[bool, str]:
    """Validate that *plugin_id* is safe to use as a single path segment."""
    if not isinstance(plugin_id, str) or not PLUGIN_ID_RE.match(plugin_id):
        return False, (f"Invalid plugin id {plugin_id!r}: must match {PLUGIN_ID_RE.pattern}")
    return True, ""


def _validate_git_ref(ref: str) -> tuple[bool, str]:
    """Validate a user-supplied git branch/tag name."""
    if not isinstance(ref, str):
        return False, "Invalid branch/tag: must be a string"
    if not GIT_REF_RE.fullmatch(ref):
        return False, (f"Invalid branch/tag {ref!r}: must match {GIT_REF_RE.pattern}")
    return True, ""


def clone_or_update_repo(
    repo_url: str,
    plugin_id: str,
    branch: str = "",
    *,
    external_dir: Path | None = None,
) -> tuple[bool, str]:
    """Clone a git repository, or fetch/reset if it already exists.

    For existing clones (the update path) the ``repo_url`` is not used —
    git fetches from whatever remote ``origin`` is already configured.  This
    means URL validation is intentionally skipped for that path, which also
    avoids a bug where the registry stores an empty ``repository_url`` for
    plugins loaded from disk.

    Shallow clones (``--depth 1``) are handled correctly: we use
    ``git fetch --depth=1 origin HEAD`` + ``git reset --hard FETCH_HEAD``
    instead of ``git pull --ff-only``, which fails on shallow histories.
    Fetching the explicit ``HEAD`` refspec is critical: a bare ``git fetch
    origin`` fetches all branches and sets ``FETCH_HEAD`` to an arbitrary one
    (often alphabetically first, e.g. ``gh-pages`` before ``main``), causing
    the subsequent reset to land on the wrong commit.  The next update-check
    would then always see a SHA mismatch and report a spurious update.

    For fresh installs, rather than ``git clone`` (which would require passing
    a user-provided URL as a subprocess argument and trigger
    ``py/command-line-injection``), we use ``git init`` followed by writing the
    remote URL directly to ``.git/config`` and then ``git fetch``.  This keeps
    ``repo_url`` out of every subprocess argument list.

    Args:
        repo_url: HTTPS URL of the repository (required for fresh installs).
        plugin_id: Plugin identifier.  The destination path is derived from
            this value after strict validation so that no user-controlled path
            escapes the external plugins directory.
        branch: Optional branch/tag.  Uses the remote default when empty.
        external_dir: Override the external plugins directory root.  When
            *None* :func:`get_external_plugins_dir` is used.

    Returns:
        ``(True, "")`` on success, ``(False, error_message)`` on failure.
    """
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
    _ext_dir = external_dir if external_dir is not None else get_external_plugins_dir()

    # ── Validate plugin_id ────────────────────────────────────────────────────
    if not PLUGIN_ID_RE.fullmatch(plugin_id):
        return False, f"Invalid plugin id {plugin_id!r}"
    # Rebuild from the literal allowed-character set so the value is sourced
    # from a constant, not from the user-provided parameter.
    _safe_id = "".join(c for c in plugin_id if c in _PLUGIN_ID_ALLOWED)
    if _safe_id != plugin_id:
        return False, f"Invalid plugin id {plugin_id!r}"

    # ── Inline canonical CodeQL py/path-injection barrier ─────────────────────
    # The CodeQL docs explicitly recognise ``os.path.normpath`` (or
    # ``os.path.realpath``) followed by a ``startswith`` containment check
    # as a py/path-injection sanitiser.  Keep the check and every sink in
    # the *same* scope (no cross-function returns) so the taint tracker
    # treats ``_candidate`` as sanitised at every downstream filesystem and
    # subprocess sink.
    _ext_root = os.path.realpath(str(_ext_dir))
    _ext_root_prefix = _ext_root + os.sep
    _candidate = os.path.realpath(os.path.join(_ext_root, _safe_id))
    if not _candidate.startswith(_ext_root_prefix):
        return False, "Plugin path is outside the external plugins directory"
    if _candidate == _ext_root:
        return False, "Refusing to install plugin at root directory"

    # Everything that touches the plugin's directory — the install/update
    # branch decision included — runs under its per-directory lock (#1828), so
    # concurrent operations on the same plugin serialize instead of corrupting
    # the working tree.  Operations on other plugins take other locks.
    with _dir_lock(plugin_id):
        # ── Update path (no URL required) ─────────────────────────────────────
        if os.path.isdir(os.path.join(_candidate, ".git")):
            try:
                subprocess.run(
                    ["git", "fetch", "--depth=1", "origin", "HEAD"],
                    cwd=_candidate,
                    check=True,
                    capture_output=True,
                    text=True,
                    timeout=120,
                    env=env,
                )
                subprocess.run(
                    ["git", "reset", "--hard", "FETCH_HEAD"],
                    cwd=_candidate,
                    check=True,
                    capture_output=True,
                    text=True,
                    timeout=30,
                    env=env,
                )
                logger.info("Updated existing plugin clone at %s", _candidate)
                return True, ""
            except subprocess.SubprocessError as exc:
                stderr = (getattr(exc, "stderr", None) or "").strip()
                msg = f"git fetch/reset failed: {stderr}" if stderr else f"git fetch/reset failed: {exc}"
                return False, msg

        # ── Fresh install — validate URL and optional branch ──────────────────
        ok, err = _validate_git_url(repo_url)
        if not ok:
            return False, err

        if branch:
            ok, err = _validate_git_ref(branch)
            if not ok:
                return False, err

        # ── git init + write remote URL to config + git fetch ─────────────────
        # Writing repo_url to .git/config (a normal file write) avoids passing a
        # user-controlled value as a subprocess argument (py/command-line-injection).
        os.makedirs(_candidate, exist_ok=True)
        try:
            subprocess.run(
                ["git", "init", "--quiet"],
                cwd=_candidate,
                check=True,
                capture_output=True,
                text=True,
                timeout=30,
                env=env,
            )
            _git_config_path = os.path.join(_candidate, ".git", "config")
            with open(_git_config_path, "a") as _cfg:
                _cfg.write(f'[remote "origin"]\n\turl = {repo_url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n')
            _fetch_cmd = ["git", "fetch", "--depth=1", "origin"]
            if branch:
                _fetch_cmd.append(branch)
            else:
                _fetch_cmd.append("HEAD")
            subprocess.run(
                _fetch_cmd,
                cwd=_candidate,
                check=True,
                capture_output=True,
                text=True,
                timeout=120,
                env=env,
            )
            subprocess.run(
                ["git", "reset", "--hard", "FETCH_HEAD"],
                cwd=_candidate,
                check=True,
                capture_output=True,
                text=True,
                timeout=30,
                env=env,
            )
            logger.info("Installed external plugin repository to %s", _candidate)
            return True, ""
        except subprocess.SubprocessError as exc:
            shutil.rmtree(_candidate, ignore_errors=True)
            stderr = (getattr(exc, "stderr", None) or "").strip()
            msg = f"git clone failed: {stderr}" if stderr else f"git clone failed: {exc}"
            return False, msg
        except OSError as exc:
            shutil.rmtree(_candidate, ignore_errors=True)
            return False, f"git clone failed (I/O error): {exc}"


def get_remote_head_sha(dest_dir: Path) -> str | None:
    """Return the remote HEAD SHA for the origin of an existing clone.

    Uses ``git ls-remote`` which is a lightweight network operation that does
    not modify the local repository.  Returns *None* on any error.
    """
    if not dest_dir.exists() or not (dest_dir / ".git").is_dir():
        return None

    try:
        # Get the remote URL from the local clone
        result = subprocess.run(
            ["git", "-C", str(dest_dir), "remote", "get-url", "origin"],
            capture_output=True,
            text=True,
            timeout=30,
        )
        if result.returncode != 0:
            return None
        remote_url = result.stdout.strip()
        # Validate the URL read from the local git config before passing it
        # into another subprocess call (prevents command/path injection).
        ok, _ = _validate_git_url(remote_url)
        if not ok:
            return None
        # Re-derive remote_url from a regex match so the subprocess sink
        # does not see it as tainted (CodeQL py/command-line-injection).
        _url_m = re.fullmatch(r"https://[^\x00-\x1f\s\"'<>\\]+", remote_url)
        if not _url_m:
            return None
        remote_url = _url_m.group(0)

        # Determine the default branch name tracked locally
        branch_result = subprocess.run(
            ["git", "-C", str(dest_dir), "rev-parse", "--abbrev-ref", "HEAD"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        branch = branch_result.stdout.strip() or "main"
        # Allow only characters that are legal in git branch names and safe
        # as subprocess arguments (prevents argument injection).
        # Re-derive branch from the match result so the subprocess sink
        # does not see it as tainted (CodeQL py/command-line-injection).
        _branch_m = re.match(r"^[A-Za-z0-9_./-]+$", branch)
        if not _branch_m:
            return None
        branch = _branch_m.group(0)

        # Query the remote for the latest SHA
        ls_result = subprocess.run(
            ["git", "ls-remote", "--heads", remote_url, branch],
            capture_output=True,
            text=True,
            timeout=30,
            env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
        )
        if ls_result.returncode == 0 and ls_result.stdout.strip():
            # Output format: "<sha>\trefs/heads/<branch>"
            return ls_result.stdout.strip().split()[0]

        # The local branch name (e.g. "master") does not exist on the remote
        # (e.g. remote default is "main").  This happens because git init
        # creates "master" by default but most plugin repos use "main".
        # Fall back to the remote's advertised HEAD ref so updates are still
        # detected correctly regardless of local/remote branch name mismatch.
        ls_result = subprocess.run(
            ["git", "ls-remote", remote_url, "HEAD"],
            capture_output=True,
            text=True,
            timeout=30,
            env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
        )
        if ls_result.returncode != 0 or not ls_result.stdout.strip():
            return None
        return ls_result.stdout.strip().split()[0]
    except (subprocess.SubprocessError, IndexError, OSError):
        return None


def get_local_head_sha(dest_dir: Path) -> str | None:
    """Return the local HEAD SHA of a cloned plugin repository."""
    if not dest_dir.exists() or not (dest_dir / ".git").is_dir():
        return None
    try:
        result = subprocess.run(
            ["git", "-C", str(dest_dir), "rev-parse", "HEAD"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        return result.stdout.strip() if result.returncode == 0 else None
    except (subprocess.SubprocessError, OSError):
        return None


def _read_remote_manifest(dest_dir: Path) -> dict[str, Any] | None:
    """Return the *incoming* ``manifest.json`` at the remote head, or ``None``.

    Reads it **without touching the working tree**: ``git fetch`` only writes
    into ``.git`` (objects plus ``FETCH_HEAD``) and ``git show`` reads the
    blob straight out of the object database.  Nothing is checked out, so a
    refused update leaves the plugin exactly as it was.

    ``None`` whenever it cannot be read — missing remote, unreadable or
    malformed manifest.
    """
    if not dest_dir.exists() or not (dest_dir / ".git").is_dir():
        return None

    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
    try:
        # The local branch name is only a hint about which remote branch this
        # clone tracks; fall back to the remote's advertised HEAD exactly like
        # get_remote_head_sha does, because ``git init`` creates "master"
        # while most plugin repos publish "main".
        branch_result = subprocess.run(
            ["git", "-C", str(dest_dir), "rev-parse", "--abbrev-ref", "HEAD"],
            capture_output=True,
            text=True,
            timeout=10,
            env=env,
        )
        refs: list[str] = []
        branch = branch_result.stdout.strip()
        # Re-derive the branch from the match result so the subprocess sink
        # does not see it as tainted (CodeQL py/command-line-injection).
        branch_m = re.fullmatch(r"[A-Za-z0-9_./-]+", branch)
        if branch_m and branch_m.group(0) != "HEAD":
            refs.append(branch_m.group(0))
        refs.append("HEAD")

        fetched = False
        for ref in refs:
            fetch_result = subprocess.run(
                ["git", "-C", str(dest_dir), "fetch", "--quiet", "--depth=1", "origin", ref],
                capture_output=True,
                text=True,
                timeout=120,
                env=env,
            )
            if fetch_result.returncode == 0:
                fetched = True
                break
        if not fetched:
            return None

        show_result = subprocess.run(
            ["git", "-C", str(dest_dir), "show", "FETCH_HEAD:manifest.json"],
            capture_output=True,
            text=True,
            timeout=30,
            env=env,
        )
        if show_result.returncode != 0:
            return None
        data = json.loads(show_result.stdout)
    except (subprocess.SubprocessError, OSError, json.JSONDecodeError):
        return None

    return data if isinstance(data, dict) else None


def _read_remote_manifest_version(dest_dir: Path) -> str:
    """Return the *incoming* manifest's ``fiestaboard_version`` constraint.

    ``""`` whenever the constraint cannot be determined — missing remote,
    unreadable or malformed manifest, no ``fiestaboard_version`` key.
    Callers treat that as "no opinion" and fall back to the plain SHA
    comparison, so a network hiccup can never freeze a user's updates.
    """
    return _manifest_version_constraint(_read_remote_manifest(dest_dir))


def _manifest_version_constraint(data: dict[str, Any] | None) -> str:
    """The ``fiestaboard_version`` constraint of a raw manifest, or ``""``."""
    if data is None:
        return ""
    # RegistryEntry.from_dict is the tolerant parser: every field has a
    # default and none is required, so a manifest written for a *newer* core
    # still yields its version floor.  PluginManifest.from_dict would be the
    # wrong tool here — it requires keys and parses nested structures, and the
    # manifests this guard exists for are exactly the ones this core cannot
    # parse.
    return RegistryEntry.from_dict(data).fiestaboard_version


def check_plugin_update_available(dest_dir: Path) -> PluginUpdateCheck:
    """Check whether an external plugin has an upstream update it can run.

    An update is available when the remote has commits not yet pulled locally
    **and** the incoming manifest's ``fiestaboard_version`` floor is satisfied
    by the running core.  Pulling a manifest this core cannot parse makes the
    loader reject the plugin outright, which removes it from the user's board
    — see ``KNOWN_SETTINGS_WIDGETS`` in :mod:`src.plugins.manifest`.
    """
    local = get_local_head_sha(dest_dir)
    remote = get_remote_head_sha(dest_dir)
    if local is None or remote is None:
        return PluginUpdateCheck(available=False)
    if local == remote:
        # Already up to date — never spend a network round trip reading a
        # manifest we have on disk.
        return PluginUpdateCheck(available=False)

    return _check_incoming(dest_dir, remote, lambda: _read_remote_manifest(dest_dir))


def _check_incoming(
    dest_dir: Path, remote: str, read_manifest: Callable[[], dict[str, Any] | None]
) -> PluginUpdateCheck:
    """Apply the same refusal and compatibility rules during setup and regular updates."""
    # A release that was already applied and refused (rolled back: it failed
    # verification or did not load) is not offered again; any other commit
    # is a newer release, and clears the memory (src/plugins/update_refusals.py).
    from .update_refusals import forget_refused_update, refused_update

    refused = refused_update(dest_dir.name)
    if refused is not None:
        if refused.sha == remote:
            return PluginUpdateCheck(
                available=False,
                blocked_reason=(
                    f"Release {remote[:12]} was refused when it was applied and is not offered again "
                    f"(a newer release will be): {refused.reason}"
                ),
            )
        forget_refused_update(dest_dir.name)

    incoming = read_manifest()

    # Output plugins drive a board, so their contract major is a hard gate
    # (plan D8, gate 1 of 3): an incoming output_api this core does not
    # implement is never offered, and an output plugin is never updated
    # blind -- an unreadable incoming manifest holds the update back too.
    if _local_plugin_type(dest_dir) == "output" or (incoming or {}).get("plugin_type") == "output":
        refusal = output_api_refusal(incoming)
        if refusal:
            logger.info("Holding back output plugin update in %s: %s", dest_dir, refusal)
            return PluginUpdateCheck(available=False, blocked_reason=refusal)

    return check_core_compatibility(incoming)


def check_core_compatibility(incoming: dict[str, Any] | None) -> PluginUpdateCheck:
    """Check the incoming version floor for both in-app updates and bundled pins."""
    constraint = _manifest_version_constraint(incoming)
    if not isinstance(constraint, str):
        return PluginUpdateCheck(False, "Invalid fiestaboard_version")
    if not constraint:
        return PluginUpdateCheck(available=True)

    # Imported lazily: loader imports this module at import time, so a
    # module-level import here would be circular.  Reusing the loader's
    # comparator keeps one definition of "does this core satisfy the floor".
    from .loader import _check_version_constraint, _get_fiestaboard_version

    satisfied, reason = _check_version_constraint(constraint, _get_fiestaboard_version())
    if satisfied:
        # Includes constraints this core cannot parse: the loader's comparator
        # reports those as satisfied, and failing open is deliberate.
        return PluginUpdateCheck(available=True)

    logger.info("Holding back plugin update: %s", reason)
    return PluginUpdateCheck(available=False, blocked_reason=reason)


def _local_plugin_type(plugin_dir: Path) -> str:
    """The ``plugin_type`` of the manifest on disk (``"data"`` when absent,
    ``""`` when the manifest is unreadable)."""
    try:
        data = json.loads((plugin_dir / "manifest.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return ""
    if not isinstance(data, dict):
        return ""
    plugin_type = data.get("plugin_type", "data")
    return plugin_type if isinstance(plugin_type, str) else ""


def output_api_refusal(manifest: dict[str, Any] | None) -> str:
    """Why this core cannot run an output plugin with *manifest*, or ``""``.

    The same rule the loader applies (``SUPPORTED_OUTPUT_API``), read off a
    raw manifest so the update check can apply it before anything is pulled.
    """
    # Lazy: src.outputs is heavier than this module needs at import time.
    from src.outputs.output_manifest import SUPPORTED_OUTPUT_API

    low, high = SUPPORTED_OUTPUT_API
    supported = f"{low}" if low == high else f"{low}-{high}"
    if manifest is None:
        return "The update's manifest could not be read, so it is not offered for an output plugin."
    if manifest.get("plugin_type") != "output":
        return "The update is no longer an output plugin; a board depends on this one."
    block = manifest.get("output")
    api = block.get("output_api") if isinstance(block, dict) else None
    if not isinstance(api, int) or isinstance(api, bool):
        return f"The update declares no output_api; this FiestaBoard supports output_api {supported}."
    if not low <= api <= high:
        return f"The update needs output_api {api}; this FiestaBoard supports output_api {supported}."
    return ""


def _rollback_checkout(plugin_dir: Path, sha: str) -> bool:
    """Reset a plugin checkout to *sha* (a commit it held before an update).

    A shallow update fetch adds the new commit beside the old one, so the old
    commit's objects are still in the clone and the reset needs no network.
    """
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        return False
    try:
        subprocess.run(
            ["git", "-C", str(plugin_dir), "reset", "--quiet", "--hard", sha],
            check=True,
            capture_output=True,
            text=True,
            timeout=30,
            env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
        )
    except (subprocess.SubprocessError, OSError) as exc:
        logger.error("Could not roll %s back to %s: %s", plugin_dir, sha, exc)
        return False
    return True


def _remember_refused(plugin_id: str, plugin_dir: Path, reason: str) -> None:
    """Record the commit now checked out (the release being refused) so the
    update check does not offer it again. Called before the rollback."""
    from .update_refusals import remember_refused_update

    remember_refused_update(plugin_id, get_local_head_sha(plugin_dir), reason)


@dataclass(frozen=True)
class UpdateOutcome:
    """What :func:`update_external_plugin` did."""

    ok: bool
    #: Why it failed, for the person who asked (empty on success).
    error: str = ""
    #: ``"fetch"`` (git failed; nothing changed), ``"load"`` (the update is
    #: on disk but would not load), or ``"rolled_back"`` (an output plugin's
    #: update was refused and its previous commit restored).
    stage: str = ""


def _fetch_seed_update(plugin_dir: Path, previous: str) -> UpdateOutcome | None:
    """Return early on an unchanged or unavailable HEAD. Otherwise check out the exact
    commit we inspected and let the normal update verification and rollback run.
    """

    def git(*args: str) -> str:
        return subprocess.run(
            ["git", *args],
            cwd=plugin_dir,
            check=True,
            capture_output=True,
            text=True,
            timeout=5,
            env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
        ).stdout.strip()

    with _dir_lock(plugin_dir.name):
        try:
            git("fetch", "--quiet", "--depth=1", "origin", "HEAD")
            sha = git("rev-parse", "FETCH_HEAD")
            if sha == previous:
                return UpdateOutcome(True)
            if not re.fullmatch(r"[0-9a-f]{40}", sha):
                return UpdateOutcome(False, "Invalid upstream commit", "fetch")
            manifest = json.loads(git("show", f"{sha}:manifest.json"))
            if not isinstance(manifest, dict) or manifest.get("id") != plugin_dir.name:
                return UpdateOutcome(False, "Unexpected output manifest", "fetch")
            check = _check_incoming(plugin_dir, sha, lambda: manifest)
            if not check.available:
                return UpdateOutcome(False, check.blocked_reason, "fetch")
            try:
                git("reset", "--hard", sha)
            except (OSError, subprocess.SubprocessError):
                _rollback_checkout(plugin_dir, previous)
                raise
        except (OSError, subprocess.SubprocessError, ValueError) as exc:
            return UpdateOutcome(False, str(exc), "fetch")
    return None


def update_external_plugin(
    plugin_id: str,
    external_dir: Path | None = None,
    *,
    reload: Callable[[], str | None] | None = None,
    fresh_seed: bool = False,
) -> UpdateOutcome:
    """Pull an installed plugin's upstream head, verify it, and reload it.

    *reload* reloads the plugin and returns why the **installed copy** did
    not load (``None`` when it did).

    Data and transition plugins keep the long-standing rule: an update that
    fails verification is left installed and reported (it may be the only
    copy a user has). An **output plugin** drives a board, so its update is
    all-or-nothing (plan D8, gate 2 of 3): if the new commit fails
    verification or does not load, the checkout is reset to the commit it
    held before (``get_local_head_sha``) and reloaded, and the update is
    reported as refused. The refused commit is remembered
    (:mod:`src.plugins.update_refusals`) so the update check does not offer
    it again.
    """
    if not PLUGIN_ID_RE.fullmatch(plugin_id):
        return UpdateOutcome(False, f"Invalid plugin id {plugin_id!r}", "fetch")
    _safe_id = "".join(c for c in plugin_id if c in _PLUGIN_ID_ALLOWED)
    if _safe_id != plugin_id:
        return UpdateOutcome(False, f"Invalid plugin id {plugin_id!r}", "fetch")
    _ext_dir = external_dir if external_dir is not None else get_external_plugins_dir()
    # Same CodeQL path-injection barrier as clone_or_update_repo.
    _ext_root = os.path.realpath(str(_ext_dir))
    _candidate = os.path.realpath(os.path.join(_ext_root, _safe_id))
    if not _candidate.startswith(_ext_root + os.sep):
        return UpdateOutcome(False, "Plugin path is outside the external plugins directory", "fetch")
    plugin_dir = Path(_candidate)

    previous = get_local_head_sha(plugin_dir)
    was_output = _local_plugin_type(plugin_dir) == "output"

    if fresh_seed:
        if not previous or not was_output:
            return UpdateOutcome(False, "Expected a bundled output checkout", "fetch")
        result = _fetch_seed_update(plugin_dir, previous)
        if result is not None:
            return result
    else:
        ok, err = clone_or_update_repo("", _safe_id, external_dir=_ext_dir)
        if not ok:
            return UpdateOutcome(False, err, "fetch")

    is_output = was_output or _local_plugin_type(plugin_dir) == "output"
    verified, reason = verify_installed_plugin(_safe_id, plugin_dir)
    if not verified and not is_output:
        logger.error("Plugin %s failed validation after update but was left installed: %s", _safe_id, reason)
        verified = True
    if verified and reload is not None:
        load_error = reload()
        if load_error:
            if not is_output:
                return UpdateOutcome(False, load_error, "load")
            verified, reason = False, load_error
    if verified:
        return UpdateOutcome(True)

    _remember_refused(_safe_id, plugin_dir, reason)
    if previous is None or not _rollback_checkout(plugin_dir, previous):
        logger.error("Output plugin %s failed its update and could not be rolled back: %s", _safe_id, reason)
        return UpdateOutcome(False, f"The update cannot run and could not be rolled back: {reason}", "load")
    if reload is not None:
        after = reload()
        if after:
            logger.error("Output plugin %s rolled back to %s but still does not load: %s", _safe_id, previous, after)
    logger.error("Output plugin %s update refused; rolled back to %s: %s", _safe_id, previous, reason)
    return UpdateOutcome(
        False,
        f"The update was refused and the plugin rolled back to the version it had ({previous[:12]}): {reason}",
        "rolled_back",
    )


def remove_external_plugin(dest_dir: Path) -> bool:
    """Remove a cloned external plugin directory.

    Returns:
        ``True`` if removed, ``False`` if the directory did not exist.
    """
    if dest_dir.exists():
        shutil.rmtree(dest_dir)
        logger.info("Removed external plugin directory: %s", dest_dir)
        return True
    return False


# ── high-level helpers ───────────────────────────────────────────────────────


#: Marker file written after the one-time copy from the legacy
#: ``<root>/external_plugins`` location.  Its presence prevents re-migration,
#: which would otherwise resurrect plugins the user has since uninstalled
#: (the #937 invariant).
_LEGACY_MIGRATION_MARKER = ".legacy-migration-done"

#: Suffix for the hidden temp dirs used while copying a plugin out of the
#: legacy location.  Dot-prefixed names are ignored by plugin discovery.
_MIGRATION_TMP_SUFFIX = ".fbmigrate-tmp"


def get_external_plugins_dir(project_root: Path | None = None) -> Path:
    """Return the directory used for cloned external plugins.

    Lives at ``<root>/data/external_plugins`` so the clone cache sits inside
    the ``data/`` volume that every deployment already persists (it holds
    ``config.json``).  The historical ``<root>/external_plugins`` location
    needed its own bind mount; compose files predating that mount lost all
    plugin code on every container recreate and re-cloned everything from
    GitHub on the next boot.

    On first call, plugins found in the legacy location are copied over
    (existing targets are never overwritten).  The copy runs exactly once —
    guarded by a marker file — so a plugin uninstalled later is not
    resurrected from the stale legacy directory.

    The directory is created if it does not exist.
    """
    if project_root is None:
        project_root = Path(__file__).parent.parent.parent
        # Default resolves through the central data-dir seam (src/paths.py)
        # so FIESTABOARD_DATA_DIR redirects the clone cache too. The legacy
        # fallback below stays relative to the repo root either way.
        ext_dir = get_data_dir() / EXTERNAL_PLUGINS_DIR
    else:
        ext_dir = project_root / "data" / EXTERNAL_PLUGINS_DIR
    ext_dir.mkdir(parents=True, exist_ok=True)

    marker = ext_dir / _LEGACY_MIGRATION_MARKER
    legacy_dir = project_root / EXTERNAL_PLUGINS_DIR
    if not marker.exists() and legacy_dir.is_dir():
        # Remove temp dirs left behind by a crashed earlier attempt.  They
        # are dot-prefixed, so the plugin loader never discovers them.
        for stale in ext_dir.glob(f".*{_MIGRATION_TMP_SUFFIX}"):
            shutil.rmtree(stale, ignore_errors=True)

        migrated = 0
        for entry in legacy_dir.iterdir():
            if not entry.is_dir() or entry.name.startswith("."):
                continue
            target = ext_dir / entry.name
            if target.exists():
                continue
            # Copy to a hidden temp dir, then rename into place.  The rename
            # is atomic (same filesystem), so the destination either has the
            # complete plugin or nothing — a crash mid-copy can never leave a
            # partial dir that later boots would skip as "already migrated".
            tmp = ext_dir / f".{entry.name}{_MIGRATION_TMP_SUFFIX}"
            try:
                shutil.copytree(entry, tmp, symlinks=True)
                tmp.rename(target)
                migrated += 1
            except OSError:
                # Includes a concurrent copier winning the rename (ENOTEMPTY /
                # EEXIST): their completed copy stays; only our temp is
                # discarded.  The marker is still written below (one-shot
                # semantics, #937) — an enabled plugin that failed to copy is
                # re-cloned from its registry source by the boot reconcile.
                logger.exception(
                    "Failed to migrate legacy external plugin '%s'",
                    entry.name,
                )
                shutil.rmtree(tmp, ignore_errors=True)
        if migrated:
            logger.info(
                "Migrated %d external plugin(s) from legacy %s to %s",
                migrated,
                legacy_dir,
                ext_dir,
            )
    # Always write the marker (even when the legacy dir was absent or empty)
    # so the scan runs at most once per data volume.
    marker.touch(exist_ok=True)

    return ext_dir


def verify_installed_plugin(plugin_id: str, plugin_dir: Path) -> tuple[bool, str]:
    """Check that a freshly-cloned plugin can actually work on this box.

    Returns ``(True, "")`` when usable, ``(False, reason)`` otherwise.  The
    reason is written for the person installing the plugin, not for a log.
    """
    # Imported here: manifest/install_check pull in the plugin package, and
    # sources is imported during its initialisation.
    from .install_check import validate_install
    from .manifest import load_manifest

    manifest, manifest_errors = load_manifest(plugin_dir / "manifest.json")
    if manifest is None:
        detail = "; ".join(manifest_errors) or "manifest.json could not be read"
        return False, f"{plugin_id}: {detail}"

    result = validate_install(plugin_id, plugin_dir, manifest)
    for warning in result.warnings:
        logger.warning("Plugin %s: %s", plugin_id, warning)
    if result.ok:
        return True, ""
    return False, f"{plugin_id}: " + "; ".join(result.errors)


def _install_and_verify(
    repo_url: str,
    plugin_id: str,
    branch: str,
    external_dir: Path,
) -> tuple[bool, str]:
    """Clone/update a plugin, then refuse a *fresh* install that cannot work.

    An update that fails validation is left in place and only logged: the
    plugin was already installed and may be driving a board, so tearing it
    out is a worse outcome than leaving it broken and loudly reported. The
    failure surfaces through the loader's error list instead. An **output
    plugin**'s failed update is rolled back to its previous commit instead
    (plan D8): a board must never be left on a copy that cannot run.
    """
    # ── Validate plugin_id ────────────────────────────────────────────────────
    if not PLUGIN_ID_RE.fullmatch(plugin_id):
        return False, f"Invalid plugin id {plugin_id!r}"
    # Rebuild from the literal allowed-character set so the value is sourced
    # from a constant, not from the user-provided parameter.
    _safe_id = "".join(c for c in plugin_id if c in _PLUGIN_ID_ALLOWED)
    if _safe_id != plugin_id:
        return False, f"Invalid plugin id {plugin_id!r}"

    # ── Inline canonical CodeQL py/path-injection barrier ─────────────────────
    # Same pattern as clone_or_update_repo: realpath + containment check, with
    # the check and every filesystem sink in this one scope so the taint
    # tracker treats ``_candidate`` as sanitised.  This matters more here than
    # most places -- the rejection path below *deletes* the directory.
    #
    # The containment check duplicates the identical one in
    # clone_or_update_repo, deliberately.  It cannot be reached independently
    # (that function refuses the same paths first, with the same message), so
    # removing it changes no test.  It stays because CodeQL only treats the
    # rmtree below as sanitised when the barrier is in the *same* function,
    # and because a delete deserves the second layer regardless.
    _ext_root = os.path.realpath(str(external_dir))
    _ext_root_prefix = _ext_root + os.sep
    _candidate = os.path.realpath(os.path.join(_ext_root, _safe_id))
    if not _candidate.startswith(_ext_root_prefix):
        return False, "Plugin path is outside the external plugins directory"
    if _candidate == _ext_root:
        return False, "Refusing to install plugin at root directory"

    was_installed = os.path.isdir(_candidate)
    previous = get_local_head_sha(Path(_candidate)) if was_installed else None
    was_output = was_installed and _local_plugin_type(Path(_candidate)) == "output"

    ok, err = clone_or_update_repo(repo_url, plugin_id, branch, external_dir=external_dir)
    if not ok:
        return ok, err

    verified, reason = verify_installed_plugin(_safe_id, Path(_candidate))
    if verified:
        return True, ""

    if was_installed and (was_output or _local_plugin_type(Path(_candidate)) == "output"):
        _remember_refused(_safe_id, Path(_candidate), reason)
        if previous is not None and _rollback_checkout(Path(_candidate), previous):
            logger.error("Output plugin %s update refused; rolled back to %s: %s", _safe_id, previous, reason)
            return False, (
                f"The update was refused and the plugin rolled back to the version it had ({previous[:12]}): {reason}"
            )
        logger.error("Output plugin %s failed its update and could not be rolled back: %s", _safe_id, reason)
        return False, f"The update cannot run and could not be rolled back: {reason}"

    if was_installed:
        logger.error(
            "Plugin %s failed validation after update but was left installed: %s",
            _safe_id,
            reason,
        )
        return True, ""

    logger.error("Rejecting install of %s: %s", _safe_id, reason)
    shutil.rmtree(_candidate, ignore_errors=True)
    return False, (f"This plugin cannot run on FiestaBoard as published and was not installed. {reason}")


def install_registry_plugin(
    entry: RegistryEntry,
    external_dir: Path | None = None,
) -> tuple[bool, str]:
    """Clone a plugin listed in the registry.

    Validates the naming convention before cloning.

    Returns:
        ``(True, "")`` on success, ``(False, reason)`` on failure.
    """
    ok, err = validate_registry_repo_name(entry.repository)
    if not ok:
        return False, err

    ok, err = _validate_plugin_id(entry.plugin_id)
    if not ok:
        return False, err

    if external_dir is None:
        external_dir = get_external_plugins_dir()

    return _install_and_verify(entry.repository, entry.plugin_id, entry.branch, external_dir)


def install_git_plugin(
    repo_url: str,
    plugin_id: str | None = None,
    branch: str = "",
    external_dir: Path | None = None,
) -> tuple[bool, str]:
    """Clone an arbitrary public git repository as a plugin.

    Custom git plugins do **not** need to follow the
    ``fiestaboard-plugin--`` naming convention.

    Args:
        repo_url: HTTPS URL of the repository.
        plugin_id: Override the derived plugin id.  When *None* the id is
            derived from the repository name.
        branch: Optional branch or tag to check out.
        external_dir: Override the external plugins directory.

    Returns:
        ``(True, "")`` on success, ``(False, reason)`` on failure.
    """
    # Validate the URL up front so an invalid value can't influence path
    # construction or be passed to ``git`` as an option.
    ok, err = _validate_git_url(repo_url)
    if not ok:
        return False, err

    if external_dir is None:
        external_dir = get_external_plugins_dir()

    repo_name = repo_name_from_url(repo_url)
    if not repo_name:
        return False, f"Cannot determine repository name from URL: {repo_url}"

    if plugin_id is None:
        plugin_id = plugin_id_from_repo_name(repo_name)

    ok, err = _validate_plugin_id(plugin_id)
    if not ok:
        return False, err

    return _install_and_verify(repo_url, plugin_id, branch, external_dir)
