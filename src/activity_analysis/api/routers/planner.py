"""The planner's routes: the planning chat, and the Plan view's Accept and Reject buttons.

These are the only routes that write anything to ``data/`` but run efforts
and track lanes, and only ``serve --planner`` mounts them. The chat writes through its tools,
the athlete log and proposed versions, and ``pull`` and ``correct race`` as
child processes; the buttons write a plan's ``index.json``, which ``plan accept``
and ``plan reject`` write from the CLI.

Nothing here authenticates a caller. The server binds to loopback, and the
routes are for the athlete at this machine; putting them on a network needs a
login in front of them first.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import StreamingResponse

from activity_analysis.api.deps import local_today
from activity_analysis.api.models import (
    PlanDecision,
    PlannerMessage,
    PlannerSession,
    PlannerStart,
    PlannerStatus,
    PlanVerdict,
)
from activity_analysis.config import Paths
from activity_analysis.plan.models import ID_PATTERN
from activity_analysis.plan.snapshot import deliver
from activity_analysis.plan.store import PlanStore, PlanStoreError
from activity_analysis.planner.client import MODEL, AnthropicClient, ModelClient
from activity_analysis.planner.key import KeyUnavailable, read_key
from activity_analysis.planner.session import (
    ROUND_CAP,
    Session,
    SessionBusy,
    SessionClosed,
    Sessions,
)
from activity_analysis.planner.tools import STORE_LOCK, PlannerTools

router = APIRouter(tags=["planner"])

_GOAL_ID = re.compile(ID_PATTERN)

#: The stream's media type: one JSON event per line.
NDJSON = "application/x-ndjson"


@dataclass
class Planner:
    """What the routes need: the store's root, the key, and how to reach Claude.

    ``make_client`` turns a key into a client and ``run_command`` runs an
    ``activity-analysis`` command for ``pull_runs`` and ``mark_race``; tests
    replace both, so no test calls the API or starts a child process.
    """

    paths: Paths
    read_key: Callable[[], str] = read_key
    make_client: Callable[[str], ModelClient] = AnthropicClient
    today: Callable[[], date] = local_today
    run_command: Callable[[list[str]], tuple[int, str]] | None = None

    def __post_init__(self) -> None:
        self.sessions = Sessions(self._make)

    def _make(self) -> tuple[PlannerTools, ModelClient]:
        tools = PlannerTools(self.paths, today=self.today, run_command=self.run_command)
        return tools, self.make_client(self.read_key())


def _planner(request: Request) -> Planner:
    planner: Planner = request.app.state.planner
    return planner


def _session(request: Request, session_id: str) -> Session:
    session = _planner(request).sessions.get(session_id)
    if session is None:
        raise HTTPException(
            status_code=404,
            detail=f"no planning session {session_id}; the server may have restarted",
        )
    return session


def _ndjson(events: Iterator[dict[str, Any]]) -> Iterator[str]:
    for event in events:
        yield json.dumps(event, separators=(",", ":")) + "\n"


@router.get("/api/planner")
def planner_status(request: Request) -> PlannerStatus:
    """Whether a key is set up; read on every request, so a key added later needs no restart."""
    try:
        _planner(request).read_key()
    except KeyUnavailable as error:
        return PlannerStatus(available=False, reason=str(error), model=MODEL, round_cap=ROUND_CAP)
    return PlannerStatus(available=True, reason=None, model=MODEL, round_cap=ROUND_CAP)


@router.post("/api/planner/sessions")
def create_session(request: Request, start: PlannerStart) -> PlannerSession:
    """A new, empty conversation. 503 without a key, saying where one goes.

    The body is ``{}``: a JSON body makes a browser ask before another site
    sends the request, so a page elsewhere cannot crowd out the athlete's
    conversation by opening new ones.
    """
    try:
        session = _planner(request).sessions.create()
    except KeyUnavailable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    return PlannerSession.model_validate(session.state())


@router.get("/api/planner/sessions/{session_id}")
def get_session(request: Request, session_id: str) -> PlannerSession:
    return PlannerSession.model_validate(_session(request, session_id).state())


@router.post(
    "/api/planner/sessions/{session_id}/messages",
    response_class=StreamingResponse,
    responses={200: {"content": {NDJSON: {}}, "description": "The turn's events, one per line."}},
)
def send_message(request: Request, session_id: str, message: PlannerMessage) -> StreamingResponse:
    """Send the athlete's message and stream the turn's events until ``turn_end``.

    The turn runs on whether or not the response is read to its end, so a
    closed tab loses nothing: ``GET /events`` picks it up again. 409 while
    the last turn still runs, or once the session reached its round cap.
    """
    session = _session(request, session_id)
    try:
        first = session.start_turn(message.text.strip())
    except (SessionBusy, SessionClosed) as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    return StreamingResponse(_ndjson(session.follow(first)), media_type=NDJSON)


@router.get(
    "/api/planner/sessions/{session_id}/events",
    response_class=StreamingResponse,
    responses={200: {"content": {NDJSON: {}}, "description": "Events from `after` on."}},
)
def follow_events(
    request: Request,
    session_id: str,
    after: Annotated[int, Query(ge=0, description="The first event index to send.")] = 0,
) -> StreamingResponse:
    """The session's events from ``after`` on, following a running turn to its end."""
    session = _session(request, session_id)
    return StreamingResponse(_ndjson(session.follow(after)), media_type=NDJSON)


def _decide(request: Request, goal_id: str, verb: str, verdict: PlanVerdict) -> PlanDecision:
    if not _GOAL_ID.fullmatch(goal_id):
        raise HTTPException(status_code=404, detail=f"no plan for goal {goal_id}")
    paths = _planner(request).paths
    if not (paths.plan_dir(goal_id) / "index.json").is_file():
        raise HTTPException(status_code=404, detail=f"no plan for goal {goal_id}")
    store = PlanStore(paths)
    decide = store.accept if verb == "accept" else store.reject
    try:
        with STORE_LOCK:
            version = decide(goal_id, verdict.version)
    except PlanStoreError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    number = version.provenance.number
    snapshot: list[str] = []
    if verb == "accept":
        deliver(paths, snapshot.append)
    status = next(e.status for e in store.index(goal_id).versions if e.number == number)
    return PlanDecision(
        goal_id=goal_id, number=number, status=status, snapshot=snapshot[0] if snapshot else None
    )


@router.post("/api/plans/{goal_id}/accept")
def accept_plan(request: Request, goal_id: str, verdict: PlanVerdict) -> PlanDecision:
    """Accept the version the button was on, as ``plan accept``, and rewrite the phone snapshot.

    404 for an unknown goal; 409 when that version is not the pending one any
    longer, when nothing is pending, or when the goal is finished.
    """
    return _decide(request, goal_id, "accept", verdict)


@router.post("/api/plans/{goal_id}/reject")
def reject_plan(request: Request, goal_id: str, verdict: PlanVerdict) -> PlanDecision:
    """Reject the version the button was on, as ``plan reject``. 404 and 409 as accept."""
    return _decide(request, goal_id, "reject", verdict)
