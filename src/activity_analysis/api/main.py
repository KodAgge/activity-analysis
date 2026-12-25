"""The FastAPI application.

Bound to localhost, one athlete, and read-only but for the routes that set
and remove a run's perceived effort (``routers/efforts.py``), which write the
athlete log and nothing else, and those that set and remove a track run's
lanes (``routers/track_lanes.py``), which write the athlete's corrections and
nothing else, unless the planner is mounted:
``serve --planner`` adds the planning chat and the Plan view's Accept and
Reject buttons, which write to the store (``api/routers/planner.py``).
The API is a projection of the store rather than a second analysis engine:
every number it returns is read from a Parquet column or produced by an
aggregate DuckDB evaluates in the query, so a metric fix is a ``recompute``
and never an API change.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import TYPE_CHECKING

import duckdb
from fastapi import FastAPI, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from starlette.datastructures import Headers
from starlette.types import ASGIApp, Receive, Scope, Send

from activity_analysis.api.frontend import SinglePageApp
from activity_analysis.api.live import LiveStore
from activity_analysis.api.routers import (
    activities,
    athlete,
    athlete_log,
    basemap,
    distributions,
    efforts,
    fitness,
    health,
    overview,
    plans,
    predictions,
    progression,
    records,
    routes,
    territory,
    track_lanes,
    training,
    trends,
)
from activity_analysis.config import CorruptGenerationPointer, Paths, default_paths

if TYPE_CHECKING:
    from activity_analysis.api.routers.planner import Planner

#: The names a browser on this machine reaches a loopback bind by.
LOOPBACK_NAMES = frozenset({"localhost", "127.0.0.1", "::1"})

#: Binds that listen on every interface, so a request may name any of them.
WILDCARD_BINDS = frozenset({"0.0.0.0", "::"})


def _host_name(header: str) -> str:
    """The name in a ``Host`` header, lower case, without its port or an IPv6 address's brackets."""
    lowered = header.lower()
    if lowered.startswith("["):
        return lowered[1:].partition("]")[0]
    return lowered.partition(":")[0]


class _NamedHostsOnly:
    """Refuses with 400 a request whose ``Host`` header names none of ``names``.

    Starlette's ``TrustedHostMiddleware`` does the same but cuts the header
    at its first colon, which leaves ``[`` of every IPv6 address.
    """

    def __init__(self, app: ASGIApp, names: frozenset[str]) -> None:
        self.app = app
        self.names = names

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        refused = scope["type"] in ("http", "websocket") and (
            _host_name(Headers(scope=scope).get("host", "")) not in self.names
        )
        if refused:
            await PlainTextResponse("Invalid host header", status_code=400)(scope, receive, send)
            return
        await self.app(scope, receive, send)


def create_app(
    paths: Paths | None = None,
    frontend: Path | None = None,
    host: str = "127.0.0.1",
    planner: Planner | None = None,
) -> FastAPI:
    """An application serving the store at ``paths``, and the built frontend at ``frontend``.

    ``host`` is the address ``serve`` binds. A request whose ``Host`` header
    names neither it nor a loopback name is refused with a 400 before any
    route sees it, so a page that rebinds its own domain to this machine's
    address cannot read the store or write to it through the browser.
    A wildcard bind is reached by whatever address the network gives it, so
    it accepts any name, as it accepts any client.

    With ``planner``, it also serves the planning chat and the Accept and
    Reject routes, which write to the store; without it, the only routes
    that write are the run efforts' and the track lanes'.

    The store is opened in the lifespan, and every request takes a cursor
    over the derived generation the pointer names when it arrives, so a
    ``recompute`` is served from the first request after it publishes. See
    ``api/live.py``.

    The frontend is mounted last, at ``/``, so every API route and the docs
    match before it does.
    """
    resolved = paths if paths is not None else default_paths()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.store = LiveStore(resolved)
        try:
            yield
        finally:
            app.state.store.close()

    app = FastAPI(
        title="activity-analysis",
        summary="The training store, read-only but for run efforts and track lanes.",
        lifespan=lifespan,
    )
    # A grid is the one response large enough for this to matter: a full 1 Hz
    # run is megabytes of JSON that gzip reduces to a fraction of that, and
    # serving it at full resolution is only defensible at the compressed size,
    # so this is part of the decision not to downsample. The threshold keeps
    # the CPU off the small responses, where compression saves nothing.
    # Measured payload sizes are in docs/reference/api.md.
    app.add_middleware(GZipMiddleware, minimum_size=4096)

    if host not in WILDCARD_BINDS:
        app.add_middleware(_NamedHostsOnly, names=LOOPBACK_NAMES | {host.lower()})

    app.include_router(health.router)
    app.include_router(activities.router)
    app.include_router(overview.router)
    app.include_router(records.router)
    app.include_router(athlete.router)
    app.include_router(trends.router)
    app.include_router(distributions.router)
    app.include_router(fitness.router)
    app.include_router(training.router)
    app.include_router(predictions.router)
    app.include_router(progression.router)
    app.include_router(routes.router)
    app.include_router(territory.router)
    app.include_router(basemap.router)
    app.include_router(plans.router)
    app.include_router(athlete_log.router)
    app.include_router(efforts.router)
    app.include_router(track_lanes.router)
    if planner is not None:
        # Imported here: the planner's tools import ``plan.context``, which
        # imports this package, so a module-level import is a cycle.
        from activity_analysis.api.routers import planner as planner_routes

        app.state.planner = planner
        app.include_router(planner_routes.router)

    @app.exception_handler(duckdb.Error)
    async def stale_store(request: Request, exc: Exception) -> JSONResponse:
        """A store the running code cannot read is a 503, not a 500.

        The API inherits the store's staleness policy rather than inventing
        one. ``store/db.py`` already decides, per view, whether a column
        missing from the stored Parquet reads as null or raises, and its
        message already names the ``ingest --force`` or ``recompute`` that
        fixes it. All this adds is a status code saying the server is fine and
        its data is not.
        """
        return JSONResponse(status_code=503, content={"detail": str(exc)})

    @app.exception_handler(CorruptGenerationPointer)
    async def corrupt_pointer(request: Request, exc: Exception) -> JSONResponse:
        """A pointer naming no generation is the store's fault, as above."""
        return JSONResponse(status_code=503, content={"detail": str(exc)})

    if frontend is not None:
        app.mount("/", SinglePageApp(directory=frontend, html=True), name="frontend")

    return app
