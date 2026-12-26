"""Page and collection names are stripped, then must be non-empty (QA B6).

``POST /pages {"name": "   "}`` and ``POST /collections {"name": "  "}``
answered 201: ``min_length=1`` counted the spaces, leaving nameless cards and
broken copy. Write models only; a blank name already stored still loads.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(_isolated_data_dir):
    from src.api_server import app

    return TestClient(app)


def _page(name):
    return {"name": name, "type": "template", "template": ["HELLO"]}


@pytest.mark.parametrize("name", ["   ", "\t", " \n "])
def test_blank_page_name_is_rejected_on_create(client, name):
    assert client.post("/v1/pages", json=_page(name)).status_code == 422


def test_blank_page_name_is_rejected_on_update(client):
    page_id = client.post("/v1/pages", json=_page("Kitchen")).json()["id"]
    assert client.put(f"/v1/pages/{page_id}", json={"name": "   "}).status_code == 422
    assert client.get(f"/v1/pages/{page_id}").json()["name"] == "Kitchen"


def test_page_name_is_stored_trimmed(client):
    created = client.post("/v1/pages", json=_page("  Kitchen  "))
    assert created.status_code == 201
    assert created.json()["name"] == "Kitchen"


def _collection(client, name):
    page_id = client.post("/v1/pages", json=_page("Member")).json()["id"]
    return {"name": name, "page_ids": [page_id]}


def test_a_named_collection_is_created(client):
    # Control for the blank-name test: the same body with a real name is a 201.
    assert client.post("/v1/collections", json=_collection(client, "Morning")).status_code == 201


@pytest.mark.parametrize("name", ["  ", "\t"])
def test_blank_collection_name_is_rejected_on_create(client, name):
    assert client.post("/v1/collections", json=_collection(client, name)).status_code == 422


def test_blank_collection_name_is_rejected_on_update(client):
    created = client.post("/v1/collections", json=_collection(client, "Morning"))
    assert created.status_code == 201, created.text
    collection_id = created.json()["id"]
    assert client.put(f"/v1/collections/{collection_id}", json={"name": "  "}).status_code == 422


def test_collection_name_is_stored_trimmed(client):
    created = client.post("/v1/collections", json=_collection(client, " Morning "))
    assert created.status_code == 201, created.text
    assert created.json()["name"] == "Morning"
