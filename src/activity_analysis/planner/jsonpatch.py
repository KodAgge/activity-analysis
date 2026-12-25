"""JSON Patch (RFC 6902) over JSON Pointers (RFC 6901), for the server-held draft.

A plan draft is tens of kilobytes of JSON, and a fix after ``check_draft``
usually touches a few fields of it. Patching lets the model send those few
fields rather than the whole draft again, which is most of the output tokens
a revision costs. Small enough to own rather than add a dependency for.

Every operation applies to a copy: a patch that fails part way leaves the
draft as it was, as RFC 6902 requires of a patch document.
"""

from __future__ import annotations

import copy
from typing import Any


class PatchError(ValueError):
    """An operation that cannot apply; the message names it and why."""


def _tokens(pointer: str) -> list[str]:
    if pointer == "":
        return []
    if not pointer.startswith("/"):
        raise PatchError(f"pointer {pointer!r} must be empty or start with '/'")
    return [t.replace("~1", "/").replace("~0", "~") for t in pointer[1:].split("/")]


def _index(container: list[Any], token: str, *, for_add: bool) -> int:
    if for_add and token == "-":
        return len(container)
    if not token.isdigit() or (token != "0" and token.startswith("0")):
        raise PatchError(f"{token!r} is not an array index")
    index = int(token)
    limit = len(container) if for_add else len(container) - 1
    if index > limit:
        raise PatchError(f"index {index} is past the end of an array of {len(container)}")
    return index


def _parent(document: Any, pointer: str) -> tuple[Any, str]:
    tokens = _tokens(pointer)
    if not tokens:
        raise PatchError("the operation needs a path below the root")
    node = document
    for token in tokens[:-1]:
        node = _child(node, token, pointer)
    return node, tokens[-1]


def _child(node: Any, token: str, pointer: str) -> Any:
    if isinstance(node, dict):
        if token not in node:
            raise PatchError(f"{pointer} does not exist: no member {token!r}")
        return node[token]
    if isinstance(node, list):
        return node[_index(node, token, for_add=False)]
    raise PatchError(
        f"{pointer} does not exist: {token!r} is below a value that is not a container"
    )


def resolve(document: Any, pointer: str) -> Any:
    """The value ``pointer`` names in ``document``."""
    node = document
    for token in _tokens(pointer):
        node = _child(node, token, pointer)
    return node


def _add(document: Any, pointer: str, value: Any) -> Any:
    if pointer == "":
        return value
    parent, token = _parent(document, pointer)
    if isinstance(parent, dict):
        parent[token] = value
    elif isinstance(parent, list):
        parent.insert(_index(parent, token, for_add=True), value)
    else:
        raise PatchError(f"cannot add at {pointer}: its parent is not a container")
    return document


def _remove(document: Any, pointer: str) -> tuple[Any, Any]:
    parent, token = _parent(document, pointer)
    if isinstance(parent, dict):
        if token not in parent:
            raise PatchError(f"cannot remove {pointer}: it does not exist")
        return document, parent.pop(token)
    if isinstance(parent, list):
        return document, parent.pop(_index(parent, token, for_add=False))
    raise PatchError(f"cannot remove {pointer}: its parent is not a container")


def _operation(document: Any, op: dict[str, Any]) -> Any:
    kind = op.get("op")
    path = op.get("path")
    if not isinstance(path, str):
        raise PatchError(f"operation {op!r} has no string 'path'")
    if kind in ("add", "replace", "test") and "value" not in op:
        raise PatchError(f"{kind} at {path} needs a 'value'")
    if kind == "add":
        return _add(document, path, copy.deepcopy(op["value"]))
    if kind == "remove":
        return _remove(document, path)[0]
    if kind == "replace":
        resolve(document, path)
        if path == "":
            return copy.deepcopy(op["value"])
        document, _ = _remove(document, path)
        return _add(document, path, copy.deepcopy(op["value"]))
    if kind in ("move", "copy"):
        source = op.get("from")
        if not isinstance(source, str):
            raise PatchError(f"{kind} to {path} needs a string 'from'")
        if kind == "move":
            if path.startswith(source + "/"):
                raise PatchError(f"cannot move {source} into its own child {path}")
            document, value = _remove(document, source)
        else:
            value = copy.deepcopy(resolve(document, source))
        return _add(document, path, value)
    if kind == "test":
        if resolve(document, path) != op["value"]:
            raise PatchError(f"test failed: {path} is not {op['value']!r}")
        return document
    raise PatchError(f"unknown operation {kind!r}; use add, remove, replace, move, copy or test")


def apply(document: Any, operations: list[dict[str, Any]]) -> Any:
    """``document`` with every operation applied in order; ``document`` itself is untouched."""
    result = copy.deepcopy(document)
    for number, op in enumerate(operations, start=1):
        if not isinstance(op, dict):
            raise PatchError(f"operation {number} is not an object")
        try:
            result = _operation(result, op)
        except PatchError as error:
            raise PatchError(f"operation {number}: {error}") from None
    return result
