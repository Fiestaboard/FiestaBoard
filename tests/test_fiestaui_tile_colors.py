"""A device model's tile colours (FiestaUI ``appearance.tileColors``).

A model says how its colour codes look under a board setting it offers:
option -> value -> colour code (63-71) -> ``#rrggbb``. A white Vestaboard
draws white (69) as black and black (70) as white, and its model now says
so; core never interprets ``board_color`` itself. Core validates a plugin's
declaration with the vendored schema (structure) plus the two membership
rules the schema cannot state, mirroring FiestaUI's ``validateDeviceModel``.
"""

from __future__ import annotations

import copy

import pytest

from src.fiestaui import builtin_device_models, fiestapanel_device_models
from src.outputs.fiestaui import validate_device_model

WHITE_BOARD = {"69": "#1a1a1a", "70": "#ffffff"}
OPTIONS = {"board_color": ["black", "white"]}


def _flap(tile_colors, options=OPTIONS):
    model = copy.deepcopy(builtin_device_models()["vestaboard_flagship"])
    model["appearance"] = {"boardColors": ["black", "white"], "options": options, "tileColors": tile_colors}
    return model


@pytest.mark.parametrize("model_id", ["vestaboard_flagship", "vestaboard_note", "vestaboard_note_array"])
def test_the_built_in_vestaboard_models_declare_the_white_board_swap(model_id):
    appearance = builtin_device_models()[model_id]["appearance"]
    assert appearance["tileColors"] == {"board_color": {"white": WHITE_BOARD}}


def test_fiestapanels_split_flap_style_declares_the_same_swap():
    appearance = fiestapanel_device_models()["split_flap"]["appearance"]
    assert appearance["tileColors"] == {"board_color": {"white": WHITE_BOARD}}


def test_every_vendored_model_validates_with_its_tile_colours():
    for model_id, model in builtin_device_models().items():
        assert validate_device_model(model, model_id) == [], model_id
    for style, model in fiestapanel_device_models().items():
        assert validate_device_model(model, style) == [], style


def test_a_declaration_for_an_offered_option_and_value_is_valid():
    assert validate_device_model(_flap({"board_color": {"white": WHITE_BOARD}})) == []
    assert validate_device_model(_flap({})) == []


def test_an_option_the_model_does_not_offer_is_refused():
    errors = validate_device_model(_flap({"finish": {"matte": {"69": "#000000"}}}))
    assert errors == ["device_model.appearance.tileColors.finish: not an option in appearance.options"]


def test_a_value_the_option_does_not_allow_is_refused():
    errors = validate_device_model(_flap({"board_color": {"red": {"69": "#000000"}}}))
    assert errors == [
        "device_model.appearance.tileColors.board_color.red: not a value appearance.options.board_color allows"
    ]


def test_tile_colours_with_no_options_at_all_are_refused():
    model = _flap({"board_color": {"white": {}}})
    del model["appearance"]["options"]
    assert validate_device_model(model) == [
        "device_model.appearance.tileColors.board_color: not an option in appearance.options"
    ]


@pytest.mark.parametrize(
    "tile_colors",
    [
        "swap",
        {"board_color": "swap"},
        {"board_color": {"white": "swap"}},
        {"board_color": {"white": {"62": "#000000"}}},
        {"board_color": {"white": {"72": "#000000"}}},
        {"board_color": {"white": {"69": "black"}}},
        {"board_color": {"white": {"69": "#123"}}},
    ],
)
def test_the_vendored_schema_refuses_a_malformed_declaration(tile_colors):
    assert validate_device_model(_flap(tile_colors)), tile_colors
