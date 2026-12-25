"""A planning conversation: the agent loop, its event log, its cost and its cap.

The loop is the manual tool-use loop: send the conversation, run the tools
the reply calls, send their results, until a reply calls none. It runs in a
thread of its own, so a browser that disconnects mid-turn leaves the turn to
finish and the conversation consistent; the browser follows the turn by
reading the session's events, which every step appends to.

Sessions live in memory: a restart of the server ends them, and the store
keeps everything they logged or proposed.
"""

from __future__ import annotations

import threading
import uuid
from collections import OrderedDict
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from typing import Any

from anthropic.types.beta import BetaMessage

from activity_analysis.planner.client import ModelClient, ModelError, request_params
from activity_analysis.planner.prompt import system_prompt
from activity_analysis.planner.tools import PlannerTools, tool_definitions, ui_output

#: Model requests one session may make. The four planning sessions measured in
#: Claude Code made 22 to 55 calls each; a session past this is going in circles.
ROUND_CAP = 80

#: Sessions kept in memory; the oldest is dropped beyond it.
SESSION_LIMIT = 20

#: Dollars per million tokens for the planner's model, ``client.MODEL``: input,
#: cache write 5 minutes, cache write 1 hour, cache read, output. List prices
#: read 2026-12-13 from the pricing page.
PRICE = (4.0, 5.0, 8.0, 0.20, 20.0)


def request_cost(message: BetaMessage) -> float:
    """What one reply cost in dollars, from its usage at the planner model's list prices."""
    price_in, price_5m, price_1h, price_read, price_out = PRICE
    usage = message.usage
    written_5m = written_1h = 0
    if usage.cache_creation is not None:
        written_5m = usage.cache_creation.ephemeral_5m_input_tokens or 0
        written_1h = usage.cache_creation.ephemeral_1h_input_tokens or 0
    else:
        written_5m = usage.cache_creation_input_tokens or 0
    total = (
        (usage.input_tokens or 0) * price_in
        + written_5m * price_5m
        + written_1h * price_1h
        + (usage.cache_read_input_tokens or 0) * price_read
        + (usage.output_tokens or 0) * price_out
    )
    return total / 1_000_000


class SessionBusy(Exception):
    """A message arrived while the session's last turn was still running."""


class SessionClosed(Exception):
    """The session reached its round cap and takes no more messages."""


@dataclass
class Session:
    """One conversation with its tools, its event log and its spending."""

    id: str
    tools: PlannerTools
    client: ModelClient
    messages: list[dict[str, Any]] = field(default_factory=list)
    answered: int = 0
    events: list[dict[str, Any]] = field(default_factory=list)
    cost_usd: float = 0.0
    rounds: int = 0
    busy: bool = False
    closed: bool = False
    _condition: threading.Condition = field(default_factory=threading.Condition)

    # -- the event log ------------------------------------------------------

    def _emit(self, event: dict[str, Any]) -> None:
        with self._condition:
            self.events.append({"seq": len(self.events), **event})
            self._condition.notify_all()

    def follow(self, after: int, *, wait_s: float = 15.0) -> Iterator[dict[str, Any]]:
        """Every event from index ``after`` on, waiting for new ones until the turn ends.

        Yields a ``keepalive`` after ``wait_s`` without an event, so a proxy
        between keeps the response open through a slow tool.
        """
        index = after
        while True:
            with self._condition:
                if index >= len(self.events) and self.busy:
                    self._condition.wait(timeout=wait_s)
                fresh = self.events[index:]
                running = self.busy
            if not fresh and running:
                yield {"type": "keepalive"}
                continue
            yield from fresh
            index += len(fresh)
            if not running and index >= len(self.events):
                return

    def state(self) -> dict[str, Any]:
        """The session as the panel restores it: its events without the text deltas."""
        with self._condition:
            events = [e for e in self.events if e["type"] != "text_delta"]
            return {
                "session_id": self.id,
                "events": events,
                "next_seq": len(self.events),
                "cost_usd": self.cost_usd,
                "rounds": self.rounds,
                "round_cap": ROUND_CAP,
                "busy": self.busy,
                "closed": self.closed,
            }

    # -- a turn --------------------------------------------------------------

    def start_turn(self, text: str) -> int:
        """Take the athlete's message and run the turn in a thread; the first event's index."""
        with self._condition:
            if self.closed:
                raise SessionClosed(
                    f"this conversation reached its cap of {ROUND_CAP} requests to Claude; "
                    "start a new one"
                )
            if self.busy:
                raise SessionBusy("Claude is still answering the last message")
            self.busy = True
            first = len(self.events)
        self._emit({"type": "user", "text": text})
        self.messages.append({"role": "user", "content": [{"type": "text", "text": text}]})
        threading.Thread(target=self._run_turn, name=f"planner-{self.id}", daemon=True).start()
        return first

    def _run_turn(self) -> None:
        try:
            self._loop()
        except ModelError as error:
            self._emit({"type": "error", "message": str(error)})
        except Exception as error:  # the turn must end, whatever went wrong in it
            self._emit({"type": "error", "message": f"{type(error).__name__}: {error}"})
        finally:
            with self._condition:
                self.busy = False
                self._emit(
                    {
                        "type": "turn_end",
                        "cost_usd": self.cost_usd,
                        "rounds": self.rounds,
                        "closed": self.closed,
                    }
                )

    def _loop(self) -> None:
        system = system_prompt()
        tools = tool_definitions()
        while True:
            if self.rounds >= ROUND_CAP:
                self.closed = True
                self._emit(
                    {
                        "type": "error",
                        "message": f"This conversation reached its cap of {ROUND_CAP} requests "
                        "to Claude. Start a new one to go on: everything logged or proposed is "
                        "kept in the store.",
                    }
                )
                return
            self.rounds += 1
            self._emit({"type": "thinking"})
            reply = self.client.create(
                request_params(system=system, tools=tools, messages=self.messages),
                lambda text: self._emit({"type": "text_delta", "text": text}),
            )
            self.cost_usd += request_cost(reply)
            self._emit({"type": "cost", "cost_usd": self.cost_usd, "rounds": self.rounds})
            calls = [block for block in reply.content if block.type == "tool_use"]
            text = _reply_text(reply)
            if text:
                self._emit({"type": "assistant", "text": text})

            runs_tools = reply.stop_reason == "tool_use" and bool(calls)
            finished = reply.stop_reason == "end_turn" and bool(text) and not calls
            if reply.stop_reason == "refusal":
                del self.messages[self.answered :]
            if not runs_tools and not finished:
                # The reply is not kept: a tool call without its result, or an
                # empty reply, would make the API refuse every later request.
                self._emit({"type": "error", "message": _unusable_reply(reply.stop_reason)})
                return

            self.messages.append({"role": "assistant", "content": reply.content})
            if finished:
                self.answered = len(self.messages)
                return

            results = []
            for call in calls:
                self._emit({"type": "tool_start", "id": call.id, "name": call.name})
                result = self.tools.run(call.name, call.input)
                self._emit(
                    {
                        "type": "tool",
                        "id": call.id,
                        "name": call.name,
                        "summary": result.summary,
                        "output": ui_output(result),
                        "is_error": result.is_error,
                        "wrote": result.wrote,
                    }
                )
                if result.proposal is not None:
                    self._emit({"type": "proposal", **result.proposal})
                results.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": call.id,
                        "content": result.content,
                        "is_error": result.is_error,
                    }
                )
            self.messages.append({"role": "user", "content": results})


def _reply_text(reply: BetaMessage) -> str:
    return "\n\n".join(
        block.text for block in reply.content if block.type == "text" and block.text.strip()
    )


def _unusable_reply(stop_reason: str | None) -> str:
    """What the athlete is told about a reply that neither answers nor calls a tool to run."""
    if stop_reason == "refusal":
        return (
            "Claude declined to answer, so everything since its last answer was left out of the "
            "conversation. Send a different message to go on."
        )
    if stop_reason == "max_tokens":
        return (
            "Claude's reply ran past its length limit and was not kept. "
            "Ask again for a smaller step."
        )
    if stop_reason == "end_turn":
        return "Claude sent an empty reply. Send your message again."
    return (
        f"Claude's reply stopped before it was finished ({stop_reason}). Send your message "
        "again, or start a new conversation if it keeps happening."
    )


class Sessions:
    """The live sessions, newest last, at most :data:`SESSION_LIMIT` of them."""

    def __init__(self, make: Callable[[], tuple[PlannerTools, ModelClient]]) -> None:
        self._make = make
        self._lock = threading.Lock()
        self._sessions: OrderedDict[str, Session] = OrderedDict()

    def create(self) -> Session:
        tools, client = self._make()
        session = Session(id=uuid.uuid4().hex, tools=tools, client=client)
        with self._lock:
            self._sessions[session.id] = session
            # The oldest idle conversations go first; one whose turn still
            # runs is never dropped, so the limit can be passed while turns run.
            idle = [s.id for s in self._sessions.values() if not s.busy]
            for oldest in idle[: max(0, len(self._sessions) - SESSION_LIMIT)]:
                self._sessions.pop(oldest)
        return session

    def get(self, session_id: str) -> Session | None:
        with self._lock:
            return self._sessions.get(session_id)
