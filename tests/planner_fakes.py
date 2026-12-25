"""A scripted stand-in for Claude, so no planner test calls the API.

Each reply is a real ``BetaMessage``, built the way the SDK builds one from a
response, so the loop handles exactly the objects it handles in use.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from anthropic.types.beta import BetaMessage

USAGE = {
    "input_tokens": 1000,
    "output_tokens": 200,
    "cache_creation_input_tokens": 0,
    "cache_read_input_tokens": 0,
}


def reply(
    *blocks: dict[str, Any],
    stop_reason: str | None = None,
    usage: dict[str, Any] | None = None,
) -> BetaMessage:
    """A message holding ``blocks``; its stop reason follows from them unless given."""
    if stop_reason is None:
        stop_reason = "tool_use" if any(b["type"] == "tool_use" for b in blocks) else "end_turn"
    return BetaMessage.model_validate(
        {
            "id": "msg_test",
            "type": "message",
            "role": "assistant",
            "model": "claude-opus-5-5",
            "content": list(blocks),
            "stop_reason": stop_reason,
            "stop_sequence": None,
            "usage": usage or USAGE,
        }
    )


def text(value: str) -> dict[str, Any]:
    return {"type": "text", "text": value}


def call(name: str, tool_input: dict[str, Any] | None = None, call_id: str = "") -> dict[str, Any]:
    return {
        "type": "tool_use",
        "id": call_id or f"toolu_{name}",
        "name": name,
        "input": tool_input or {},
    }


class FakeClient:
    """Answers each request with the next scripted reply, and records every request.

    A reply may be a callable, given the request's parameters, to script an
    answer that depends on what the loop sent.
    """

    def __init__(self, *replies: BetaMessage | Callable[[dict[str, Any]], BetaMessage]) -> None:
        self.replies = list(replies)
        self.requests: list[dict[str, Any]] = []

    def create(self, params: dict[str, Any], on_text: Callable[[str], None]) -> BetaMessage:
        # The loop goes on appending to the list it sent, so keep it as it was sent.
        self.requests.append({**params, "messages": list(params["messages"])})
        if not self.replies:
            raise AssertionError("the loop asked for more replies than the test scripted")
        scripted = self.replies.pop(0)
        message = scripted(params) if callable(scripted) else scripted
        for block in message.content:
            if block.type == "text":
                on_text(block.text)
        return message
