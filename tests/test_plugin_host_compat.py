"""The host modules published external plugins import must keep existing.

These ``src.utils`` modules have no caller left inside this repo, so a
cleanup that greps only this tree would delete them. Each name below is
imported or patched by a published plugin (or its CI, which checks this repo
out unpinned); removing one breaks that plugin on upgrade with no plugin
update that fixes it. Retire a name only after the plugin stops using it and
declares a host version floor.
"""

from __future__ import annotations

import importlib

import pytest

#: module -> names a published plugin imports or patches, and who.
SURFACE = {
    # fiestaboard-plugin--muni __init__.py (runtime) and its tests (patch target)
    "src.utils.transit_cache": ["get_transit_cache", "TransitCache"],
    # fiestaboard-plugin--stocks tests/test_plugin.py (import, and patch src.utils.stocks.yf.Ticker)
    "src.utils.stocks": ["StocksSource", "TIME_WINDOW_MAP", "POPULAR_STOCKS", "yf"],
    # fiestaboard-plugin--lyft-bike-share tests/test_plugin.py
    "src.utils.baywheels": ["BayWheelsSource", "STATION_STATUS_URL"],
}


@pytest.mark.parametrize(
    "module,name",
    [(module, name) for module, names in SURFACE.items() for name in names],
)
def test_a_name_an_external_plugin_imports_still_exists(module, name):
    assert hasattr(importlib.import_module(module), name), f"{module}.{name} is gone; a published plugin uses it"


def test_the_muni_plugins_cache_factory_returns_one_shared_cache():
    """Muni calls ``get_transit_cache()`` on each fetch and relies on one instance."""
    from src.utils.transit_cache import get_transit_cache

    assert get_transit_cache() is get_transit_cache()
