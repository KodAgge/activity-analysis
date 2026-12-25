"""A track run's lanes end to end: saved by the app or the command, applied by `recompute`.

Over the committed fixtures, one of which is a real track session with recorded
laps and roads at either end. The geometry is tested in
`tests/test_track_lanes.py`.
"""

from __future__ import annotations

import json
import os
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from activity_analysis import corrections, corrections_cli
from activity_analysis.analysis.pipeline import derived_is_behind, recompute
from activity_analysis.api.main import create_app
from activity_analysis.cli import app
from activity_analysis.config import Paths
from activity_analysis.corrections import Corrections, Lanes
from activity_analysis.store.db import connect
from activity_analysis.store.generations import generation_started
from activity_analysis.store.writer import (
    read_activities,
    read_activity_metrics,
    read_best_efforts,
    read_derived_stream,
    read_distance_corrections,
    read_lap_corrections,
    read_track_runs,
    write_best_efforts,
)

runner = CliRunner()

#: The day of the committed track session, the only run on it.
SESSION_DAY = "2026-08-25"
ROAD_DAY = "2026-08-28"
NOW = datetime(2026, 9, 1, 12, 0, tzinfo=UTC)


@pytest.fixture
def client(ingested_store: Paths) -> Iterator[TestClient]:
    with TestClient(create_app(ingested_store), base_url="http://localhost") as test_client:
        yield test_client


def _run_on(paths: Paths, day: str) -> str:
    stored = read_activities(paths)
    return str(
        stored.loc[stored["start_time_utc"].dt.strftime("%Y-%m-%d") == day, "activity_id"].item()
    )


def _correct(paths: Paths, *args: str):
    return runner.invoke(app, ["correct", *args, "--root", str(paths.root)])


def _give(paths: Paths, activity_id: str, rep_lane: float, rest_lane: float = 7.5) -> None:
    lanes = Lanes(rep_lane=rep_lane, rest_lane=rest_lane)
    corrections.update(paths, lambda held: held.with_lanes(activity_id, lanes, now=NOW))


def _laps(paths: Paths, activity_id: str, view: str = "laps") -> pd.DataFrame:
    with connect(paths) as con:
        return con.execute(
            f"SELECT * FROM {view} WHERE activity_id = ? ORDER BY lap_index", [activity_id]
        ).df()


def _summary(paths: Paths, activity_id: str) -> dict[str, object]:
    with connect(paths) as con:
        frame = con.execute(
            "SELECT * FROM activities WHERE activity_id = ?", [activity_id]
        ).to_arrow_table()
    row: dict[str, object] = frame.to_pylist()[0]
    return row


def test_lanes_correct_the_track_and_leave_the_road_as_recorded(ingested_store: Paths) -> None:
    paths = ingested_store
    session = _run_on(paths, SESSION_DAY)
    grid_before = read_derived_stream(paths, session)
    laps_before = _laps(paths, session)
    efforts_before = read_best_efforts(paths)
    on_track = read_track_runs(paths).set_index("activity_id").loc[session]

    _give(paths, session, 1)
    result = recompute(paths)
    assert not result.errors
    assert (result.lane_corrections, result.distance_corrections) == (1, 0)

    (row,) = read_distance_corrections(paths).to_dict("records")
    assert (row["rep_lane"], row["rest_lane"]) == (1.0, 7.5)
    assert np.isnan(row["official_distance_m"])
    # The watch read 436 m a lap here, so lane 1 takes metres away.
    assert 0.9 < row["scale"] < 1.0

    # The grid and the activity lost the same metres, all of them on the track.
    grid = read_derived_stream(paths, session)
    lost = float((grid_before["distance_m"] - grid["distance_m"]).iloc[-1])
    assert row["recorded_distance_m"] - row["lane_distance_m"] == pytest.approx(lost)
    assert 0 < lost < 0.1 * on_track["on_track_recorded_m"]
    summary = _summary(paths, session)
    assert summary["distance_m"] == pytest.approx(row["lane_distance_m"])
    assert summary["recorded_distance_m"] == pytest.approx(row["recorded_distance_m"])
    assert (summary["rep_lane"], summary["rest_lane"]) == (1.0, 7.5)

    # A lap on the road keeps the device's distance exactly, a rep on the
    # track is shorter by what the watch read long.
    laps, recorded = _laps(paths, session), _laps(paths, session, "canonical_laps")
    assert len(read_lap_corrections(paths)) == len(laps)
    assert laps["distance_m"].iloc[0] == recorded["distance_m"].iloc[0]
    rep = laps["distance_m"].iloc[2] / recorded["distance_m"].iloc[2]
    assert 0.9 < rep < 0.95
    # Its pace is scaled as its distance is, a lap with a stop's too.
    assert (laps["moving_time_s"] < laps["elapsed_time_s"]).any()
    assert (laps["avg_speed_mps"] / laps_before["avg_speed_mps"]).tolist() == pytest.approx(
        (laps["distance_m"] / recorded["distance_m"]).tolist()
    )
    assert laps["distance_m"].sum() == pytest.approx(summary["distance_m"], rel=2e-3)

    # The run's best efforts are slower, and no other run's changed.
    efforts = read_best_efforts(paths)
    key = ["activity_id", "distance_key"]
    paired = efforts_before.merge(efforts, on=key, suffixes=("_before", ""))
    slower = paired["elapsed_time_s"] > paired["elapsed_time_s_before"]
    assert slower[paired["activity_id"] == session].all()
    others = paired["activity_id"] != session
    assert (
        paired.loc[others, "elapsed_time_s"] == paired.loc[others, "elapsed_time_s_before"]
    ).all()

    # The track tables go on saying what the watch recorded, and the run is
    # still told to be on a track.
    after = read_track_runs(paths).set_index("activity_id").loc[session]
    pd.testing.assert_series_equal(after, on_track)
    metrics = read_activity_metrics(paths).set_index("activity_id")
    assert metrics.loc[session, "surface"] == "track"


def test_removing_the_lanes_gives_back_the_watchs_distance(ingested_store: Paths) -> None:
    paths = ingested_store
    session = _run_on(paths, SESSION_DAY)
    tables = {
        table.name: table.read_bytes()
        for table in [*paths.derived.glob("*.parquet"), *paths.derived_streams_dir.glob("*")]
    }
    _give(paths, session, 1)
    recompute(paths)
    # A second recompute reads the lanes from the file again.
    first = read_derived_stream(paths, session)
    recompute(paths)
    pd.testing.assert_frame_equal(read_derived_stream(paths, session), first)

    corrections.update(paths, lambda held: held.without_lanes(session))
    recompute(paths)
    assert tables == {
        table.name: table.read_bytes()
        for table in [*paths.derived.glob("*.parquet"), *paths.derived_streams_dir.glob("*")]
    }


def test_an_official_distance_wins_over_the_lanes(ingested_store: Paths) -> None:
    paths = ingested_store
    session = _run_on(paths, SESSION_DAY)
    _give(paths, session, 1)
    corrections.update(paths, lambda held: held.with_distance(session, 9000.0, now=NOW))
    result = recompute(paths)

    assert not result.errors
    assert (result.lane_corrections, result.distance_corrections) == (0, 1)
    assert _summary(paths, session)["distance_m"] == 9000.0
    assert _summary(paths, session)["rep_lane"] is None
    assert read_lap_corrections(paths).empty


def test_lanes_on_a_run_that_is_not_on_a_track_are_reported(ingested_store: Paths) -> None:
    paths = ingested_store
    road = _run_on(paths, ROAD_DAY)
    _give(paths, road, 1)
    _give(paths, "feedfeedfeedfeed", 1)  # and on one that is not in the store, ignored
    result = recompute(paths)
    assert result.errors == [(road, "lanes not applied: not a track run")]
    assert read_distance_corrections(paths).empty
    assert result.activities == 5


def test_lanes_that_cannot_be_applied_leave_the_run_as_recorded(
    ingested_store: Paths, monkeypatch: pytest.MonkeyPatch
) -> None:
    paths = ingested_store
    session = _run_on(paths, SESSION_DAY)
    before = read_derived_stream(paths, session)
    _give(paths, session, 1)

    # The watch's error grown past what any lane explains.
    monkeypatch.setattr("activity_analysis.analysis.track_lanes.MAX_CHANGE", 0.01)
    result = recompute(paths)
    ((activity_id, message),) = result.errors
    assert activity_id == session
    assert message.startswith("lanes not applied: lane 1 for the reps and 7.5 for the rest")
    monkeypatch.undo()
    pd.testing.assert_frame_equal(read_derived_stream(paths, session), before)

    # A run already at the edge of a walk, which the lanes would push over.
    monkeypatch.setattr(
        "activity_analysis.analysis.pipeline.is_walk",
        lambda speed: speed is not None and speed < _speed(paths, session) - 0.01,
    )
    result = recompute(paths)
    assert (session, "lanes not applied: they would make the run slow enough for a walk") in (
        result.errors
    )
    pd.testing.assert_frame_equal(read_derived_stream(paths, session), before)


def _speed(paths: Paths, activity_id: str) -> float:
    metrics = read_activity_metrics(paths).set_index("activity_id")
    return float(metrics.loc[activity_id, "avg_speed_mps"])


def test_a_correction_saved_while_a_recompute_runs_is_still_to_come(ingested_store: Paths) -> None:
    paths = ingested_store
    started = generation_started(paths.current_generation())
    corrections.write(paths, Corrections())
    assert paths.corrections.stat().st_mtime >= started.timestamp()

    during = (started + timedelta(seconds=2)).timestamp()
    os.utime(paths.corrections, (during, during))
    finished = during + 60
    os.utime(paths.generation_pointer, (finished, finished))
    assert derived_is_behind(paths)

    before = started.timestamp() - 5
    os.utime(paths.corrections, (before, before))
    assert not derived_is_behind(paths)


# The app.


def test_the_app_saves_a_lane_says_what_it_does_and_when(
    client: TestClient, ingested_store: Paths
) -> None:
    session = _run_on(ingested_store, SESSION_DAY)
    url = f"/api/activities/{session}/track-lanes"
    assert client.get(url).json() == {
        "lanes": None,
        "state": "none",
        "effect": None,
        "official_distance_m": None,
        "reason": None,
    }

    answer = client.put(url, json={"rep_lane": 1})
    assert answer.status_code == 200
    body = answer.json()
    assert (body["lanes"]["rep_lane"], body["lanes"]["rest_lane"]) == (1.0, 7.5)
    assert body["state"] == "pending"
    assert body["effect"]["rep_warning"] is None
    assert client.get(url).json() == body
    held = json.loads(ingested_store.corrections.read_text())["track_lanes"]
    assert list(held) == [session]
    # Nothing on the page has changed yet.
    detail = client.get(f"/api/activities/{session}").json()["summary"]
    assert (detail["rep_lane"], detail["recorded_distance_m"]) == (None, None)
    assert detail["distance_m"] == pytest.approx(body["effect"]["run_recorded_m"])

    recompute(ingested_store)
    applied = client.get(url).json()
    assert applied == {**body, "state": "applied"}
    # What was promised is what it came to.
    detail = client.get(f"/api/activities/{session}").json()["summary"]
    assert detail["distance_m"] == pytest.approx(body["effect"]["run_corrected_m"])
    assert detail["recorded_distance_m"] == pytest.approx(body["effect"]["run_recorded_m"])
    assert (detail["rep_lane"], detail["rest_lane"]) == (1.0, 7.5)

    # Another lane on a corrected run is still read off the watch's metres.
    changed = client.put(url, json={"rep_lane": 2.5, "rest_lane": 8}).json()
    assert changed["state"] == "pending"
    assert changed["effect"]["run_recorded_m"] == pytest.approx(body["effect"]["run_recorded_m"])

    assert client.delete(url).status_code == 204
    removed = client.get(url).json()
    assert (removed["lanes"], removed["effect"], removed["state"]) == (None, None, "pending")
    recompute(ingested_store)
    assert client.get(url).json()["state"] == "none"
    again = client.delete(url)
    assert again.status_code == 404
    assert "has no lane set" in again.json()["detail"]


def _hold_every_record(paths: Paths, holder: str) -> None:
    """Leaves only one run's best efforts, so every record is its own."""
    efforts = read_best_efforts(paths)
    write_best_efforts(paths, efforts[efforts["activity_id"] == holder])


def test_the_app_names_the_records_a_lane_would_change(
    client: TestClient, ingested_store: Paths
) -> None:
    session = _run_on(ingested_store, SESSION_DAY)
    url = f"/api/activities/{session}/track-lanes"
    _hold_every_record(ingested_store, session)
    held = [r["distance_key"] for r in client.get("/api/records").json()["items"]]
    assert "1k" in held

    before = client.get(f"{url}/records", params={"rep_lane": 1}).json()
    assert before == {"held": held, "may_set": []}
    # Nothing is stored, so there is nothing to remove.
    nothing = {"held": [], "may_set": []}
    assert client.get(f"{url}/records").json() == nothing

    client.put(url, json={"rep_lane": 1})
    # Saved and not recomputed: taking it back changes nothing.
    assert client.get(f"{url}/records").json() == nothing
    recompute(ingested_store)
    _hold_every_record(ingested_store, session)
    with TestClient(create_app(ingested_store), base_url="http://localhost") as fresh:
        assert fresh.get(f"{url}/records", params={"rep_lane": 1}).json() == nothing
        assert fresh.get(f"{url}/records").json()["held"] == held
        corrections.update(
            ingested_store, lambda stored: stored.with_distance(session, 9000.0, now=NOW)
        )
        assert fresh.get(f"{url}/records").json() == nothing


def test_the_app_names_a_record_a_wider_lane_may_set(
    client: TestClient, ingested_store: Paths
) -> None:
    """Another run is 1% faster over 1 km: lane 8 stretches the reps past it, lane 1 does not."""
    session = _run_on(ingested_store, SESSION_DAY)
    efforts = read_best_efforts(ingested_store)
    mine = efforts[(efforts["activity_id"] == session) & (efforts["distance_key"] == "1k")]
    other = next(a for a in efforts["activity_id"].unique() if a != session)
    faster = mine.assign(activity_id=other, elapsed_time_s=mine["elapsed_time_s"] * 0.99)
    write_best_efforts(ingested_store, pd.concat([mine, faster], ignore_index=True))

    url = f"/api/activities/{session}/track-lanes/records"
    wide = client.get(url, params={"rep_lane": 8, "rest_lane": 8}).json()
    assert wide == {"held": [], "may_set": ["1k"]}
    assert client.get(url, params={"rep_lane": 1, "rest_lane": 1}).json()["may_set"] == []


def test_asking_about_a_lane_that_is_not_one_is_422(
    client: TestClient, ingested_store: Paths
) -> None:
    url = f"/api/activities/{_run_on(ingested_store, SESSION_DAY)}/track-lanes/records"
    assert client.get(url, params={"rep_lane": 9}).status_code == 422
    assert client.get(url, params={"rep_lane": 1.3}).status_code == 422
    assert client.get("/api/activities/abc/track-lanes/records").status_code == 404


def test_the_app_says_when_a_recompute_could_not_use_the_lanes(
    client: TestClient, ingested_store: Paths, monkeypatch: pytest.MonkeyPatch
) -> None:
    session = _run_on(ingested_store, SESSION_DAY)
    _give(ingested_store, session, 1)
    # The watch's error grown past what any lane explains.
    monkeypatch.setattr("activity_analysis.analysis.track_lanes.MAX_CHANGE", 0.01)
    assert [activity_id for activity_id, _ in recompute(ingested_store).errors] == [session]
    body = client.get(f"/api/activities/{session}/track-lanes").json()
    assert body["state"] == "not_applied"


def test_lanes_an_official_distance_kept_out_are_pending_once_it_is_cleared(
    client: TestClient, ingested_store: Paths
) -> None:
    paths = ingested_store
    session = _run_on(paths, SESSION_DAY)
    url = f"/api/activities/{session}/track-lanes"
    _give(paths, session, 1)
    assert _correct(paths, "distance", session, "--km", "9").exit_code == 0
    assert client.get(url).json()["state"] == "overridden"

    assert _correct(paths, "distance", session, "--clear", "--no-recompute").exit_code == 0
    assert client.get(f"/api/activities/{session}").json()["summary"]["distance_m"] == 9000.0
    assert client.get(url).json()["state"] == "pending"

    assert not recompute(paths).errors
    assert client.get(url).json()["state"] == "applied"


def test_the_app_says_an_official_distance_wins(client: TestClient, ingested_store: Paths) -> None:
    session = _run_on(ingested_store, SESSION_DAY)
    corrections.update(ingested_store, lambda held: held.with_distance(session, 9000.0, now=NOW))
    url = f"/api/activities/{session}/track-lanes"
    body = client.put(url, json={"rep_lane": 1}).json()
    assert (body["state"], body["official_distance_m"]) == ("overridden", 9000.0)


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"rep_lane": 0.5},
        {"rep_lane": 8.5},
        {"rep_lane": 1.25},
        {"rep_lane": 1, "rest_lane": 9},
        {"rep_lane": "inside"},
        {"rep_lane": 1, "lane": 2},
    ],
)
def test_a_lane_that_is_not_one_is_422_and_nothing_is_written(
    client: TestClient, ingested_store: Paths, body: dict[str, object]
) -> None:
    session = _run_on(ingested_store, SESSION_DAY)
    assert client.put(f"/api/activities/{session}/track-lanes", json=body).status_code == 422
    assert not ingested_store.corrections.exists()


def test_only_a_track_run_takes_lanes(client: TestClient, ingested_store: Paths) -> None:
    for activity_id in (_run_on(ingested_store, ROAD_DAY), "0000000000000000"):
        url = f"/api/activities/{activity_id}/track-lanes"
        assert client.get(url).status_code == 404
        put = client.put(url, json={"rep_lane": 1})
        assert put.status_code == 404
        assert activity_id in put.json()["detail"]
    assert not ingested_store.corrections.exists()


def test_a_store_not_recomputed_since_lanes_existed_asks_for_one(
    client: TestClient, ingested_store: Paths
) -> None:
    session = _run_on(ingested_store, SESSION_DAY)
    stored = pd.read_parquet(ingested_store.track_runs_parquet)
    covered = [c for c in stored if str(c).startswith(("rep_", "rest_"))]
    stored.drop(columns=covered).to_parquet(ingested_store.track_runs_parquet, index=False)
    with TestClient(create_app(ingested_store), base_url="http://localhost") as old:
        url = f"/api/activities/{session}/track-lanes"
        assert "recompute' once first" in old.get(url).json()["reason"]
        put = old.put(url, json={"rep_lane": 1})
        assert put.status_code == 422
        assert "recompute' once first" in put.json()["detail"]


def test_an_unreadable_file_is_503_on_every_route_and_is_left_alone(
    client: TestClient, ingested_store: Paths
) -> None:
    session = _run_on(ingested_store, SESSION_DAY)
    ingested_store.corrections.write_text("{")
    url = f"/api/activities/{session}/track-lanes"
    for answer in (client.get(url), client.put(url, json={"rep_lane": 1}), client.delete(url)):
        assert answer.status_code == 503
        assert "corrections.json" in answer.json()["detail"]
    assert ingested_store.corrections.read_text() == "{"


# The command.


def test_the_command_sets_lists_and_clears_lanes(ingested_store: Paths) -> None:
    paths = ingested_store
    session = _run_on(paths, SESSION_DAY)
    set_ = _correct(paths, "lanes", SESSION_DAY, "--reps", "1.5", "--rest", "8")
    assert set_.exit_code == 0, set_.output
    assert f"{session}  {SESSION_DAY}" in set_.output
    assert "lane 1.5 for the reps, 8 for the rest" in set_.output
    assert "1 at the lanes given" in set_.output
    assert _summary(paths, session)["rep_lane"] == 1.5

    listed = _correct(paths, "list")
    assert "track lanes:" in listed.output
    assert "lane 1.5 for the reps, 8 for the rest, recorded 9.23 km" in listed.output

    again = _correct(paths, "lanes", session, "--reps", "1.5", "--rest", "8")
    assert "is already at lane 1.5" in again.output
    assert "recomputing" not in again.output

    cleared = _correct(paths, "lanes", session, "--clear")
    assert cleared.exit_code == 0
    assert _summary(paths, session)["recorded_distance_m"] is None
    assert "track lanes: none" in _correct(paths, "list").output


def test_the_command_says_an_official_distance_wins(ingested_store: Paths) -> None:
    paths = ingested_store
    session = _run_on(paths, SESSION_DAY)
    _correct(paths, "distance", session, "--km", "9", "--no-recompute")
    result = _correct(paths, "lanes", session, "--reps", "1", "--rest", "1", "--no-recompute")
    assert result.exit_code == 0
    assert "official distance wins over its lanes" in result.output
    assert "(its official distance wins)" in _correct(paths, "list").output


@pytest.mark.parametrize(
    ("args", "message"),
    [
        ((SESSION_DAY,), "exactly one of --reps and --clear"),
        ((SESSION_DAY, "--reps", "1", "--clear"), "exactly one of --reps and --clear"),
        ((SESSION_DAY, "--reps", "9"), "a lane is 1 to 8 in steps of 0.5"),
        ((ROAD_DAY, "--reps", "1"), "is not a track run"),
        ((SESSION_DAY, "--clear"), "has no lane set"),
    ],
)
def test_the_command_refuses_and_stores_nothing(
    ingested_store: Paths, args: tuple[str, ...], message: str
) -> None:
    result = _correct(ingested_store, "lanes", *args)
    assert result.exit_code == 1
    assert message in result.output
    assert not ingested_store.corrections.exists()


@pytest.mark.parametrize(
    ("before", "command", "held"),
    [
        (None, ("distance", ROAD_DAY, "--km", "7.6"), {"official_distances"}),
        (("distance", ROAD_DAY, "--km", "7.6"), ("distance", ROAD_DAY, "--clear"), set()),
        (None, ("race", ROAD_DAY), {"races"}),
        (("race", ROAD_DAY), ("race", ROAD_DAY, "--clear"), set()),
    ],
)
def test_lanes_the_app_saves_while_a_command_looks_up_its_run_are_kept(
    client: TestClient,
    ingested_store: Paths,
    monkeypatch: pytest.MonkeyPatch,
    before: tuple[str, ...] | None,
    command: tuple[str, ...],
    held: set[str],
) -> None:
    paths = ingested_store
    session = _run_on(paths, SESSION_DAY)
    if before is not None:
        assert _correct(paths, *before, "--no-recompute").exit_code == 0
    look_up = corrections_cli.resolve_run

    def look_up_while_the_app_saves(*args, **kwargs):
        found = look_up(*args, **kwargs)
        saved = client.put(f"/api/activities/{session}/track-lanes", json={"rep_lane": 1})
        assert saved.status_code == 200
        return found

    monkeypatch.setattr(corrections_cli, "resolve_run", look_up_while_the_app_saves)
    result = _correct(paths, *command, "--no-recompute")
    assert result.exit_code == 0, result.output

    stored = json.loads(paths.corrections.read_text())
    assert list(stored["track_lanes"]) == [session]
    assert {kind for kind in ("official_distances", "races") if stored[kind]} == held


def test_lanes_of_a_run_no_longer_stored_are_listed_and_can_be_cleared(
    ingested_store: Paths,
) -> None:
    _give(ingested_store, "gone", 2)
    assert "clear it with correct lanes gone --clear" in _correct(ingested_store, "list").output
    assert _correct(ingested_store, "lanes", "gone", "--clear", "--no-recompute").exit_code == 0
