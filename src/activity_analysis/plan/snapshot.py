"""The plan as one HTML file: the Plan view with its data embedded.

``activity-analysis plan snapshot`` writes it, and ``ingest`` and ``plan
accept`` rewrite it into the folder ``ACTIVITY_ANALYSIS_PLAN_SNAPSHOT_DIR``
names, which Google Drive for desktop syncs to the phone.

The page is the frontend's own Plan view, built by ``web/vite.snapshot.config.ts``
into ``plan-snapshot.html`` beside the app's build. It answers every request
the view makes from the responses embedded here, so this module asks the
FastAPI application for the requests the view will make, in-process, and stores
each response's status and body under ``request_key``.

Which requests the view makes is the Plan view's business, so ``plan_requests``
mirrors ``views/Plan.tsx``: the constants below each name the TypeScript one
they copy, and ``web/src/snapshot/requestContract.json`` holds both sides to
the same list (``tests/test_plan_snapshot.py`` and ``planRequests.test.tsx``).
"""

from __future__ import annotations

import asyncio
import json
import os
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

from activity_analysis.config import PLAN_SNAPSHOT_DIR_ENV_VAR, Paths
from activity_analysis.plan.distance import session_distance_m
from activity_analysis.plan.models import RUNNING_KINDS, Session

#: The shape of the embedded data; ``snapshotData.ts``'s ``SNAPSHOT_FORMAT``.
SNAPSHOT_FORMAT = 2

#: The template the frontend build writes beside ``index.html``.
TEMPLATE_NAME = "plan-snapshot.html"

#: What the template holds where the data goes, once.
PLACEHOLDER = "__PLAN_SNAPSHOT_DATA__"

#: The file written into the snapshot folder. Fixed, so Drive replaces one
#: file on the phone rather than adding one per ingest.
FILE_NAME = "training-plan.html"

#: Where the training rules are served. The Plan view's trajectory always asks for
#: them, and so does ``/plan/method``, which the snapshot holds too.
RULES_PATH = "/api/plans/rules"

#: ``queries.ts``'s ``EVERY_ACTIVITY_PAGE``, ``/api/activities``' largest ``limit``.
EVERY_ACTIVITY_PAGE = 200
#: ``planShapeMath.ts``'s ``LEAD_IN_WEEKS``.
LEAD_IN_WEEKS = 8
#: ``planLoadMath.ts``'s ``FITNESS_LEAD_DAYS``.
FITNESS_LEAD_DAYS = 42
#: ``progressionMath.ts``'s ``MIN_PREDICTION_DISTANCE_M`` and ``MAX_HISTORY_DISTANCE_M``.
MIN_PREDICTION_DISTANCE_M = 1000.0
MAX_HISTORY_DISTANCE_M = 100_000.0


class SnapshotError(Exception):
    """A snapshot that cannot be written, said in one line."""


@dataclass(frozen=True)
class Request:
    """One GET the Plan view makes. ``paged`` requests are asked page by page."""

    path: str
    params: tuple[tuple[str, str], ...] = ()
    paged: bool = False


def js_number(value: float) -> str:
    """A number as JavaScript's ``String`` writes it into a URL: ``5000``, not ``5000.0``."""
    number = float(value)
    return str(int(number)) if number.is_integer() else repr(number)


def request_key(path: str, params: dict[str, str] | tuple[tuple[str, str], ...] = ()) -> str:
    """``snapshotData.ts``'s ``requestKey``: the path, then ``name=value`` sorted."""
    pairs = sorted(f"{k}={v}" for k, v in (params.items() if isinstance(params, dict) else params))
    return path if not pairs else f"{path}?{'&'.join(pairs)}"


def displayed_goal(items: list[dict[str, Any]]) -> str | None:
    """The goal the page holds: the active one, else a pending one, else the first.

    ``items`` is ``GET /api/plans``' list, newest goal first.

    The rule ``planMath.displayedGoal`` opens ``/plan`` on in the app, so the
    phone and the app show the same goal: the plan being trained to, and
    without one a pending proposal, so a first plan reaches the phone before
    it is accepted. ``web/src/components/plan/displayedGoalContract.json``
    holds both sides to the same cases.
    """
    chosen = (
        next((p for p in items if p.get("status") == "active"), None)
        or next((p for p in items if p.get("pending_version") is not None), None)
        or (items[0] if items else None)
    )
    return None if chosen is None else str(chosen["goal_id"])


def _day(value: str) -> date:
    return date.fromisoformat(value)


#: ``activitySearch.ts``'s ``DEFAULT_SPORT`` and ``ALL_SPORTS``: the lead-in
#: reads runs only, the plan's own span every sport, whose runs count toward
#: the plan and whose other sports the calendar draws small (``splitRuns``).
RUNNING = "running"
ALL_SPORTS = "all"


def _activities(start: date, end: date, sport: str = RUNNING) -> Request:
    """``queries.everyActivity`` over ``[start, end)`` for ``sport``, paged."""
    params = (("sport", sport), ("from", start.isoformat()), ("to", end.isoformat()))
    return Request("/api/activities", params, paged=True)


def runs_only(activities: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """``planMath.splitRuns``' runs: the activities a session can count."""
    return [a for a in activities if a.get("sport") == RUNNING]


def _plan_span(plan: dict[str, Any]) -> tuple[date, date] | None:
    """``planMath.planSpan``: the first Monday to the day after the last Sunday.

    None without weeks.
    """
    starts = [_day(w["start_date"]) for w in plan["weeks"]]
    return None if not starts else (min(starts), max(starts) + timedelta(days=7))


def plan_requests(plan: dict[str, Any]) -> list[Request]:
    """The requests ``GoalPlan`` and ``LeadIn`` in ``views/Plan.tsx`` make for one version.

    ``plan`` is a version's ``plan`` as ``GET /api/plans/{goal_id}`` serves it.
    A version without weeks asks for no runs and no load, as the view's
    disabled queries do.
    """
    requests: list[Request] = []
    span = _plan_span(plan)
    race = _day(plan["goal"]["race_date"])
    if span is not None:
        first, span_to = span
        requests.append(_activities(first, span_to, ALL_SPORTS))
        # planLoadMath.fitnessFirstDay, and the load's inclusive `to`.
        load_from = min(race, first) - timedelta(days=FITNESS_LEAD_DAYS)
        expected = (plan["provenance"].get("expected_load") or {}).get("weeks") or []
        if expected:
            load_from = min(load_from, _day(expected[0]["week_start"]))
        load_to = span_to - timedelta(days=1)
        load_params = (
            ("from", load_from.isoformat()),
            ("to", load_to.isoformat()),
            ("decay", "false"),
        )
        requests.append(Request("/api/training-load", load_params))
        # planShapeMath.leadInSpan: the eight Monday weeks before the first.
        requests.append(_activities(first - timedelta(weeks=LEAD_IN_WEEKS), first))
    distance = float(plan["goal"]["distance_m"])
    if MIN_PREDICTION_DISTANCE_M <= distance <= MAX_HISTORY_DISTANCE_M:
        requests.append(Request("/api/predictions/history", (("distance_m", js_number(distance)),)))
    # The on-track card's chance of the target.
    number = str(plan["provenance"]["number"])
    requests.append(Request(f"/api/plans/{plan['goal']['goal_id']}/odds", (("version", number),)))
    return requests


def plan_span_request(plan: dict[str, Any]) -> Request | None:
    """Every activity in the version's own span, ``planMath.planSpan``; None without weeks."""
    span = _plan_span(plan)
    return None if span is None else _activities(*span, ALL_SPORTS)


def _start(run: dict[str, Any]) -> datetime:
    return datetime.fromisoformat(str(run["start_time_utc"]).replace("Z", "+00:00"))


def _local_day(run: dict[str, Any]) -> date:
    """``format.localCalendarDay``: the start shifted by its offset, the UTC day without one."""
    return (_start(run) + timedelta(seconds=run.get("utc_offset_s") or 0)).date()


#: ``planMath.MOVED_TOLERANCE``: how far a run may be from a session's planned
#: length and still be that session run a day early or late.
MOVED_TOLERANCE = 0.25


def _length_miss(planned: float | None, actual: float | None) -> float | None:
    """``planMath.lengthMiss``: how far ``actual`` is from ``planned``, as a fraction of it."""
    if planned is None or planned <= 0 or actual is None:
        return None
    return abs(actual / planned - 1)


def _session_miss(session: dict[str, Any], run: dict[str, Any]) -> float | None:
    """``planMath.sessionMiss``: against the planned time, else the planned distance."""
    if session.get("planned_duration_s") is not None:
        return _length_miss(session["planned_duration_s"], run.get("session_time_s"))
    planned = session_distance_m(Session.model_validate(session))
    return _length_miss(planned, run.get("distance_m"))


def _moved_runs(plan: dict[str, Any], runs: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """``planMath.movedRuns``: the run each session did a day early or late, by session id.

    A running session with no outcome and no run on its own day takes a run
    on the day before or after it, when that day has no running session and
    no outcome names the run, and the run is within ``MOVED_TOLERANCE`` of
    the session's planned length. A run after its session first, so a
    session run late is not taken by the next one, then the nearest length,
    then the earlier session, then the earlier run; one run per session and
    one session per run.
    """
    sessions = [s for w in plan["weeks"] for s in w["sessions"]]
    outcomes = plan.get("outcomes") or []
    judged = {o["session_id"] for o in outcomes}
    named = {i for o in outcomes for i in o["activity_ids"]}
    by_day: dict[date, list[dict[str, Any]]] = {}
    for run in runs:
        by_day.setdefault(_local_day(run), []).append(run)
    session_days = {_day(s["date"]) for s in sessions if s["kind"] in RUNNING_KINDS}
    pairs: list[tuple[bool, float, date, datetime, dict[str, Any], dict[str, Any]]] = []
    for session in sessions:
        day = _day(session["date"])
        if session["kind"] not in RUNNING_KINDS or session["id"] in judged or by_day.get(day):
            continue
        for run_day in (day - timedelta(days=1), day + timedelta(days=1)):
            if run_day in session_days:
                continue
            for run in by_day.get(run_day, []):
                miss = _session_miss(session, run)
                if run["activity_id"] in named or miss is None or miss > MOVED_TOLERANCE:
                    continue
                pairs.append((run_day < day, miss, day, _start(run), session, run))
    pairs.sort(key=lambda p: (p[0], p[1], p[2], p[3]))
    moved: dict[str, dict[str, Any]] = {}
    taken: set[str] = set()
    for _, _, _, _, session, run in pairs:
        if session["id"] in moved or run["activity_id"] in taken:
            continue
        moved[session["id"]] = run
        taken.add(run["activity_id"])
    return moved


def counted_runs(
    plan: dict[str, Any], runs: list[dict[str, Any]]
) -> dict[str, list[dict[str, Any]]]:
    """``planMath.countedRuns`` for every session of a version, by session id.

    ``runs`` are the version's own span's runs, as ``/api/activities``
    serves them. A session counts the runs its outcome names, unless Claude
    judged it missed; else for a running session every run on its local day,
    else the one run that did it a day early or late (``_moved_runs``).
    ``web/src/components/plan/countedRunsContract.json`` holds this and the
    Plan view to the same answers.
    """
    moved = _moved_runs(plan, runs)
    outcomes = {o["session_id"]: o for o in plan.get("outcomes") or []}
    counted: dict[str, list[dict[str, Any]]] = {}
    for session in (s for w in plan["weeks"] for s in w["sessions"]):
        outcome = outcomes.get(session["id"])
        if outcome is not None:
            ids = set(outcome["activity_ids"]) if outcome["verdict"] != "missed" else set()
            counted[session["id"]] = [r for r in runs if r["activity_id"] in ids]
        elif session["kind"] not in RUNNING_KINDS:
            counted[session["id"]] = []
        else:
            day = _day(session["date"])
            on_day = [r for r in runs if _local_day(r) == day]
            fallback = [moved[session["id"]]] if session["id"] in moved else []
            counted[session["id"]] = on_day or fallback
    return counted


def laps_requests(plan: dict[str, Any], runs: list[dict[str, Any]]) -> list[Request]:
    """The laps the session dialog asks for, ``planActualMath.lapsRunId``, for one version.

    ``runs`` are the version's own span's runs, as ``/api/activities``
    serves them. A done session is compared with the runs it counts,
    ``counted_runs``. Its laps are asked for when that is one run and the
    session has a work or recovery step to line them up against.
    """
    counted = counted_runs(plan, runs)
    requests: list[Request] = []
    for session in (s for w in plan["weeks"] for s in w["sessions"]):
        runs_counted = counted[session["id"]]
        reps = any(step["role"] in ("work", "recovery") for step in session["steps"])
        if len(runs_counted) == 1 and reps:
            requests.append(Request(f"/api/activities/{runs_counted[0]['activity_id']}/laps"))
    return requests


def opened_version(detail: dict[str, Any]) -> dict[str, Any] | None:
    """The version the page can show, the one it opens on, or None for a goal with none.

    That is ``planMath.shownVersion`` with no ``?version=N``: the pending
    (``proposed``) version, else the accepted one, else the newest. No other
    version's requests are embedded, and the page treats a ``?version=N``
    for one as it treats a number no version has (``snapshotRouter.tsx``).
    """
    versions = detail["versions"]
    return (
        next((v for v in versions if v["status"] == "proposed"), None)
        or next((v for v in versions if v["status"] == "accepted"), None)
        or max(versions, key=lambda v: v["number"], default=None)
    )


def goal_requests(detail: dict[str, Any]) -> list[Request]:
    """Every request the Plan view makes for the version the page opens on, each once, in order.

    The version is ``opened_version``: the goal's detail still carries every
    version's plan, but the runs, load and laps the other versions' weeks
    would ask for are not embedded. The plans and the goal itself are asked
    first, by ``build_snapshot``.
    """
    shared = ("/api/threshold", "/api/ceiling-paces", "/api/fitness", "/api/trends", RULES_PATH)
    requests = [Request(path) for path in shared]
    version = opened_version(detail)
    if version is not None:
        requests += plan_requests(version["plan"])
    return list(dict.fromkeys(requests))


def first_page_keys(requests: list[Request]) -> list[str]:
    """The keys the requests are asked under, a paged one's first page standing for it."""
    first_page = (("limit", str(EVERY_ACTIVITY_PAGE)), ("offset", "0"))
    return [request_key(r.path, r.params + (first_page if r.paged else ())) for r in requests]


class _App:
    """The FastAPI application called in-process, through ASGI, with no server and no socket."""

    def __init__(self, app: Any) -> None:
        self.app = app

    async def get(self, path: str, params: tuple[tuple[str, str], ...] = ()) -> tuple[int, Any]:
        query = urlencode(params).encode("ascii")
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": path,
            "raw_path": path.encode("ascii"),
            "query_string": query,
            "root_path": "",
            "headers": [(b"host", b"localhost")],
            "client": ("127.0.0.1", 0),
            "server": ("localhost", 80),
        }
        status = 500
        chunks: list[bytes] = []

        async def receive() -> dict[str, Any]:
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message: dict[str, Any]) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = int(message["status"])
            elif message["type"] == "http.response.body":
                chunks.append(message.get("body", b""))

        await self.app(scope, receive, send)
        return status, json.loads(b"".join(chunks) or b"null")


def _detail(status: int, body: Any) -> str:
    return str(body.get("detail")) if isinstance(body, dict) else f"status {status}"


async def _collect(paths: Paths) -> tuple[str, str | None, int | None, dict[str, Any]]:
    from activity_analysis.api.main import create_app

    fastapi_app = create_app(paths)
    app = _App(fastapi_app)
    responses: dict[str, Any] = {}

    async def ask(path: str, params: tuple[tuple[str, str], ...] = ()) -> tuple[int, Any]:
        status, body = await app.get(path, params)
        responses[request_key(path, params)] = {"status": status, "body": body}
        return status, body

    async with fastapi_app.router.lifespan_context(fastapi_app):
        status, plans = await ask("/api/plans")
        if status != 200:
            raise SnapshotError(f"the plans cannot be read: {_detail(status, plans)}")
        chosen = displayed_goal(plans["items"])
        if chosen is None:
            raise SnapshotError("there is no plan yet; write one with /training-plan")
        status, detail = await ask(f"/api/plans/{chosen}")
        if status != 200:
            raise SnapshotError(f"no plan to snapshot: {_detail(status, detail)}")
        items: dict[Request, list[dict[str, Any]]] = {}
        for r in goal_requests(detail):
            if not r.paged:
                await ask(r.path, r.params)
                continue
            # queries.everyActivity: pages at the largest limit until `total`.
            items[r] = []
            while True:
                page = (("limit", str(EVERY_ACTIVITY_PAGE)), ("offset", str(len(items[r]))))
                status, body = await ask(r.path, r.params + page)
                if status != 200 or not body["items"]:
                    break
                items[r] += body["items"]
                if len(items[r]) >= body["total"]:
                    break
        # The laps the opened version's session dialogs read, from the runs just
        # collected over its span.
        laps: list[Request] = []
        version = opened_version(detail)
        span = None if version is None else plan_span_request(version["plan"])
        if version is not None and span is not None:
            laps = laps_requests(version["plan"], runs_only(items[span]))
        for r in dict.fromkeys(laps):
            await ask(r.path, r.params)
        # Where the store's history ends, for the page's own line; the rest
        # of the overview is not embedded, since the Plan view never asks.
        status, overview = await app.get("/api/overview")
        through = overview.get("last_activity_local_date") if status == 200 else None
    return chosen, through, None if version is None else version["number"], responses


def build_snapshot(paths: Paths, now: datetime | None = None) -> dict[str, Any]:
    """The data the page embeds, for the goal ``displayed_goal`` picks."""
    chosen, through, version, responses = asyncio.run(_collect(paths))
    written = (now or datetime.now()).astimezone()
    return {
        "format": SNAPSHOT_FORMAT,
        "goal_id": chosen,
        "generated_at": written.isoformat(timespec="seconds"),
        "data_through": through,
        "version": version,
        "responses": responses,
    }


def find_template() -> Path | None:
    """The built template, or None in a checkout that has not built it.

    Looked for where ``api/frontend.py`` looks for the app's build, the
    packaged one first, but on its own: ``vite.snapshot.config.ts`` can be
    built without the app.
    """
    from activity_analysis.api.frontend import CHECKOUT_BUILD, PACKAGED_BUILD

    for build in (PACKAGED_BUILD, CHECKOUT_BUILD):
        if (build / TEMPLATE_NAME).is_file():
            return build / TEMPLATE_NAME
    return None


def render_page(template: str, data: dict[str, Any]) -> str:
    """The template with ``data`` in place of its placeholder.

    The data sits in a ``<script type="application/json">``, where ``</script>``
    in a plan's text would end the element, so every ``<``, ``>`` and ``&``
    is written as its JSON escape: the same string once parsed.
    """
    if template.count(PLACEHOLDER) != 1:
        raise SnapshotError(f"the template does not hold {PLACEHOLDER} exactly once")
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    text = text.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    return template.replace(PLACEHOLDER, text)


def write_snapshot(
    paths: Paths,
    output: Path,
    template: Path | None = None,
    now: datetime | None = None,
) -> Path:
    """Writes the page to ``output`` and returns where it went."""
    template = template or find_template()
    if template is None:
        raise SnapshotError(
            f"no {TEMPLATE_NAME} in the built frontend; build it with "
            "'cd web && npm ci && npm run build'"
        )
    page = render_page(template.read_text(encoding="utf-8"), build_snapshot(paths, now))
    partial = output.with_name(f".{output.name}.tmp")
    try:
        partial.write_text(page, encoding="utf-8")
        os.replace(partial, output)
    except OSError as error:
        partial.unlink(missing_ok=True)
        raise SnapshotError(f"{output} cannot be written: {error}") from error
    return output


def snapshot_dir() -> Path | None:
    """The folder ``ACTIVITY_ANALYSIS_PLAN_SNAPSHOT_DIR`` names, or None when unset or empty."""
    configured = os.environ.get(PLAN_SNAPSHOT_DIR_ENV_VAR, "").strip()
    return Path(configured).expanduser() if configured else None


def configured_output(folder: Path) -> Path:
    """``FILE_NAME`` in the snapshot folder, which must already exist.

    Never created: a Drive folder that is not there, a drive not mounted
    in WSL, would otherwise become a local folder nothing syncs.
    """
    if not folder.is_dir():
        raise SnapshotError(f"{PLAN_SNAPSHOT_DIR_ENV_VAR} names {folder}, which is not a folder")
    return folder / FILE_NAME


def deliver(paths: Paths, echo: Callable[[str], None]) -> None:
    """Rewrites the page in the snapshot folder, for ``ingest`` and ``plan accept``.

    Nothing at all when the folder is unset. Otherwise one line saying where
    the page went or why it did not: a snapshot that fails is a warning,
    leaving the exit code to what the ingest or the accept itself did.
    """
    folder = snapshot_dir()
    if folder is None:
        return
    try:
        written = write_snapshot(paths, configured_output(folder))
    except SnapshotError as error:
        echo(f"plan snapshot not written: {error}")
        return
    except Exception as error:  # the command it follows owns the exit code
        echo(f"plan snapshot not written: {type(error).__name__}: {error}")
        return
    echo(f"plan snapshot written to {written}")
