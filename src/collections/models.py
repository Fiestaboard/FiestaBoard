"""Data models for collections.

A Collection groups an ordered set of pages and exposes a *selection mode*
that determines which page should be displayed at any given moment.
Collections can be referenced anywhere a page_id is accepted using the
prefixed ID format: ``collection:{uuid}``.

Selection modes:

- ``time``: classic carousel behavior. ``time.interval_seconds`` controls how
  long each page is shown; pages cycle deterministically based on Unix time.
- ``variable``: ordered list of (expression, page_id) rules; the first rule
  whose expression evaluates truthy against the current template context wins.
  Falls back to ``variable.default_page_id`` when no rule matches.
- ``random``: pick a page at random each ``random.interval_seconds`` window.
  Uses a stateless, deterministic shuffle-bag so a page is never shown twice
  in a row and the choice survives restarts without stored state.
"""

import random as _random
import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, StringConstraints, computed_field, model_validator

from src.templates.models import RenderPreview

COLLECTION_ID_PREFIX = "collection:"

SelectionMode = Literal["time", "variable", "random"]

#: Page-duration bounds shared by time mode and random mode. The ceiling is
#: 24 hours so a collection can hold a single page for a whole day (#1652).
MIN_INTERVAL_SECONDS = 5
MAX_INTERVAL_SECONDS = 86400


def _shuffle_bag_permutation(round_index: int, n: int) -> list[int]:
    """Return a deterministic random permutation of ``range(n)`` for a round.

    Seeded purely by ``round_index`` so the same round always yields the same
    permutation — this is what makes random mode stateless and restart-safe.
    """
    rng = _random.Random(round_index)
    return rng.sample(range(n), n)


def make_collection_id() -> str:
    """Generate a new collection ID with the standard prefix."""
    return f"{COLLECTION_ID_PREFIX}{uuid.uuid4()}"


def is_collection_id(ref_id: str | None) -> bool:
    """Check whether an ID string refers to a collection."""
    return bool(ref_id) and ref_id.startswith(COLLECTION_ID_PREFIX)


def extract_collection_uuid(collection_id: str) -> str:
    """Strip the prefix and return the bare UUID portion."""
    return collection_id[len(COLLECTION_ID_PREFIX) :]


class TimeModeConfig(BaseModel):
    """Settings for time-based rotation (classic carousel)."""

    interval_seconds: int = Field(default=30, ge=MIN_INTERVAL_SECONDS, le=MAX_INTERVAL_SECONDS)


class VariableRule(BaseModel):
    """A single (expression, page_id) selection rule.

    The ``expression`` is evaluated by the template expression engine. A
    truthy non-error result selects ``page_id`` as the active page.
    """

    expression: str = Field(min_length=1)
    page_id: str = Field(min_length=1)


class VariableModeConfig(BaseModel):
    """Settings for variable-driven page selection.

    ``rules`` are evaluated in order; the first one whose expression returns
    a truthy non-error value wins. If no rule matches (or all error), the
    collection falls back to ``default_page_id``.

    ``poll_seconds`` controls how often the active-page loop re-evaluates
    the rules.
    """

    rules: list[VariableRule] = Field(default_factory=list)
    default_page_id: str = Field(min_length=1)
    poll_seconds: int = Field(default=10, ge=2, le=600)


class RandomModeConfig(BaseModel):
    """Settings for random page selection.

    ``interval_seconds`` is the page duration — how long each randomly chosen
    page is shown before a new one is selected.
    """

    interval_seconds: int = Field(default=30, ge=MIN_INTERVAL_SECONDS, le=MAX_INTERVAL_SECONDS)


class Collection(BaseModel):
    """A collection – an ordered set of pages plus a selection mode."""

    id: str = Field(default_factory=make_collection_id)
    # Runtime only: storage assigns a fresh generation on create/load/write.
    revision: str | None = Field(default=None, json_schema_extra={"readOnly": True})

    @computed_field
    @property
    def edit_protocol(self) -> Literal["collection-revision-v1"]:
        return "collection-revision-v1"

    name: str = Field(min_length=1, max_length=100)
    page_ids: list[str] = Field(min_length=1)

    selection_mode: SelectionMode = "time"
    time: TimeModeConfig = Field(default_factory=TimeModeConfig)
    variable: VariableModeConfig | None = None
    random: RandomModeConfig | None = None

    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime | None = None

    @model_validator(mode="after")
    def _require_variable_config_when_mode_variable(self) -> "Collection":
        if self.selection_mode == "variable" and self.variable is None:
            raise ValueError("selection_mode 'variable' requires a 'variable' config block")
        return self

    @model_validator(mode="after")
    def _require_random_config_when_mode_random(self) -> "Collection":
        if self.selection_mode == "random" and self.random is None:
            raise ValueError("selection_mode 'random' requires a 'random' config block")
        return self

    def validate_config(self) -> list[str]:
        errors: list[str] = []
        if not self.page_ids:
            errors.append("Collection requires at least one page")
        if len(self.page_ids) != len(set(self.page_ids)):
            errors.append("Collection contains duplicate pages")
        for pid in self.page_ids:
            if is_collection_id(pid):
                errors.append("Collections cannot contain other collections")
        if self.selection_mode == "variable":
            if self.variable is None:
                errors.append("Variable mode requires a 'variable' config")
            else:
                if self.variable.default_page_id not in self.page_ids:
                    errors.append("Variable mode default_page_id must be in page_ids")
                for idx, rule in enumerate(self.variable.rules):
                    if rule.page_id not in self.page_ids:
                        errors.append(f"Variable rule {idx} page_id not in page_ids: {rule.page_id}")
        return errors

    def is_valid(self) -> bool:
        return len(self.validate_config()) == 0

    # --- Time-mode helpers (preserved from legacy Carousel) ---------------

    def current_page_index_time(self, now_unix: float) -> int:
        """Deterministic cycling so position survives restarts without state."""
        if not self.page_ids:
            return 0
        return int(now_unix / self.time.interval_seconds) % len(self.page_ids)

    def current_page_id_time(self, now_unix: float) -> str:
        return self.page_ids[self.current_page_index_time(now_unix)]

    def total_cycle_seconds_time(self) -> int:
        return len(self.page_ids) * self.time.interval_seconds

    # --- Random-mode helpers ---------------------------------------------

    def current_page_index_random(self, now_unix: float) -> int:
        """Pick a page index pseudo-randomly for the current duration window.

        Implements a stateless shuffle-bag: each *round* (a full pass over all
        pages) is a permutation seeded by the round number, so every page is
        shown exactly once before any repeats. The round boundary is patched so
        the first page of a round never equals the last page of the previous
        round, guaranteeing a page is never shown twice in a row. Because the
        permutation is derived solely from the time-based round number, the
        sequence is deterministic and survives restarts with no stored state.

        With exactly two pages, "no repeats" forces strict alternation (only the
        starting page is free), so that case is handled directly.
        """
        n = len(self.page_ids)
        if n <= 1:
            return 0
        interval = self.random.interval_seconds if self.random else 30
        bucket = int(now_unix / interval)
        if n == 2:
            phase = _shuffle_bag_permutation(0, 2)[0]
            return (bucket + phase) % 2

        round_index, pos = divmod(bucket, n)
        perm = _shuffle_bag_permutation(round_index, n)
        # Patch the whole round (not just pos 0) so every position reflects the
        # swap. For n >= 3 the swap never touches the last element, so the
        # previous round's last page is its unpatched perm[-1] — no recursion.
        if round_index > 0:
            prev_last = _shuffle_bag_permutation(round_index - 1, n)[-1]
            if perm[0] == prev_last:
                perm[0], perm[1] = perm[1], perm[0]
        return perm[pos]

    def current_page_id_random(self, now_unix: float) -> str:
        return self.page_ids[self.current_page_index_random(now_unix)]


#: A collection name on write: trimmed, then 1-100 characters. ``min_length``
#: alone counted spaces, so "  " made a nameless collection (QA B6).
#: Collection, the stored model, keeps the plain constraint.
CollectionName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class CollectionCreate(BaseModel):
    """Request model for creating a new collection."""

    name: CollectionName
    page_ids: list[str] = Field(min_length=1)
    selection_mode: SelectionMode = "time"
    time: TimeModeConfig = Field(default_factory=TimeModeConfig)
    variable: VariableModeConfig | None = None
    random: RandomModeConfig | None = None


class CollectionUpdate(BaseModel):
    """Request model for updating an existing collection."""

    expected_revision: str | None = Field(default=None, min_length=1, max_length=128)

    name: CollectionName | None = None
    page_ids: list[str] | None = Field(default=None, min_length=1)
    selection_mode: SelectionMode | None = None
    time: TimeModeConfig | None = None
    variable: VariableModeConfig | None = None
    random: RandomModeConfig | None = None


# --- Response models -----------------------------------------------------
#
# Phase 2 conventions (spec §2): every route declares a ``response_model``.
# The runtime revision and computed protocol travel with the domain model,
# while storage excludes them from the document. ``CollectionResponse`` is an
# alias so each content read and write advertises the same editing contract.

#: The wire shape of a single collection.
CollectionResponse = Collection


class CollectionListResponse(BaseModel):
    """Body of ``GET /v1/collections``."""

    collections: list[Collection]
    total: int


class CollectionDeleteResponse(BaseModel):
    """Body of ``DELETE /v1/collections/{collection_id}``.

    Per ``docs/internal/reference/API_CONVENTIONS.md`` a delete answers 200
    with the deleted resource id (this domain's choice) — not a
    ``{"status": "success"}`` envelope.
    """

    id: str


class CollectionDryRunRequest(RenderPreview):
    """``POST /collections/{id}/dry-run`` (H8): H6's preview (sample and
    missing data, the instant, the data mode) plus a window to look across.

    ``data`` defaults to ``cached`` here: a rule tester never waits on a
    refetch. ``step_seconds`` spaces a formula collection's timeline (its rules
    can read ``NOW()``); a time or random collection's boundaries are exact.
    """

    data: Literal["live", "cached"] = "cached"
    window_seconds: int = Field(default=0, ge=0, le=7 * 86400, description="How far after `at` to look (0 to 7 days).")
    step_seconds: int = Field(
        default=900, ge=60, le=86400, description="Formula collections: how often across the window to evaluate."
    )


class DryRunRule(BaseModel):
    """One rule of a formula collection, evaluated."""

    index: int
    expression: str
    page_id: str
    value: str = Field(description="What the rule evaluated to; an error as its tag.")
    error: str | None = None
    message: str | None = None
    matched: bool = Field(description="Whether the rule counts as true (an error never does).")


class DryRunSegment(BaseModel):
    """A stretch of the window during which the collection picks one page."""

    model_config = {"populate_by_name": True}

    from_: str = Field(alias="from", description="UTC, whole seconds.")
    until: str
    page_id: str | None


class CollectionDryRunResponse(BaseModel):
    """What the collection would pick: at ``at``, and across the window."""

    collection_id: str
    selection_mode: str
    at: str = Field(description="The instant evaluated (UTC, whole seconds).")
    page_id: str | None = Field(description="The page picked at `at`.")
    rules: list[DryRunRule] | None = Field(description="Formula collections: every rule, all evaluated; else null.")
    matched_rule: int | None = Field(description="The first true rule's index; null when the default (or no rule) won.")
    timeline: list[DryRunSegment]
    truncated: bool = Field(description="True when the timeline stops before the window's end: see `truncated_reason`.")
    truncated_reason: Literal["segments", "budget"] | None = Field(
        default=None,
        description=(
            "`segments`: a fast rotation's timeline was cut at 96 segments. `budget`: evaluating a formula"
            " collection's rules used up the render budget, so the timeline stops where it ran out."
        ),
    )
    shown_on: list[str] = Field(description="Boards whose schedule (or pin) names this collection at `at`.")
    sources: dict[str, Any] = Field(default_factory=dict, description="H6: the hub's own data per plugin used.")
