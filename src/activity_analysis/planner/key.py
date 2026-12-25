"""The Claude API key the planner calls the Messages API with.

Read from :data:`KEY_ENV`, else from a file outside the store, the way
``pull`` reads the Garmin key. The key is held in memory by the client only:
it is never written to the store, logged, or put in a response, and every
error here names where the key is looked for, never the key itself.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from pathlib import Path

KEY_ENV = "ANTHROPIC_API_KEY"


class KeyUnavailable(ValueError):
    """No usable key; the message says where one goes, without quoting any key."""


def key_file() -> Path:
    """Where the key is read from when :data:`KEY_ENV` is unset."""
    return Path.home() / "anthropic" / "key.txt"


def read_key(env: Mapping[str, str] = os.environ, path: Path | None = None) -> str:
    """The API key: :data:`KEY_ENV` when set, else the key file.

    A key holding whitespace or a control character inside it is refused,
    without quoting it, since it cannot be sent as a header.
    """
    key = env.get(KEY_ENV, "").strip()
    where = KEY_ENV
    path = path if path is not None else key_file()
    if not key and path.is_file():
        key = path.read_text(encoding="utf-8").strip()
        where = str(path)
    if not key:
        raise KeyUnavailable(f"no Claude API key: set {KEY_ENV} or put the key in {path}")
    if any(char.isspace() or not char.isprintable() for char in key):
        raise KeyUnavailable(
            f"the Claude API key in {where} holds whitespace or a control character: "
            "it must be the key alone, on one line"
        )
    return key
