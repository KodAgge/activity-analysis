"""The planning loop, driven by a scripted Claude: tools, events, cost and the round cap."""

from __future__ import annotations

import threading
import time
from datetime import date
from pathlib import Path
from typing import Any

import pytest

from activity_analysis.config import Paths
from activity_analysis.planner import session as session_module
from activity_analysis.planner.client import ModelError
from activity_analysis.planner.session import Session, SessionBusy, SessionClosed, request_cost
from activity_analysis.planner.tools import PlannerTools
from tests.planner_fakes import FakeClient, call, reply, text


def _session(client: Any, tmp_path: Path) -> Session:
    tools = PlannerTools(Paths(tmp_path), today=lambda: date(2027, 2, 6))
    return Session(id="s1", tools=tools, client=client)


def _turn(session: Session, message: str) -> list[dict[str, Any]]:
    """Run one turn to its end and return its events, as the stream sends them."""
    first = session.start_turn(message)
    return list(session.follow(first, wait_s=0.05))


def _types(events: list[dict[str, Any]]) -> list[str]:
    return [e["type"] for e in events if e["type"] not in ("keepalive", "text_delta", "cost")]


def test_a_tool_call_runs_and_its_result_goes_back(tmp_path: Path) -> None:
    client = FakeClient(
        reply(text("Let me work that out."), call("vdot", {"distance_m": 5000, "time_s": 1200})),
        reply(text("About 49.")),
    )
    session = _session(client, tmp_path)
    events = _turn(session, "What VDOT is a 20:00 5 km?")
    assert _types(events) == [
        "user",
        "thinking",
        "assistant",
        "tool_start",
        "tool",
        "thinking",
        "assistant",
        "turn_end",
    ]
    tool = next(e for e in events if e["type"] == "tool")
    assert tool["summary"].startswith("VDOT 49.")
    second = client.requests[1]["messages"]
    assert second[-1]["content"][0]["type"] == "tool_result"
    assert second[-1]["content"][0]["tool_use_id"] == "toolu_vdot"
    assert second[-1]["content"][0]["is_error"] is False
    assert session.rounds == 2
    assert [e["seq"] for e in session.events] == list(range(len(session.events)))


def test_text_streams_as_deltas_and_the_state_drops_them(tmp_path: Path) -> None:
    session = _session(FakeClient(reply(text("Hello."))), tmp_path)
    events = _turn(session, "Hi")
    assert [e["text"] for e in events if e["type"] == "text_delta"] == ["Hello."]
    assert all(e["type"] != "text_delta" for e in session.state()["events"])


def test_the_cost_is_summed_at_list_prices(tmp_path: Path) -> None:
    usage = {
        "input_tokens": 1_000_000,
        "output_tokens": 100_000,
        "cache_creation_input_tokens": 1_000_000,
        "cache_creation": {"ephemeral_5m_input_tokens": 0, "ephemeral_1h_input_tokens": 1_000_000},
        "cache_read_input_tokens": 1_000_000,
    }
    message = reply(text("ok"), usage=usage)
    assert request_cost(message) == pytest.approx(4.0 + 8.0 + 0.20 + 2.0)
    session = _session(FakeClient(message), tmp_path)
    events = _turn(session, "Hi")
    assert events[-1] == {
        "seq": events[-1]["seq"],
        "type": "turn_end",
        "cost_usd": pytest.approx(14.2),
        "rounds": 1,
        "closed": False,
    }


def test_a_proposal_is_its_own_event(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from activity_analysis.planner.tools import ToolResult

    def propose(self: PlannerTools, args: object) -> ToolResult:
        return ToolResult("Proposed v3", "proposed v3 of g", proposal={"goal_id": "g", "number": 3})

    monkeypatch.setattr(PlannerTools, "_propose_draft", propose)
    client = FakeClient(reply(call("propose_draft")), reply(text("Proposal v3 is ready.")))
    events = _turn(_session(client, tmp_path), "Propose it")
    proposal = next(e for e in events if e["type"] == "proposal")
    assert (proposal["goal_id"], proposal["number"]) == ("g", 3)


def test_a_failing_request_ends_the_turn_with_its_error(tmp_path: Path) -> None:
    def fail(params: dict[str, Any]) -> Any:
        raise ModelError("the Claude API refused the key")

    session = _session(FakeClient(fail, reply(text("Back."))), tmp_path)
    events = _turn(session, "Hi")
    assert _types(events) == ["user", "thinking", "error", "turn_end"]
    assert events[2]["message"] == "the Claude API refused the key"
    # The session takes the next message, and the athlete's first stays in it.
    _turn(session, "Again")
    contents = [m["content"][0]["text"] for m in session.messages if m["role"] == "user"]
    assert contents == ["Hi", "Again"]


def test_a_tool_call_cut_off_by_the_length_limit_is_never_run(tmp_path: Path) -> None:
    client = FakeClient(reply(call("write_draft", {"draft": {}}), stop_reason="max_tokens"))
    session = _session(client, tmp_path)
    events = _turn(session, "Write it")
    assert "tool" not in _types(events)
    assert "length limit" in next(e["message"] for e in events if e["type"] == "error")
    assert session.tools.draft is None
    assert [m["role"] for m in session.messages] == ["user"]


def _error(events: list[dict[str, Any]]) -> str:
    return str(next(e["message"] for e in events if e["type"] == "error"))


def test_an_answer_cut_off_by_the_length_limit_says_so(tmp_path: Path) -> None:
    session = _session(FakeClient(reply(text("First, the"), stop_reason="max_tokens")), tmp_path)
    events = _turn(session, "Explain the plan")
    assert _types(events) == ["user", "thinking", "assistant", "error", "turn_end"]
    assert "length limit" in _error(events)


def test_a_refusal_ends_the_turn(tmp_path: Path) -> None:
    events = _turn(_session(FakeClient(reply(stop_reason="refusal")), tmp_path), "Hi")
    assert _types(events) == ["user", "thinking", "error", "turn_end"]


def test_a_refused_turn_is_left_out_of_the_next_request(tmp_path: Path) -> None:
    """The Messages API goes on refusing requests whose history holds the declined turn."""
    client = FakeClient(
        reply(text("Hello.")),
        reply(call("vdot", {"distance_m": 5000, "time_s": 1200})),
        reply(stop_reason="refusal"),
        reply(text("Next week is easier.")),
    )
    session = _session(client, tmp_path)
    _turn(session, "Hi")
    assert "left out" in _error(_turn(session, "Declined question"))
    assert "error" not in _types(_turn(session, "Just revise next week"))
    sent = client.requests[-1]["messages"]
    assert [m["role"] for m in sent] == ["user", "assistant", "user"]
    assert [m["content"][0]["text"] for m in sent if m["role"] == "user"] == [
        "Hi",
        "Just revise next week",
    ]


def test_the_round_cap_closes_the_session(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(session_module, "ROUND_CAP", 2)
    loop = [reply(call("vdot", {"distance_m": 5000, "time_s": 1200}, f"t{i}")) for i in range(3)]
    session = _session(FakeClient(*loop), tmp_path)
    events = _turn(session, "Loop")
    assert session.rounds == 2
    assert session.closed
    assert "cap of 2 requests" in next(e["message"] for e in events if e["type"] == "error")
    with pytest.raises(SessionClosed):
        session.start_turn("More")


def test_a_message_during_a_turn_is_refused(tmp_path: Path) -> None:

    release = threading.Event()

    def slow(params: dict[str, Any]) -> Any:
        release.wait(5)
        return reply(text("Done."))

    session = _session(FakeClient(slow), tmp_path)
    first = session.start_turn("One")
    with pytest.raises(SessionBusy):
        session.start_turn("Two")
    release.set()
    list(session.follow(first, wait_s=0.05))
    assert not session.busy


def test_a_slow_tool_keeps_the_stream_alive(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:

    release = threading.Event()
    original = PlannerTools.run

    def slow_run(self: PlannerTools, name: str, raw_input: object) -> Any:
        release.wait(5)
        return original(self, name, raw_input)

    monkeypatch.setattr(PlannerTools, "run", slow_run)
    client = FakeClient(
        reply(call("vdot", {"distance_m": 5000, "time_s": 1200})), reply(text("About 49."))
    )
    session = _session(client, tmp_path)
    first = session.start_turn("VDOT?")
    stream = session.follow(first, wait_s=0.05)
    seen: list[str] = []
    for event in stream:
        seen.append(event["type"])
        if event["type"] == "keepalive":
            # A keepalive carries no number, so the panel cannot take it for an event.
            assert "seq" not in event
            release.set()
    assert "keepalive" in seen
    assert seen[-1] == "turn_end"


def test_a_tool_that_raises_still_answers_its_call(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A tool raising anything still gets a tool_result, so the next request is a valid one.

    The Messages API refuses a conversation holding a tool_use without its
    tool_result; before, an unexpected exception left one behind and every
    later message in the conversation failed.
    """

    def broken(self: PlannerTools, args: object) -> object:
        raise RuntimeError("disk on fire")

    monkeypatch.setattr(PlannerTools, "_vdot", broken)
    client = FakeClient(
        reply(call("vdot", {"distance_m": 5000, "time_s": 1200})),
        reply(text("That tool failed.")),
        reply(text("Hello again.")),
    )
    session = _session(client, tmp_path)
    events = _turn(session, "VDOT?")
    tool = next(e for e in events if e["type"] == "tool")
    assert tool["is_error"] is True
    assert "RuntimeError: disk on fire" in tool["output"]
    assert "error" not in _types(events)

    _turn(session, "And now?")
    sent = client.requests[-1]["messages"]
    called = {
        b.id for m in sent if m["role"] == "assistant" for b in m["content"] if b.type == "tool_use"
    }
    answered = {
        b["tool_use_id"]
        for m in sent
        if m["role"] == "user"
        for b in m["content"]
        if b["type"] == "tool_result"
    }
    assert called == answered == {"toolu_vdot"}
    assert [m["role"] for m in sent] == ["user", "assistant", "user", "assistant", "user"]


def test_a_follower_at_the_end_of_a_turn_always_receives_turn_end(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A stream ends only after ``turn_end``, however the end of the turn interleaves.

    A follower reads the session just as the turn stops being busy, before
    ``turn_end`` is in the log. When the two were published apart, it saw a
    finished turn with nothing left to send and closed the stream without it.
    """
    session = _session(FakeClient(reply(text("Hello."))), tmp_path)
    original = Session._emit
    followed: list[list[dict[str, Any]]] = []

    def emit_with_a_follower_waiting(self: Session, event: dict[str, Any]) -> None:
        if event["type"] == "turn_end":
            follower = threading.Thread(
                target=lambda: followed.append(list(self.follow(0, wait_s=0.05)))
            )
            follower.start()
            follower.join(0.5)
        original(self, event)

    monkeypatch.setattr(Session, "_emit", emit_with_a_follower_waiting)
    _turn(session, "Hi")
    deadline = time.monotonic() + 5
    while not followed and time.monotonic() < deadline:
        time.sleep(0.01)
    assert followed[0][-1]["type"] == "turn_end"
