"""JSON file-based storage for collections.

Owns ``data/collections.json``. Includes a schema-versioning system that
mirrors ``src/pages/storage.py`` and a one-shot importer that migrates the
legacy ``data/carousels.json`` file (carousel: prefixed IDs, flat
``interval_seconds``) into the new collection format on first run.
"""

import json
import logging
import threading
import uuid
from collections.abc import Callable
from datetime import datetime
from typing import Any

from src.pages.storage import PageRevisionConflict
from src.storage.json_store import JsonStore

from .models import COLLECTION_ID_PREFIX, Collection

logger = logging.getLogger(__name__)

CURRENT_SCHEMA_VERSION = 1

LEGACY_CAROUSEL_ID_PREFIX = "carousel:"


def _legacy_to_collection_id(ref_id: str) -> str:
    """Rewrite ``carousel:<uuid>`` → ``collection:<uuid>``.

    Returns the input unchanged if it is not a legacy carousel ID.
    """
    if ref_id and ref_id.startswith(LEGACY_CAROUSEL_ID_PREFIX):
        return COLLECTION_ID_PREFIX + ref_id[len(LEGACY_CAROUSEL_ID_PREFIX) :]
    return ref_id


def import_legacy_carousels(raw_carousels: list[dict]) -> list[dict]:
    """Convert legacy carousel records into collection records.

    For each legacy entry:
    - rewrite the ``id`` prefix
    - wrap the flat ``interval_seconds`` into a ``time`` block
    - default ``selection_mode`` to ``"time"``
    """
    collections: list[dict] = []
    for item in raw_carousels:
        new_item = dict(item)
        if "id" in new_item and isinstance(new_item["id"], str):
            new_item["id"] = _legacy_to_collection_id(new_item["id"])
        interval = new_item.pop("interval_seconds", None)
        if interval is None:
            interval = 30
        new_item.setdefault("selection_mode", "time")
        new_item.setdefault("time", {"interval_seconds": int(interval)})
        collections.append(new_item)
    return collections


# Schema migrations operate on the raw ``collections`` list.
# Each function returns the count of records it modified.
MIGRATIONS: list[tuple[int, Callable[[list[dict]], int]]] = []


class CollectionRevisionConflict(PageRevisionConflict):
    def __init__(self):
        ValueError.__init__(
            self, "Collection changed since it was loaded. Reload the collection before saving or deleting."
        )


def _adapt_migration(fn: Callable[[list[dict]], int]) -> Callable[[dict], int]:
    """Adapt a records-list migration to the kernel's whole-document signature."""
    return lambda data: fn(data.get("collections", []))


def _is_collections_document(data: Any) -> bool:
    return isinstance(data, dict) and isinstance(data.get("collections", []), list)


class CollectionStorage:
    """JSON file-based storage for collections."""

    def __init__(self, storage_file: str | None = None):
        self._store = JsonStore(
            "collections.json" if storage_file is None else storage_file,
            current_schema_version=CURRENT_SCHEMA_VERSION,
            migrations=[(version, _adapt_migration(fn)) for version, fn in MIGRATIONS],
            label="Collections",
            # A corrupt file must not crash startup or be overwritten by the next
            # save (see src/storage/corrupt.py).
            recover_corrupt=_is_collections_document,
        )
        self.storage_file = self._store.path

        self._collections: dict[str, Collection] = {}
        # Raw entries (post-migration) that failed Pydantic validation on load.
        # Round-tripped through _save so a transient parsing failure (e.g. a
        # bug in a migration, a renamed enum value) never silently deletes a
        # user's collection from disk. Mirrors src/pages/storage.py (#1305).
        self._failed_entries: list[dict] = []
        #: Bumped on every published change (create/update/delete/reload).
        self.generation = 0
        self._load()

        logger.info(f"CollectionStorage initialized (file: {self.storage_file}, collections: {len(self._collections)})")

    def _import_legacy_carousels_if_needed(self) -> bool:
        """If no collections file exists but a legacy carousels.json does,
        import it.

        Returns True if a legacy import was saved successfully.
        """
        if self.storage_file.exists():
            return False

        legacy_path = self.storage_file.parent / "carousels.json"
        if not legacy_path.exists():
            return False

        try:
            with open(legacy_path) as f:  # noqa: PTH123
                legacy_data = json.load(f)
        except (OSError, json.JSONDecodeError) as e:
            logger.warning(f"Could not read legacy carousels file: {e}")
            return False

        raw_carousels = legacy_data.get("carousels", []) or []
        if not raw_carousels:
            logger.info("Legacy carousels file present but empty; nothing to import")
            return False

        converted = import_legacy_carousels(raw_carousels)
        logger.info(f"Imported {len(converted)} legacy carousel(s) into collections")

        # Hydrate in-memory cache directly from the converted records so the
        # caller does not have to re-read the file we are about to write.
        self._collections = {}
        self._failed_entries = []
        for record in converted:
            # Snapshot before datetime coercion so a record that fails Pydantic
            # validation is round-tripped untouched rather than silently dropped.
            raw_snapshot = dict(record) if isinstance(record, dict) else record
            try:
                self._hydrate_record(record)
            except Exception as e:
                record_id = raw_snapshot.get("id", "<unknown>") if isinstance(raw_snapshot, dict) else "<unknown>"
                logger.warning(
                    "Failed to load imported collection %s; preserving raw entry to avoid data loss: %s",
                    record_id,
                    e,
                )
                self._failed_entries.append(raw_snapshot)

        # Commit the converted store before retiring its source. If this fails,
        # the next start must still find carousels.json and retry the import.
        self._save()

        # Move the legacy file aside so the import is a one-shot operation.
        try:
            backup = legacy_path.with_suffix(".json.pre-collections-backup")
            legacy_path.rename(backup)
            logger.info(f"Renamed legacy carousels file to {backup} (one-shot import complete)")
        except OSError as e:
            logger.warning(f"Could not rename legacy carousels file: {e}")

        return True

    def _hydrate_record(self, record: dict) -> None:
        """Parse a raw dict into a Collection and add it to the cache."""
        # A backup or older API export may contain runtime metadata. Never
        # validate/trust it as document data or let malformed tokens hide content.
        record = {key: value for key, value in record.items() if key not in {"revision", "edit_protocol"}}
        if "created_at" in record and isinstance(record["created_at"], str):
            record["created_at"] = datetime.fromisoformat(record["created_at"])
        if "updated_at" in record and isinstance(record["updated_at"], str):
            record["updated_at"] = datetime.fromisoformat(record["updated_at"])
        collection = Collection(**record)
        collection.revision = str(uuid.uuid4())
        self._collections[collection.id] = collection

    # --- load / save -----------------------------------------------------

    @property
    def lock(self) -> threading.RLock:
        """The kernel store's lock, for out-of-band writers of this file
        (the backup restore, #1860) to serialise against normal saves."""
        return self._store.lock

    def _load(self) -> None:
        with self.lock:
            self._load_locked()
            self.generation += 1

    def _load_locked(self) -> None:
        # First-run path: import legacy carousels.json if present.
        if self._import_legacy_carousels_if_needed():
            return

        try:
            data = self._store.load()
        except (OSError, json.JSONDecodeError) as e:
            logger.warning(f"Failed to load collections file: {e}")
            self._collections = {}
            self._failed_entries = []
            return

        if data is None:
            self._collections = {}
            self._failed_entries = []
            return

        needs_save = self._store.migrated

        self._collections = {}
        self._failed_entries = []
        for record in data.get("collections", []):
            # Snapshot before datetime coercion so we can round-trip the entry
            # untouched if Pydantic validation fails below.
            raw_snapshot = dict(record) if isinstance(record, dict) else record
            try:
                self._hydrate_record(record)
            except Exception as e:
                record_id = raw_snapshot.get("id", "<unknown>") if isinstance(raw_snapshot, dict) else "<unknown>"
                logger.error(
                    "Failed to parse collection %s; preserving raw entry to avoid data loss: %s",
                    record_id,
                    e,
                )
                self._failed_entries.append(raw_snapshot)

        if self._failed_entries:
            logger.error(
                "Collections load preserved %d unparseable entr%s as-is in storage",
                len(self._failed_entries),
                "y" if len(self._failed_entries) == 1 else "ies",
            )

        logger.info(f"Loaded {len(self._collections)} collections from storage")

        if needs_save:
            self._save()
            logger.info("Saved migrated collections to storage")

    def _save(self, collections: dict[str, Collection] | None = None) -> None:
        """Persist current collections or a candidate without publishing it to readers."""
        collections = self._collections if collections is None else collections
        try:
            records = []
            for c in collections.values():
                record = c.model_dump(exclude={"revision", "edit_protocol"})
                if record.get("created_at"):
                    record["created_at"] = record["created_at"].isoformat()
                if record.get("updated_at"):
                    record["updated_at"] = record["updated_at"].isoformat()
                records.append(record)

            # Round-trip any entries that failed to parse on load so a follow-up
            # save doesn't quietly delete them from disk (see #1305).
            records.extend(self._failed_entries)

            data = {
                "schema_version": CURRENT_SCHEMA_VERSION,
                "collections": records,
            }

            self._store.save(data)

            logger.debug(f"Saved {len(collections)} collections to storage")
        except OSError as e:
            logger.error(f"Failed to save collections file: {e}")
            raise

    # --- CRUD ------------------------------------------------------------

    def list_all(self) -> list[Collection]:
        items = list(self._collections.values())
        items.sort(key=lambda c: c.name.lower())
        return items

    def get(self, collection_id: str) -> Collection | None:
        return self._collections.get(collection_id)

    def create(self, collection: Collection) -> Collection:
        with self._store.lock:
            if collection.id in self._collections:
                raise ValueError(f"Collection with ID {collection.id} already exists")
            errors = collection.validate_config()
            if errors:
                raise ValueError(f"Invalid collection configuration: {errors}")
            collection = collection.model_copy(update={"revision": str(uuid.uuid4())}, deep=True)
            collections = self._collections | {collection.id: collection}
            self._save(collections)
            self._collections = collections
            self.generation += 1
        logger.info(f"Created collection: {collection.id} ({collection.name})")
        return collection

    def update(self, collection_id: str, updates: dict, *, expected_revision: str | None = None) -> Collection | None:
        with self._store.lock:
            self.check_revision(collection_id, expected_revision)
            return self._update_locked(collection_id, updates)

    def _update_locked(self, collection_id: str, updates: dict) -> Collection | None:
        if collection_id not in self._collections:
            return None

        current = self._collections[collection_id]
        current_dict = current.model_dump()
        for key, value in updates.items():
            if (
                key not in {"revision", "edit_protocol", "id", "created_at", "updated_at"}
                and key in current_dict
                and (value is not None or key in {"variable", "random"})
            ):
                current_dict[key] = value

        current_dict["revision"] = str(uuid.uuid4())
        current_dict["updated_at"] = datetime.utcnow()
        updated = Collection(**current_dict)

        errors = updated.validate_config()
        if errors:
            raise ValueError(f"Invalid collection configuration: {errors}")

        collections = self._collections | {collection_id: updated}
        self._save(collections)
        self._collections = collections
        self.generation += 1
        logger.info(f"Updated collection: {collection_id}")
        return updated

    def check_revision(self, collection_id: str, expected_revision: str | None) -> None:
        with self.lock:
            current = self._collections.get(collection_id)
            if current is not None and expected_revision is not None and current.revision != expected_revision:
                raise CollectionRevisionConflict()

    def delete(self, collection_id: str, *, expected_revision: str | None = None) -> bool:
        with self._store.lock:
            self.check_revision(collection_id, expected_revision)
            if collection_id not in self._collections:
                return False
            collections = self._collections.copy()
            del collections[collection_id]
            self._save(collections)
            self._collections = collections
            self.generation += 1
        logger.info(f"Deleted collection: {collection_id}")
        return True

    def exists(self, collection_id: str) -> bool:
        return collection_id in self._collections

    def count(self) -> int:
        return len(self._collections)
