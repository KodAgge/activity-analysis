"""JSON Patch over the server-held draft, against RFC 6902's own semantics."""

from __future__ import annotations

from typing import Any

import pytest

from activity_analysis.planner.jsonpatch import PatchError, apply, resolve

DOC: dict[str, Any] = {"weeks": [{"focus": "base", "sessions": [1, 2]}], "a/b": {"m~n": 5}}


def test_replace_changes_one_value_and_leaves_the_original_alone() -> None:
    patched = apply(DOC, [{"op": "replace", "path": "/weeks/0/focus", "value": "build"}])
    assert patched["weeks"][0]["focus"] == "build"
    assert DOC["weeks"][0]["focus"] == "base"


def test_add_inserts_into_an_array_and_dash_appends() -> None:
    patched = apply(
        DOC,
        [
            {"op": "add", "path": "/weeks/0/sessions/0", "value": 0},
            {"op": "add", "path": "/weeks/0/sessions/-", "value": 3},
            {"op": "add", "path": "/weeks/0/note", "value": "new member"},
        ],
    )
    assert patched["weeks"][0]["sessions"] == [0, 1, 2, 3]
    assert patched["weeks"][0]["note"] == "new member"


def test_remove_move_copy_and_test() -> None:
    patched = apply(
        DOC,
        [
            {"op": "test", "path": "/weeks/0/focus", "value": "base"},
            {"op": "copy", "from": "/weeks/0", "path": "/weeks/-"},
            {"op": "move", "from": "/weeks/1/focus", "path": "/weeks/1/phase"},
            {"op": "remove", "path": "/weeks/0/sessions/1"},
        ],
    )
    assert patched["weeks"][0] == {"focus": "base", "sessions": [1]}
    assert patched["weeks"][1] == {"phase": "base", "sessions": [1, 2]}


def test_pointer_escapes_name_slash_and_tilde() -> None:
    assert resolve(DOC, "/a~1b/m~0n") == 5


def test_a_failing_operation_applies_none_of_the_patch() -> None:
    with pytest.raises(PatchError, match="operation 2"):
        apply(
            DOC,
            [
                {"op": "replace", "path": "/weeks/0/focus", "value": "build"},
                {"op": "replace", "path": "/weeks/3/focus", "value": "taper"},
            ],
        )
    assert DOC["weeks"][0]["focus"] == "base"


@pytest.mark.parametrize(
    ("operation", "message"),
    [
        ({"op": "replace", "path": "/nope", "value": 1}, "does not exist"),
        ({"op": "remove", "path": "/weeks/0/sessions/9"}, "past the end"),
        ({"op": "test", "path": "/weeks/0/focus", "value": "taper"}, "test failed"),
        ({"op": "add", "path": "/weeks/0/sessions/01", "value": 1}, "not an array index"),
        ({"op": "move", "from": "/weeks", "path": "/weeks/0/x"}, "its own child"),
        ({"op": "frobnicate", "path": "/weeks"}, "unknown operation"),
        ({"op": "add", "path": "weeks"}, "needs a 'value'"),
        ({"op": "add", "path": "weeks", "value": 1}, "must be empty or start with '/'"),
    ],
)
def test_refusals_name_the_problem(operation: dict[str, Any], message: str) -> None:
    with pytest.raises(PatchError, match=message):
        apply(DOC, [operation])
