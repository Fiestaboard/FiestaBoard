"""Startup guard for a store file that is on disk but unusable.

A file that does not parse, or parses to the wrong shape (``[1, 2, 3]`` where
an object belongs), used to crash its owner on every start, so the API
crash-looped until someone copied a ``*.pre-restore-*`` file back by hand.
:func:`quarantine_corrupt_file` moves the bad file aside instead, never
deleting it, and brings back the newest valid pre-restore snapshot when there
is one. The caller falls back to its defaults when there is not.
"""

from __future__ import annotations

import json
import logging
import os
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from src.atomic_io import write_json_atomic

logger = logging.getLogger(__name__)


def is_json_object(data: Any) -> bool:
    return isinstance(data, dict)


def _newest_valid_snapshot(path: Path, valid: Callable[[Any], bool]) -> tuple[Path, Any] | None:
    candidates = []
    for snapshot in path.parent.glob(f"{path.name}.pre-restore-*"):
        try:
            candidates.append((snapshot.stat().st_mtime, snapshot))
        except OSError:
            continue
    for _, snapshot in sorted(candidates, key=lambda item: item[0], reverse=True):
        try:
            data = json.loads(snapshot.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if valid(data):
            return snapshot, data
    return None


def quarantine_corrupt_file(
    path: Path,
    *,
    label: str,
    reason: str,
    valid: Callable[[Any], bool] = is_json_object,
) -> Any | None:
    """Move unusable *path* to ``<name>.corrupt-<ts>`` and recover what can be.

    Returns the newest valid ``<name>.pre-restore-*`` snapshot's data, already
    written back to *path*, or ``None`` when there is none, leaving *path*
    absent so the owner starts from its defaults. An empty file holds nothing
    to preserve and is left where it is (``None``). Never raises for the move
    or the write-back: refusing to start is what this guard exists to stop.
    """
    try:
        empty = not path.read_bytes().strip()
    except OSError:
        empty = False
    if empty:
        # Nothing to preserve: an empty file is treated as absent, as before.
        logger.warning("%s: %s is empty; starting from defaults", label, path)
        return None
    stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S-%f")
    aside = path.with_name(f"{path.name}.corrupt-{stamp}")
    try:
        os.replace(path, aside)
    except OSError as exc:
        logger.critical(
            "%s: %s is corrupt (%s) and could not be moved aside (%s); starting from defaults in memory",
            label,
            path,
            reason,
            exc,
        )
        return None
    logger.critical("%s: %s is corrupt (%s); moved it aside to %s", label, path, reason, aside.name)

    found = _newest_valid_snapshot(path, valid)
    if found is None:
        logger.critical("%s: no valid pre-restore snapshot of %s; starting from defaults", label, path.name)
        return None
    snapshot, data = found
    try:
        write_json_atomic(path, data)
    except OSError as exc:
        logger.critical("%s: could not write back %s (%s); using it in memory only", label, snapshot.name, exc)
    else:
        logger.critical("%s: recovered %s from %s", label, path.name, snapshot.name)
    return data
