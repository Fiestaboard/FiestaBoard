"""Startup guard for a store file that is on disk but unusable.

A file that does not parse, or parses to the wrong shape (``[1, 2, 3]`` where
an object belongs), used to crash its owner on every start, so the API
crash-looped until someone copied a ``*.pre-restore-*`` file back by hand.
:func:`quarantine_corrupt_file` moves the bad file aside instead, never
deleting it, and brings back the newest valid snapshot when there is one. The
caller falls back to its defaults when there is not.

Snapshots, newest first by the UTC timestamp in their name (not mtime:
``shutil.copy2`` keeps the source's mtime, and a Pi without an RTC can boot
with its clock in the past):

* ``<name>.pre-restore-<YYYYmmdd-HHMMSS>[-<id>]``: what a backup restore
  replaced.
* ``update-backups/pre-update-<YYYYmmddTHHMMSS.mmmZ>.json``: every store,
  taken on each version change, so usually newer and one consistent set.

Recovery is still per file: a store recovered from one snapshot can disagree
with the others (a page a collection no longer lists, for instance).

Each quarantine is recorded in :data:`NOTICE_FILENAME` beside the store, which
``GET /health`` reports as ``quarantined_stores`` until the file is removed.
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Callable, Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from src.atomic_io import write_json_atomic

logger = logging.getLogger(__name__)

#: Written beside the stores, one entry per quarantine; never pruned here.
NOTICE_FILENAME = "store_quarantine_notice.json"

_PRE_RESTORE_STAMP = re.compile(r"\.pre-restore-(\d{8}-\d{6})")
_PRE_UPDATE_STAMP = re.compile(r"^pre-update-(\d{8}T\d{6})")


class UnpreservedCorruptFile(RuntimeError):
    """A corrupt store file could not be moved aside.

    Raised instead of starting on defaults: the owner's next save would
    replace the only copy of the file. Deliberately not an ``OSError``, which
    some owners swallow as "no data". Fix the data directory's permissions
    (or move the file by hand) and restart.
    """


def is_json_object(data: Any) -> bool:
    return isinstance(data, dict)


def _snapshots(path: Path) -> Iterator[tuple[datetime, str, Callable[[], Any]]]:
    """(timestamp, name, loader) for every snapshot that may hold *path*."""
    for snapshot in path.parent.glob(f"{path.name}.pre-restore-*"):
        match = _PRE_RESTORE_STAMP.search(snapshot.name)
        if not match:
            continue
        try:
            stamp = datetime.strptime(match.group(1), "%Y%m%d-%H%M%S").replace(tzinfo=UTC)
        except ValueError:
            continue
        yield stamp, snapshot.name, lambda snapshot=snapshot: json.loads(snapshot.read_text(encoding="utf-8"))

    key = path.name.removesuffix(".json")

    def from_update(snapshot: Path) -> Any:
        document = json.loads(snapshot.read_text(encoding="utf-8"))
        return document.get("data", {}).get(key) if isinstance(document, dict) else None

    for snapshot in (path.parent / "update-backups").glob("pre-update-*.json"):
        match = _PRE_UPDATE_STAMP.match(snapshot.name)
        if not match:
            continue
        try:
            stamp = datetime.strptime(match.group(1), "%Y%m%dT%H%M%S").replace(tzinfo=UTC)
        except ValueError:
            continue
        yield stamp, f"update-backups/{snapshot.name}", lambda snapshot=snapshot: from_update(snapshot)


def _newest_valid_snapshot(path: Path, valid: Callable[[Any], bool]) -> tuple[str, Any] | None:
    for _, name, load in sorted(_snapshots(path), key=lambda item: item[0], reverse=True):
        try:
            data = load()
        except (OSError, ValueError):
            continue
        if data is not None and valid(data):
            return name, data
    return None


def _record_notice(path: Path, aside: Path, recovered_from: str | None) -> None:
    notice = path.parent / NOTICE_FILENAME
    try:
        entries = json.loads(notice.read_text(encoding="utf-8"))
        if not isinstance(entries, list):
            entries = []
    except (OSError, ValueError):
        entries = []
    entries.append(
        {
            "store": path.name,
            "aside_file": aside.name,
            "recovered_from": recovered_from,
            "at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
    )
    try:
        write_json_atomic(notice, entries)
    except OSError as exc:
        logger.error("Could not record the store quarantine notice: %s", exc)


def quarantined_stores(data_dir: Path) -> list[str]:
    """Store files quarantined since the notice was last removed, sorted."""
    try:
        entries = json.loads((data_dir / NOTICE_FILENAME).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(entries, list):
        return []
    return sorted({e["store"] for e in entries if isinstance(e, dict) and isinstance(e.get("store"), str)})


def quarantine_corrupt_file(
    path: Path,
    *,
    label: str,
    reason: str,
    valid: Callable[[Any], bool] = is_json_object,
) -> Any | None:
    """Move unusable *path* to ``<name>.corrupt-<ts>`` and recover what can be.

    Returns the newest valid snapshot's data, already written back to *path*,
    or ``None`` when there is none, leaving *path* absent so the owner starts
    from its defaults. An empty file is recovered the same way when a valid
    snapshot exists; with none it holds nothing to preserve and is left where
    it is (``None``).

    Raises:
        UnpreservedCorruptFile: the file could not be moved aside.
    """
    try:
        empty = not path.read_bytes().strip()
    except OSError:
        empty = False
    found = _newest_valid_snapshot(path, valid)
    if empty and found is None:
        logger.warning("%s: %s is empty; starting from defaults", label, path)
        return None

    stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S-%f")
    aside = path.with_name(f"{path.name}.corrupt-{stamp}")
    try:
        path.replace(aside)
    except OSError as exc:
        logger.critical("%s: %s is corrupt (%s) and could not be moved aside (%s)", label, path, reason, exc)
        raise UnpreservedCorruptFile(
            f"{label}: {path} is corrupt ({reason}) and could not be moved aside ({exc}). "
            "Refusing to start on defaults, which would overwrite it. Move the file away by hand and restart."
        ) from exc
    logger.critical("%s: %s is corrupt (%s); moved it aside to %s", label, path, reason, aside.name)

    if found is None:
        logger.critical("%s: no valid snapshot of %s; starting from defaults", label, path.name)
        _record_notice(path, aside, None)
        return None
    snapshot, data = found
    try:
        write_json_atomic(path, data)
    except OSError as exc:
        logger.critical("%s: could not write back %s (%s); using it in memory only", label, snapshot, exc)
    else:
        logger.critical("%s: recovered %s from %s", label, path.name, snapshot)
    _record_notice(path, aside, snapshot)
    return data
