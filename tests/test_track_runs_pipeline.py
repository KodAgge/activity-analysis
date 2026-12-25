"""Track runs end to end: what `recompute` feeds the pass, and what it stores.

The geometry is tested in `tests/test_track_runs.py`. Here the committed
fixtures are four road runs and one real track session, and the rest are
synthetic streams stored beside them the way `ingest` would have, at a track
of their own.
"""

from __future__ import annotations

import shutil
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from activity_analysis import corrections
from activity_analysis.analysis.pipeline import recompute
from activity_analysis.config import ANALYSIS_VERSION, Paths
from activity_analysis.ingest.pipeline import ingest
from activity_analysis.models import STREAM_SCHEMA
from activity_analysis.store import db
from activity_analysis.store.writer import (
    read_activities,
    read_activity_metrics,
    read_route_runs,
    read_track_runs,
    read_tracks,
    upsert_activities,
    write_streams,
)
from tests.stadium_traces import START, Points, path_m, polyline, stadium, to_degrees

SESSION = "aaaaaaaaaaaaaaa1"
FRAGMENT = "aaaaaaaaaaaaaaa2"
TREADMILL = "aaaaaaaaaaaaaaa3"
NO_GPS = "aaaaaaaaaaaaaaa4"
WALK = "aaaaaaaaaaaaaaa5"

#: When the committed track session, run-2026-08-25.fit, started.
FIXTURE_SESSION_START = pd.Timestamp("2026-08-25T15:41:23Z")


def _store_run(
    paths: Paths,
    activity_id: str,
    points: Points,
    *,
    day: int,
    sub_sport: str = "generic",
    gps: bool = True,
    speed: float = 4.0,
) -> None:
    """One stored activity whose stream follows ``points``, one a second."""
    n = len(points)
    start = START + pd.Timedelta(days=day)
    distance = path_m(points) * 1.024
    row = read_activities(paths).iloc[[0]].copy()
    row["activity_id"] = activity_id
    row["start_time_utc"] = start
    row["sub_sport"] = sub_sport
    row["distance_m"] = float(distance[-1])
    row["elapsed_time_s"] = row["moving_time_s"] = row["timer_time_s"] = float(n - 1)
    upsert_activities(paths, row)

    lat, lon = to_degrees(points)
    stream = pd.DataFrame(
        {
            "activity_id": activity_id,
            "t_s": np.arange(n, dtype=float),
            "timestamp_utc": start + pd.to_timedelta(np.arange(n), unit="s"),
            "lat_deg": lat if gps else np.nan,
            "lon_deg": lon if gps else np.nan,
            "distance_m": distance,
            "speed_mps": speed * 1.024,
            "hr_bpm": 150.0,
            "cadence_spm": 170.0,
            "moving": True,
        }
    ).reindex(columns=STREAM_SCHEMA.names)
    write_streams(paths, activity_id, stream)


WAY_IN = polyline([(1500.0, 0.0), (79.0, 0.0)])


@pytest.fixture
def store(tmp_path: Path, all_fit_fixtures: list[Path]) -> Paths:
    paths = Paths(root=tmp_path)
    source = tmp_path / "dump"
    source.mkdir()
    for fixture in all_fit_fixtures:
        shutil.copy(fixture, source / fixture.name)
    ingest(paths, source, athlete_id="tester")
    _store_run(paths, SESSION, np.concatenate([WAY_IN, stadium(6.1), WAY_IN[::-1]]), day=0)
    _store_run(paths, FRAGMENT, stadium(1.3), day=-1)
    _store_run(paths, TREADMILL, stadium(6.1), day=1, sub_sport="treadmill")
    _store_run(paths, NO_GPS, stadium(6.1), day=2, gps=False)
    _store_run(paths, WALK, stadium(3.1, speed=1.5), day=3, speed=1.5)
    return paths


def _surfaces(paths: Paths) -> dict[str, str | None]:
    metrics = read_activity_metrics(paths)
    return dict(zip(metrics["activity_id"], metrics["surface"], strict=True))


def _fixture_session(paths: Paths) -> str:
    activities = read_activities(paths)
    (found,) = activities.loc[activities["start_time_utc"] == FIXTURE_SESSION_START, "activity_id"]
    return str(found)


def test_every_run_gets_its_surface(store: Paths) -> None:
    synthetic = {SESSION, FRAGMENT, TREADMILL, NO_GPS, WALK}
    real_session = _fixture_session(store)
    roads = set(read_activities(store)["activity_id"]) - synthetic - {real_session}
    assert len(roads) == 4

    result = recompute(store)

    assert not result.errors
    assert result.track_runs == 3
    assert _surfaces(store) == {
        real_session: "track",
        SESSION: "track",
        FRAGMENT: "track",
        TREADMILL: "treadmill",
        NO_GPS: "road",
        **dict.fromkeys(roads, "road"),
    }


def test_the_track_and_its_runs_are_stored(store: Paths) -> None:
    recompute(store)

    stored = read_tracks(store).set_index("track_id", drop=False)
    assert set(stored.index) == {SESSION, _fixture_session(store)}
    track = stored.loc[SESSION]
    assert track["bearing_deg"] == pytest.approx(90.0, abs=1.0)

    runs = read_track_runs(store)
    assert runs["start_time_utc"].is_monotonic_increasing
    assert (runs["analysis_version"] == ANALYSIS_VERSION).all()
    # The fragment's day is before the session's, which found the track.
    assert list(runs.loc[runs["track_id"] == SESSION, "activity_id"]) == [FRAGMENT, SESSION]
    session = runs.set_index("activity_id").loc[SESSION]
    assert session["oval_laps"] == 5
    assert session["watch_over_ring"] == pytest.approx(1.024, abs=0.003)
    assert 0.4 < session["on_track_share"] < 0.6

    con = db.connect(store)
    assert con.sql("select count(*) from tracks").fetchone() == (2,)
    assert con.sql("select count(*) from track_runs where ring_radius_m is null").fetchone() == (1,)


def test_the_committed_track_session_is_found(store: Paths) -> None:
    """A real session, 72% of it on the oval, with roads at either end."""
    recompute(store)
    row = read_track_runs(store).set_index("activity_id").loc[_fixture_session(store)]
    assert row["oval_laps"] == 14
    assert row["on_track_share"] == pytest.approx(0.72, abs=0.01)
    assert 1.01 < row["watch_over_ring"] < 1.04


def test_a_walk_on_the_track_is_not_a_track_run(store: Paths) -> None:
    result = recompute(store)
    assert result.reclassified == 1
    assert WALK not in _surfaces(store)
    assert WALK not in set(read_track_runs(store)["activity_id"])


def test_a_corrected_run_keeps_the_distance_the_watch_recorded(store: Paths) -> None:
    recompute(store)
    before = read_track_runs(store).set_index("activity_id").loc[SESSION]
    metrics = read_activity_metrics(store).set_index("activity_id")
    recorded = float(metrics.loc[SESSION, "distance_m"])

    given = corrections.Corrections().with_distance(
        SESSION, recorded * 0.9, now=datetime(2026, 6, 1, tzinfo=UTC)
    )
    corrections.write(store, given)
    result = recompute(store)

    assert result.distance_corrections == 1
    metrics = read_activity_metrics(store).set_index("activity_id")
    assert metrics.loc[SESSION, "distance_m"] == pytest.approx(recorded * 0.9)
    after = read_track_runs(store).set_index("activity_id").loc[SESSION]
    for column in ("on_track_recorded_m", "on_track_share", "watch_over_ring"):
        assert after[column] == pytest.approx(before[column])


def test_a_failing_track_pass_leaves_the_surface_unknown(
    store: Paths, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(*_: object, **__: object) -> None:
        raise RuntimeError("boom")

    monkeypatch.setattr("activity_analysis.analysis.pipeline.track_tables", broken)
    result = recompute(store)

    assert ("track_runs", "RuntimeError: boom") in result.errors
    assert read_tracks(store).empty
    assert read_track_runs(store).empty
    surfaces = _surfaces(store)
    assert len(surfaces) == 9
    assert pd.isna(list(surfaces.values())).all()


def test_the_views_exist_on_a_store_never_recomputed(tmp_path: Path) -> None:
    con = db.connect(Paths(root=tmp_path))
    for view in ("tracks", "track_runs"):
        assert con.sql(f"select count(*) from {view}").fetchone() == (0,)


def test_track_sessions_are_no_route_and_a_road_run_past_the_track_is_one(store: Paths) -> None:
    """Three sessions with the same way in, and three road runs along the track's straight."""
    past = polyline([(-1500.0, 40.0), (1500.0, 40.0), (1500.0, 900.0)])
    for index in range(3):
        day = 10 + index
        _store_run(
            store, f"e{index}", np.concatenate([WAY_IN, stadium(6.1), WAY_IN[::-1]]), day=day
        )
        _store_run(store, f"f{index}", past, day=day + 10)

    assert not recompute(store).errors

    surfaces = _surfaces(store)
    assert {surfaces[f"e{i}"] for i in range(3)} == {"track"}
    assert {surfaces[f"f{i}"] for i in range(3)} == {"road"}
    assert set(read_route_runs(store)["activity_id"]) == {"f0", "f1", "f2"}
