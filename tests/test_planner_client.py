"""The real client, through the SDK against a mock transport: no request leaves the machine.

It proves what the fakes elsewhere cannot: that the SDK takes the request the
planner builds, sends the model, thinking, caching and tools it should, and
that the streamed reply comes back as the message the loop reads.
"""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from typing import Any

import httpx2
import pytest

from activity_analysis.config import Paths
from activity_analysis.planner.client import AnthropicClient, ModelError, request_params
from activity_analysis.planner.prompt import system_prompt
from activity_analysis.planner.session import Session
from activity_analysis.planner.tools import PlannerTools, tool_definitions


def _sse(events: list[dict[str, Any]]) -> bytes:
    return "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events).encode()


STREAM = [
    {
        "type": "message_start",
        "message": {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "model": "claude-opus-5-5",
            "content": [],
            "stop_reason": None,
            "stop_sequence": None,
            "usage": {"input_tokens": 10, "output_tokens": 1},
        },
    },
    {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
    {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Any "}},
    {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "niggle?"}},
    {"type": "content_block_stop", "index": 0},
    {
        "type": "content_block_start",
        "index": 1,
        "content_block": {"type": "tool_use", "id": "toolu_1", "name": "get_context", "input": {}},
    },
    {
        "type": "content_block_delta",
        "index": 1,
        "delta": {"type": "input_json_delta", "partial_json": '{"pointer": "/athlete_log"}'},
    },
    {"type": "content_block_stop", "index": 1},
    {
        "type": "message_delta",
        "delta": {"stop_reason": "tool_use", "stop_sequence": None},
        "usage": {"output_tokens": 20},
    },
    {"type": "message_stop"},
]


def _client(handler: Any) -> AnthropicClient:
    return AnthropicClient(
        "sk-test", http_client=httpx2.Client(transport=httpx2.MockTransport(handler))
    )


def test_the_request_and_the_streamed_reply_go_through_the_sdk() -> None:
    sent: list[httpx2.Request] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        sent.append(request)
        return httpx2.Response(
            200, headers={"content-type": "text/event-stream"}, content=_sse(STREAM)
        )

    pieces: list[str] = []
    params = request_params(
        system=system_prompt(),
        tools=tool_definitions(),
        messages=[{"role": "user", "content": [{"type": "text", "text": "Revise my plan"}]}],
    )
    message = _client(handler).create(params, pieces.append)

    assert pieces == ["Any ", "niggle?"]
    assert message.stop_reason == "tool_use"
    tool_use = message.content[1]
    assert tool_use.type == "tool_use" and tool_use.input == {"pointer": "/athlete_log"}

    (request,) = sent
    assert request.url.path == "/v1/messages"
    # The SDK sends the key it was given, and no credential of its own finding.
    assert request.headers["authorization"] == "Bearer sk-test"
    body = json.loads(request.content)
    assert body["model"] == "claude-opus-5-5"
    assert body["stream"] is True
    assert body["thinking"] == {"type": "adaptive"}
    assert body["output_config"] == {"effort": "high"}
    assert body["system"][0]["cache_control"] == {"type": "ephemeral", "ttl": "1h"}
    assert {t["name"] for t in body["tools"]} >= {"get_context", "propose_draft"}


def test_the_reply_goes_back_into_the_next_request_unchanged() -> None:
    bodies: list[dict[str, Any]] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        bodies.append(json.loads(request.content))
        return httpx2.Response(
            200, headers={"content-type": "text/event-stream"}, content=_sse(STREAM)
        )

    client = _client(handler)
    messages: list[dict[str, Any]] = [{"role": "user", "content": [{"type": "text", "text": "Hi"}]}]
    first = client.create(request_params(system="S", tools=[], messages=messages), lambda _: None)
    messages += [
        {"role": "assistant", "content": first.content},
        {
            "role": "user",
            "content": [{"type": "tool_result", "tool_use_id": "toolu_1", "content": "[]"}],
        },
    ]
    client.create(request_params(system="S", tools=[], messages=messages), lambda _: None)
    replayed = bodies[1]["messages"][1]["content"]
    assert [b["type"] for b in replayed] == ["text", "tool_use"]
    assert replayed[1]["input"] == {"pointer": "/athlete_log"}


@pytest.mark.parametrize(
    ("status", "message"),
    [(401, "refused the key"), (429, "rate limiting"), (500, "answered 500")],
)
def test_api_errors_become_messages_that_name_no_key(status: int, message: str) -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(
            status, json={"type": "error", "error": {"type": "x", "message": "nope"}}
        )

    client = AnthropicClient(
        "sk-secret",
        http_client=httpx2.Client(transport=httpx2.MockTransport(handler)),
    )
    client._client = client._client.with_options(max_retries=0)
    with pytest.raises(ModelError, match=message) as raised:
        client.create(request_params(system="S", tools=[], messages=[]), lambda _: None)
    assert "sk-secret" not in str(raised.value)


def test_a_reply_that_cannot_be_read_ends_the_turn_after_one_request(tmp_path: Path) -> None:
    """A tool input the SDK cannot parse is one billed request, and no second one is sent.

    The athlete sends the message again; a request re-sent behind the loop's
    back would stream its text twice and go uncounted in the rounds and cost.
    """
    sent: list[httpx2.Request] = []
    broken = [
        {**e, "delta": {"type": "input_json_delta", "partial_json": '{"pointer": }'}}
        if e.get("delta", {}).get("type") == "input_json_delta"
        else e
        for e in STREAM
    ]

    def handler(request: httpx2.Request) -> httpx2.Response:
        sent.append(request)
        return httpx2.Response(
            200, headers={"content-type": "text/event-stream"}, content=_sse(broken)
        )

    tools = PlannerTools(Paths(tmp_path), today=lambda: date(2027, 2, 6))
    session = Session(id="s1", tools=tools, client=_client(handler))
    events = list(session.follow(session.start_turn("Revise my plan"), wait_s=0.05))

    assert len(sent) == 1
    errors = [e["message"] for e in events if e["type"] == "error"]
    assert errors == ["Claude's reply could not be read; send the message again"]
    assert events[-1]["type"] == "turn_end"
    assert session.rounds == 1
    assert [m["role"] for m in session.messages] == ["user"]
