"""The predictions endpoint.

The two prediction VDOTs are stored per run on `fitness_series` at
recompute and inverted to times when asked, since times are never stored.
Everything that enters them is read from the derived layer under the same
eligibility rule as `records`, and the maths lives in
`analysis.fitness.race_predictions`, which `tests/test_fitness.py` tests on
synthetic VDOTs with known answers. This file tests the queries
that feed it and the response shape.
"""

from __future__ import annotations

from datetime import date

import duckdb
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from activity_analysis.analysis.fitness import (
    PREDICTION_WINDOW_DAYS,
    race_predictions,
    time_for_vdot,
)
from activity_analysis.api import queries
from activity_analysis.api.models import Predictions, RaceModel
from activity_analysis.api.routers.predictions import (
    prediction_history,
    prediction_scorecard,
    predictions,
)

#: ``race_day`` on a store with no run to predict from.
NO_RACE_DAY = {
    "run": None,
    "max_distance_m": 10_000.0,
    "races": 0,
    "races_needed": 10,
    "times": [],
}


@pytest.fixture
def store() -> duckdb.DuckDBPyConnection:
    con = duckdb.connect()
    con.execute(
        """
        CREATE TABLE activities (
            activity_id VARCHAR, sport VARCHAR, start_time_utc TIMESTAMPTZ, utc_offset_s INTEGER,
            recorded_distance_m DOUBLE
        );
        CREATE TABLE activity_metrics (activity_id VARCHAR, is_indoor BOOLEAN, surface VARCHAR);
        CREATE TABLE best_efforts (
            activity_id VARCHAR,
            distance_key VARCHAR,
            distance_m DOUBLE,
            elapsed_time_s DOUBLE,
            contains_jump BOOLEAN,
            distance_trusted BOOLEAN
        );
        CREATE TABLE fitness_series (
            activity_id VARCHAR,
            start_time_utc TIMESTAMPTZ,
            best_efforts_vdot DOUBLE,
            ordinary_runs_vdot DOUBLE,
            best_efforts_low_vdot DOUBLE,
            best_efforts_high_vdot DOUBLE,
            race_day_vdot DOUBLE,
            race_day_distance_key VARCHAR,
            race_day_from DATE,
            race_day_until DATE,
            race_day_low_vdot DOUBLE,
            race_day_high_vdot DOUBLE
        );
        CREATE TABLE race_scorecard (
            activity_id VARCHAR,
            start_time_utc TIMESTAMPTZ,
            distance_m DOUBLE,
            elapsed_time_s DOUBLE,
            result_vdot DOUBLE,
            predicted_vdot DOUBLE,
            from_best_run BOOLEAN,
            has_much_faster_part BOOLEAN
        );
        """
    )
    return con


def _run(
    con: duckdb.DuckDBPyConnection,
    activity_id: str,
    started: str,
    *,
    indoor: bool | None = False,
    sport: str = "running",
) -> None:
    con.execute(
        "INSERT INTO activities VALUES (?, ?, ?::TIMESTAMPTZ, 3600, NULL)",
        [activity_id, sport, started],
    )
    con.execute("INSERT INTO activity_metrics VALUES (?, ?, 'road')", [activity_id, indoor])


def _effort(
    con: duckdb.DuckDBPyConnection,
    activity_id: str,
    key: str,
    metres: float,
    seconds: float,
    *,
    jump: bool | None = False,
) -> None:
    # Trusted exactly when the flag alone says so, the rule before the speed check.
    trusted = None if jump is None else not jump
    con.execute(
        "INSERT INTO best_efforts VALUES (?, ?, ?, ?, ?, ?)",
        [activity_id, key, metres, seconds, jump, trusted],
    )


def test_the_window_ends_at_the_most_recent_run(store: duckdb.DuckDBPyConnection) -> None:
    """Anchored on the history rather than on today, so the answer is a
    function of the store alone and an athlete who stopped running still
    sees the prediction their last block of training supports."""
    _run(store, "old", "2025-01-01 10:00:00+00")
    _run(store, "recent", "2026-01-01 10:00:00+00")
    _run(store, "latest", "2026-02-01 10:00:00+00")
    _effort(store, "old", "5k", 5000.0, 1300.0)
    _effort(store, "recent", "5k", 5000.0, 1400.0)
    _effort(store, "latest", "1k", 1000.0, 250.0)
    rows = queries.recent_eligible_efforts(store.cursor(), window_days=PREDICTION_WINDOW_DAYS)
    assert {(row["distance_key"], row["elapsed_time_s"]) for row in rows} == {
        ("5k", 1400.0),
        ("1k", 250.0),
    }


def test_only_the_best_eligible_effort_per_distance_is_kept(
    store: duckdb.DuckDBPyConnection,
) -> None:
    _run(store, "a", "2026-01-01 10:00:00+00")
    _run(store, "b", "2026-01-10 10:00:00+00")
    _run(store, "treadmill", "2026-01-20 10:00:00+00", indoor=True)
    _run(store, "unknown", "2026-01-21 10:00:00+00", indoor=None)
    _effort(store, "a", "5k", 5000.0, 1500.0)
    _effort(store, "b", "5k", 5000.0, 1450.0)
    _effort(store, "b", "5k", 5000.0, 1200.0, jump=True)
    _effort(store, "b", "1k", 1000.0, 260.0, jump=None)
    _effort(store, "treadmill", "5k", 5000.0, 1100.0)
    _effort(store, "unknown", "5k", 5000.0, 1000.0)
    rows = queries.recent_eligible_efforts(store.cursor(), window_days=PREDICTION_WINDOW_DAYS)
    assert [(row["distance_key"], row["elapsed_time_s"]) for row in rows] == [("5k", 1450.0)]


def test_an_effort_is_dated_by_the_newest_at_its_distance(
    store: duckdb.DuckDBPyConnection,
) -> None:
    _run(store, "best", "2026-01-01 10:00:00+00")
    _run(store, "slower", "2026-02-10 10:00:00+00")
    _run(store, "treadmill", "2026-02-20 10:00:00+00", indoor=True)
    _effort(store, "best", "5k", 5000.0, 1400.0)
    _effort(store, "slower", "5k", 5000.0, 1500.0)
    _effort(store, "treadmill", "5k", 5000.0, 1450.0)
    [row] = queries.recent_eligible_efforts(store.cursor(), window_days=PREDICTION_WINDOW_DAYS)
    assert row["elapsed_time_s"] == 1400.0
    assert row["newest_local_date"] == date(2026, 2, 10)


def test_only_the_model_set_distances_reach_the_race_models(
    store: duckdb.DuckDBPyConnection,
) -> None:
    """A distance on the records ladder but outside `VDOT_DISTANCES_M` is not
    an input to a prediction.

    `race_predictions` anchors on the highest-VDOT effort it is handed, so
    letting every extracted distance through would make adding a rung to the
    ladder move every predicted time.
    The 2 km here is by far the strongest performance, so it would take the
    anchor if it reached the models.
    """
    _run(store, "a", "2026-01-01 10:00:00+00")
    _effort(store, "a", "2k", 2000.0, 300.0)
    _effort(store, "a", "10mi", 16093.44, 4000.0)
    _effort(store, "a", "5k", 5000.0, 1450.0)
    _effort(store, "a", "10k", 10000.0, 3000.0)
    rows = queries.recent_eligible_efforts(store.cursor(), window_days=PREDICTION_WINDOW_DAYS)
    assert [row["distance_key"] for row in rows] == ["5k", "10k"]


def test_a_non_running_activity_does_not_anchor_the_window(
    store: duckdb.DuckDBPyConnection,
) -> None:
    _run(store, "run", "2026-01-01 10:00:00+00")
    _run(store, "ride", "2026-09-01 10:00:00+00", sport="cycling")
    _effort(store, "run", "5k", 5000.0, 1500.0)
    rows = queries.recent_eligible_efforts(store.cursor(), window_days=PREDICTION_WINDOW_DAYS)
    assert len(rows) == 1


def test_the_newest_row_with_either_vdot_is_read(store: duckdb.DuckDBPyConnection) -> None:
    store.execute(
        """
        INSERT INTO fitness_series
            (activity_id, start_time_utc, best_efforts_vdot, ordinary_runs_vdot,
             best_efforts_low_vdot, best_efforts_high_vdot)
        VALUES
            ('a', '2026-01-01 10:00:00+00', 40.0, 38.0, 36.0, 43.0),
            ('b', '2026-02-01 10:00:00+00', NULL, 41.0, NULL, NULL),
            ('c', '2026-03-01 10:00:00+00', NULL, NULL, NULL, NULL)
        """
    )
    assert queries.latest_prediction_vdots(store.cursor()) == (None, 41.0, None, None)


def test_nothing_in_the_store_is_no_vdot(store: duckdb.DuckDBPyConnection) -> None:
    assert queries.recent_eligible_efforts(store.cursor(), window_days=90) == []
    assert queries.latest_prediction_vdots(store.cursor()) == (None, None, None, None)


def test_the_response_validates_with_a_band_on_the_ordinary_run_model(
    store: duckdb.DuckDBPyConnection,
) -> None:
    """End to end through the response model, whose validator refuses an
    ordinary_runs prediction without a band."""
    store.execute(
        """
        INSERT INTO fitness_series
            (activity_id, start_time_utc, best_efforts_vdot, ordinary_runs_vdot,
             best_efforts_low_vdot, best_efforts_high_vdot)
        VALUES ('a', '2026-01-01 10:00:00+00', 45.0, 40.0, NULL, NULL)
        """
    )
    body = Predictions.model_validate(
        race_predictions(*queries.latest_prediction_vdots(store.cursor()))
    )
    assert body.insufficient_data is False
    assert body.reason is None
    for item in body.items:
        by_model = {m.model: m for m in item.models}
        assert set(by_model) == {"best_efforts", "ordinary_runs"}
        assert by_model["ordinary_runs"].low_s is not None
        assert by_model["ordinary_runs"].high_s is not None
        assert by_model["best_efforts"].low_s is None
        assert by_model["best_efforts"].high_s is None


def test_a_stored_band_reaches_the_best_efforts_model(store: duckdb.DuckDBPyConnection) -> None:
    """The newest row's band edges are inverted at each distance, the higher
    VDOT giving the faster time, around the prediction they were measured on."""
    store.execute(
        """
        INSERT INTO fitness_series
            (activity_id, start_time_utc, best_efforts_vdot, ordinary_runs_vdot,
             best_efforts_low_vdot, best_efforts_high_vdot)
        VALUES ('a', '2026-01-01 10:00:00+00', 45.0, 40.0, 41.0, 48.0)
        """
    )
    body = Predictions.model_validate(
        race_predictions(*queries.latest_prediction_vdots(store.cursor()))
    )
    for item in body.items:
        best = next(m for m in item.models if m.model == "best_efforts")
        assert best.low_s == pytest.approx(time_for_vdot(item.distance_m, 48.0))
        assert best.high_s == pytest.approx(time_for_vdot(item.distance_m, 41.0))
        assert best.low_s is not None and best.high_s is not None
        assert best.low_s < best.predicted_time_s < best.high_s


def test_history_inverts_the_band_on_each_point(store: duckdb.DuckDBPyConnection) -> None:
    """Each point carries its own row's band, and a row without one carries none."""
    _run(store, "a", "2026-01-01 10:00:00+00")
    _run(store, "b", "2026-01-08 10:00:00+00")
    store.execute(
        """
        INSERT INTO fitness_series
            (activity_id, start_time_utc, best_efforts_vdot, ordinary_runs_vdot,
             best_efforts_low_vdot, best_efforts_high_vdot)
        VALUES
            ('a', '2026-01-01 10:00:00+00', 45.0, NULL, 41.0, 48.0),
            ('b', '2026-01-08 10:00:00+00', 46.0, NULL, NULL, NULL)
        """
    )
    body = prediction_history(store.cursor(), date(2026, 1, 9), 10_000.0)
    first, second = body.points
    assert first.best_efforts_low_s == pytest.approx(time_for_vdot(10_000.0, 48.0))
    assert first.best_efforts_high_s == pytest.approx(time_for_vdot(10_000.0, 41.0))
    assert second.best_efforts_low_s is None
    assert second.best_efforts_high_s is None


def test_the_race_day_time_names_its_run_and_says_when_the_track_was_not_measured(
    store: duckdb.DuckDBPyConnection,
) -> None:
    """The best run is a track run at the watch's own distance; the 15 km, out
    of its reach, is the series'. After its 90 days the slower, newer run is
    the number with nothing recorded since, and after that run's 90 days only
    the series is left."""
    _run(store, "track", "2026-01-01 10:00:00+00")
    _run(store, "newest", "2026-01-08 10:00:00+00")
    store.execute("UPDATE activity_metrics SET surface = 'track' WHERE activity_id = 'track'")
    _effort(store, "track", "1k", 1000.0, 240.0)
    _effort(store, "track", "5k", 5000.0, 1300.0)
    _effort(store, "newest", "5k", 5000.0, 1360.0)
    store.execute(
        """
        INSERT INTO fitness_series VALUES
            ('track', '2026-01-01 10:00:00+00', 41.0, 40.0, NULL, NULL,
             45.0, '5k', '2026-01-01', '2026-03-31', NULL, NULL),
            ('newest', '2026-01-08 10:00:00+00', 42.0, 40.0, NULL, NULL,
             43.0, '5k', '2026-04-01', '2026-04-07', NULL, NULL)
        """
    )
    last_day = date(2026, 3, 31)  # 1 January is the first of the 90 days ending here.
    served = predictions(store.cursor(), last_day).race_day
    assert served.run is not None
    assert (served.run.activity_id, served.run.elapsed_time_s) == ("track", 1300.0)
    assert served.run.is_uncorrected_track is True
    by_distance = {t.distance_m: t for t in served.times}
    assert by_distance[10_000.0].predicted_time_s == pytest.approx(time_for_vdot(10_000.0, 45.0))
    assert by_distance[15_000.0].predicted_time_s == pytest.approx(time_for_vdot(15_000.0, 42.0))
    # The Plan view reads the same number off the history at its goal distance.
    [at_goal] = prediction_history(store.cursor(), last_day, 10_000.0).race_day.times
    assert at_goal == by_distance[10_000.0]

    next_best = prediction_history(store.cursor(), date(2026, 4, 1), 10_000.0).race_day
    assert next_best.run is not None
    assert (next_best.run.activity_id, next_best.run.elapsed_time_s) == ("newest", 1360.0)
    assert next_best.times[0].predicted_time_s == pytest.approx(time_for_vdot(10_000.0, 43.0))

    empty = predictions(store.cursor(), date(2026, 4, 8)).race_day
    assert empty.run is None
    assert empty.times == [t for t in served.times if t.distance_m > 10_000.0]


def test_the_scorecard_serves_every_race_newest_first_and_counts_what_a_range_can_use(
    store: duckdb.DuckDBPyConnection,
) -> None:
    for day, name in enumerate(("first", "scored", "long", "unmeasured"), start=1):
        _run(store, name, f"2026-01-0{day} 10:00:00+00")
    store.execute(
        """
        INSERT INTO race_scorecard VALUES
            ('first', '2026-01-01 10:00:00+00', 5000, 1500, 40, NULL, TRUE, FALSE),
            ('scored', '2026-01-02 10:00:00+00', 5000, 1490, 41, 40, TRUE, FALSE),
            ('long', '2026-01-03 10:00:00+00', 12000, 3900, 41, 40, FALSE, FALSE),
            ('unmeasured', '2026-01-04 10:00:00+00', NULL, NULL, NULL, NULL, NULL, TRUE)
        """
    )
    races = prediction_scorecard(store.cursor()).races
    assert [r.activity_id for r in races] == ["unmeasured", "long", "scored", "first"]
    assert races[0].result_s is None
    assert [r.has_much_faster_part for r in races] == [True, False, False, False]
    assert races[1].predicted_time_s == pytest.approx(time_for_vdot(12_000.0, 40.0))
    assert races[2].result_s == 1490
    assert races[3].predicted_time_s is None
    assert predictions(store.cursor(), date(2026, 1, 5)).race_day.races == 1


def test_the_endpoint_answers_on_the_ingested_store(api_client: TestClient) -> None:
    body = api_client.get("/api/predictions").json()
    assert isinstance(body["insufficient_data"], bool)
    assert body["insufficient_data"] == (body["reason"] is not None)
    for item in body["items"]:
        assert item["distance_m"] >= 1000.0
        for model in item["models"]:
            assert model["predicted_time_s"] > 0
            if model["source"] == "ordinary_runs":
                assert model["low_s"] < model["predicted_time_s"] < model["high_s"]


def test_the_endpoint_says_insufficient_data_on_an_empty_store(
    empty_api_client: TestClient,
) -> None:
    body = empty_api_client.get("/api/predictions").json()
    assert body == {
        "items": [],
        "insufficient_data": True,
        "reason": body["reason"],
        "race_day": NO_RACE_DAY,
    }
    assert "eligible best effort" in body["reason"]


def _history(client: TestClient, distance_m: float) -> dict:
    response = client.get("/api/predictions/history", params={"distance_m": distance_m})
    assert response.status_code == 200, response.text
    return response.json()


def test_history_inverts_each_row_at_the_requested_distance(api_client: TestClient) -> None:
    body = _history(api_client, 7500)
    assert body["distance_m"] == 7500
    points = body["points"]
    assert points
    assert [p["start_time_utc"] for p in points] == sorted(p["start_time_utc"] for p in points)
    for p in points:
        assert p["best_efforts_vdot"] is not None or p["ordinary_runs_s"] is not None
        if p["best_efforts_vdot"] is None:
            assert p["best_efforts_s"] is None
        else:
            assert p["best_efforts_s"] == pytest.approx(
                time_for_vdot(7500.0, p["best_efforts_vdot"])
            )
        if p["ordinary_runs_s"] is not None:
            assert p["ordinary_runs_low_s"] < p["ordinary_runs_s"] < p["ordinary_runs_high_s"]
        else:
            assert p["ordinary_runs_low_s"] is None
            assert p["ordinary_runs_high_s"] is None


def test_history_last_point_matches_api_predictions(api_client: TestClient) -> None:
    last = _history(api_client, 5000)["points"][-1]
    item = next(
        i for i in api_client.get("/api/predictions").json()["items"] if i["distance_m"] == 5000
    )
    by_model = {m["model"]: m for m in item["models"]}
    if "best_efforts" in by_model:
        best = by_model["best_efforts"]
        assert last["best_efforts_s"] == pytest.approx(best["predicted_time_s"])
        for edge in ("low_s", "high_s"):
            assert last[f"best_efforts_{edge}"] == pytest.approx(best[edge])
    if "ordinary_runs" in by_model:
        ordinary = by_model["ordinary_runs"]
        assert last["ordinary_runs_s"] == pytest.approx(ordinary["predicted_time_s"])
        assert last["ordinary_runs_low_s"] == pytest.approx(ordinary["low_s"])
        assert last["ordinary_runs_high_s"] == pytest.approx(ordinary["high_s"])


def test_history_carries_each_runs_own_offset(api_client: TestClient) -> None:
    """A point is dated by its own run's offset, so a view needs no other source."""
    offsets = {
        i["activity_id"]: i["utc_offset_s"]
        for i in api_client.get("/api/activities").json()["items"]
    }
    points = _history(api_client, 5000)["points"]
    assert points
    for p in points:
        assert p["utc_offset_s"] == offsets[p["activity_id"]]


def test_history_refuses_under_1_km(api_client: TestClient) -> None:
    assert api_client.get("/api/predictions/history", params={"distance_m": 400}).status_code == 422


def test_history_refuses_over_100_km(api_client: TestClient) -> None:
    response = api_client.get("/api/predictions/history", params={"distance_m": 100_001})
    assert response.status_code == 422


def test_history_accepts_100_km(api_client: TestClient) -> None:
    assert (
        api_client.get("/api/predictions/history", params={"distance_m": 100_000}).status_code
        == 200
    )


def test_history_on_an_empty_store_has_no_points(empty_api_client: TestClient) -> None:
    assert _history(empty_api_client, 5000) == {
        "distance_m": 5000,
        "points": [],
        "race_day": NO_RACE_DAY,
    }


def test_an_ordinary_run_model_requires_its_band() -> None:
    """A prediction from ordinary running is about 5% wide on a 5 km and is
    misleading without its band, so the band is not optional for that
    source."""
    with pytest.raises(ValidationError):
        RaceModel(
            model="ordinary_runs",
            predicted_time_s=1500.0,
            low_s=None,
            high_s=None,
            source="ordinary_runs",
        )
