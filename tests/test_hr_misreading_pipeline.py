"""A run with a wrong start through ``recompute``, the views and the API."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from activity_analysis.analysis.pipeline import recompute
from activity_analysis.analysis.trimp import run_trimp
from activity_analysis.api.main import create_app
from activity_analysis.config import Paths
from activity_analysis.models import (
    ACTIVITY_SCHEMA,
    LAP_SCHEMA,
    PROFILE_OBSERVATION_SCHEMA,
    empty_frame,
)
from activity_analysis.store.writer import (
    read_activity_efficiency,
    read_derived_stream,
    read_hr_histogram,
    read_hr_misreadings,
    read_run_load,
    read_streams,
    read_training_load_weekly,
    read_zone_time,
    upsert_activities,
    upsert_laps,
    upsert_profile_observations,
    write_streams,
)

T0 = pd.Timestamp("2026-06-01T08:00:00Z")
RUN_S = 3600
#: id, day, and the second the watch finds the pulse at: never wrong, wrong
#: for a quarter of the hour, wrong for three quarters of it.
RIGHT, START, MOST = "a" * 16, "b" * 16, "c" * 16
RUNS = [(RIGHT, 0, 0), (START, 1, 900), (MOST, 2, 2700)]
DEVICE_AVG = 111.0


def _true_hr(t: np.ndarray) -> np.ndarray:
    return 150.0 + 11.0 * np.log(np.maximum(t, 1.0) / RUN_S)


def write_store(paths: Paths) -> None:
    paths.ensure()
    t = np.arange(RUN_S + 1, dtype="float64")
    rows, laps = [], []
    for activity_id, day, found_at in RUNS:
        start = T0 + pd.Timedelta(days=day)
        true = _true_hr(t)
        nan = np.full(len(t), np.nan)
        write_streams(
            paths,
            activity_id,
            pd.DataFrame(
                {
                    "activity_id": activity_id,
                    "t_s": t,
                    "timestamp_utc": start + pd.to_timedelta(t, unit="s"),
                    "lat_deg": nan,
                    "lon_deg": nan,
                    "altitude_m": 20.0,
                    "distance_m": 3.0 * t,
                    "speed_mps": 3.0,
                    "hr_bpm": np.where(t < found_at, true - 35.0, true),
                    "cadence_spm": 170.0,
                    "power_w": nan,
                    "temperature_c": nan,
                    "moving": True,
                }
            ),
        )
        row: dict[str, object] = {name: None for name in ACTIVITY_SCHEMA.names}
        row.update(
            activity_id=activity_id,
            athlete_id="tester",
            source="garmin_fit",
            source_file=f"{activity_id}.fit",
            source_file_sha256=activity_id,
            start_time_utc=start,
            utc_offset_s=3600,
            sport="running",
            sub_sport="generic",
            elapsed_time_s=float(RUN_S),
            timer_time_s=float(RUN_S),
            moving_time_s=float(RUN_S),
            distance_m=3.0 * RUN_S,
            avg_hr_bpm=DEVICE_AVG,
            max_hr_bpm=160.0,
            ingest_version=3,
        )
        rows.append(row)
        for index in range(4):
            lap: dict[str, object] = {name: None for name in LAP_SCHEMA.names}
            lap.update(
                activity_id=activity_id,
                lap_index=index,
                start_time_utc=start + pd.Timedelta(seconds=900 * index),
                elapsed_time_s=900.0,
                distance_m=2700.0,
                avg_speed_mps=3.0,
                avg_hr_bpm=DEVICE_AVG,
                max_hr_bpm=160.0,
                trigger="distance",
            )
            laps.append(lap)
    upsert_activities(
        paths, pd.DataFrame(rows).astype(empty_frame(ACTIVITY_SCHEMA).dtypes.to_dict())
    )
    upsert_laps(paths, pd.DataFrame(laps).astype(empty_frame(LAP_SCHEMA).dtypes.to_dict()))
    observation = {name: None for name in PROFILE_OBSERVATION_SCHEMA.names}
    observation.update(
        activity_id=RIGHT,
        athlete_id="tester",
        observed_at=T0,
        max_hr_bpm=190.0,
        resting_hr_bpm=50.0,
        hr_zone_boundaries=[114.0, 133.0, 152.0, 171.0, 190.0],
    )
    upsert_profile_observations(
        paths,
        pd.DataFrame([observation]).astype(
            empty_frame(PROFILE_OBSERVATION_SCHEMA).dtypes.to_dict()
        ),
    )


@pytest.fixture(scope="module")
def store(tmp_path_factory: pytest.TempPathFactory) -> Paths:
    paths = Paths(root=tmp_path_factory.mktemp("misread"))
    write_store(paths)
    result = recompute(paths)
    assert result.errors == []
    assert result.hr_misreadings == 2
    return paths


@pytest.fixture(scope="module")
def client(store: Paths) -> Iterator[TestClient]:
    with TestClient(create_app(store), base_url="http://localhost") as c:
        yield c


def test_the_wrong_start_is_stored_once_and_the_canonical_stream_kept(store: Paths) -> None:
    found = read_hr_misreadings(store).set_index("activity_id")
    assert set(found.index) == {START, MOST}
    assert found.loc[START, "end_t_s"] == pytest.approx(900, abs=3)
    grid = read_derived_stream(store, START)
    assert grid["hr_bpm"][:890].isna().all()
    assert grid["hr_recorded_bpm"].notna().all()
    assert read_streams(store, START)["hr_bpm"].notna().all()


def test_zones_and_histogram_leave_the_wrong_seconds_out(store: Paths) -> None:
    zones = read_zone_time(store).groupby("activity_id")["seconds_s"].sum()
    histogram = read_hr_histogram(store).groupby("activity_id")["seconds_s"].sum()
    for seconds in (zones, histogram):
        assert seconds[RIGHT] == pytest.approx(RUN_S, abs=2)
        assert seconds[START] == pytest.approx(RUN_S - 900, abs=3)
        assert seconds[MOST] == pytest.approx(RUN_S - 2700, abs=3)


def test_the_overview_counts_no_wrong_second_in_any_zone(client: TestClient) -> None:
    """The three hours less the 900 s and the 2700 s read wrong; none is above the top edge."""
    week = client.get("/api/overview").json()["zone_periods"]["weeks"][0]
    assert (week["runs"], week["runs_with_zone_time"]) == (3, 3)
    served = sum(zone["seconds_s"] for zone in week["zones"])
    assert served == pytest.approx(3 * RUN_S - 900 - 2700, abs=8)


def test_the_load_is_what_the_true_heart_rate_weighs(store: Paths) -> None:
    loads = read_run_load(store).set_index("activity_id")
    assert loads.loc[RIGHT, "trimp_estimated"] == 0.0
    for activity_id in (START, MOST):
        row, grid = loads.loc[activity_id], read_derived_stream(store, activity_id)
        reserve = (row["rest_bpm"], row["max_bpm"])
        true = run_trimp(grid.assign(hr_bpm=_true_hr(grid["t_s"].to_numpy())), *reserve)
        assert row["trimp"] == pytest.approx(true, rel=0.01)
        assert row["trimp"] - row["trimp_estimated"] == pytest.approx(run_trimp(grid, *reserve))


def test_the_estimated_load_is_stored_and_served_per_week(store: Paths, client: TestClient) -> None:
    """All three runs are in the week of 1 June, whose Thursday on is decayed."""
    estimated = read_run_load(store)["trimp_estimated"].sum()
    assert estimated > 0
    assert read_training_load_weekly(store)["trimp_estimated"].tolist() == [
        pytest.approx(estimated)
    ]
    for decay in ("true", "false"):
        params = {"runs": "false", "decay": decay}
        body = client.get("/api/training-load", params=params).json()
        assert body["runs"] == []
        first, *rest = body["weeks"]
        assert first["trimp_estimated"] == pytest.approx(estimated)
        assert (first["decayed_days"] > 0) is (decay == "true")
        assert all(week["trimp_estimated"] == 0.0 for week in rest)


def test_a_run_mostly_wrong_still_counts_as_one_with_heart_rate(client: TestClient) -> None:
    def ids(has_hr: str) -> set[str]:
        page = client.get("/api/activities", params={"has_hr": has_hr}).json()
        return {a["activity_id"] for a in page["items"]}

    assert ids("true") == {RIGHT, START, MOST}
    assert ids("false") == set()


def test_the_comparison_of_a_run_with_an_early_stop_starts_when_the_warm_up_is_over(
    tmp_path: Path,
) -> None:
    """Stood still from 1:40 to 4:40 and read wrong to 11:00: 8 moving minutes by then."""
    paths = Paths(root=tmp_path)
    write_store(paths)
    stream = read_streams(paths, START)
    t = stream["t_s"].to_numpy()
    stream["distance_m"] -= 3.0 * np.clip(t - 100.0, 0.0, 180.0)
    stream["hr_bpm"] = np.where(t < 660, _true_hr(t) - 35.0, _true_hr(t))
    write_streams(paths, START, stream[(t <= 100) | (t >= 280)].reset_index(drop=True))
    assert recompute(paths).errors == []
    with TestClient(create_app(paths), base_url="http://localhost") as c:
        derived = c.get(f"/api/activities/{START}").json()["derived"]
    assert derived["hr_misreading"]["end_t_s"] == pytest.approx(660, abs=3)
    # Ten minutes and the three stood still, give or take the gap's own edges.
    assert derived["decoupling"]["compared_from_t_s"] == pytest.approx(780, abs=2)


def test_decoupling_marks_the_runs_with_enough_heart_rate_to_be_classified(store: Paths) -> None:
    rows = read_activity_efficiency(store).set_index("activity_id")
    # The last is unclassified, since three quarters of its heart rate is gone.
    assert rows["is_aerobic_long_run"].to_dict() == {RIGHT: True, START: True, MOST: False}


def test_the_averages_are_over_what_is_left(client: TestClient) -> None:
    """The device's own where nothing was wrong, and none where too little is left."""
    items = {a["activity_id"]: a for a in client.get("/api/activities").json()["items"]}
    assert items[RIGHT]["avg_hr_bpm"] == DEVICE_AVG
    assert items[START]["avg_hr_bpm"] == pytest.approx(
        _true_hr(np.arange(900.0, RUN_S)).mean(), abs=0.2
    )
    assert items[MOST]["avg_hr_bpm"] is None
    assert items[MOST]["max_hr_bpm"] == 160.0

    laps = client.get(f"/api/activities/{START}/laps").json()["laps"]
    assert [lap["avg_hr_bpm"] for lap in laps] == [None, *[DEVICE_AVG] * 3]
    assert [lap["max_hr_bpm"] for lap in laps] == [None, *[160.0] * 3]


def test_the_run_serves_its_evidence_and_both_heart_rates(client: TestClient) -> None:
    assert client.get(f"/api/activities/{RIGHT}").json()["derived"]["hr_misreading"] is None
    found = client.get(f"/api/activities/{START}").json()["derived"]["hr_misreading"]
    assert found["hr_after_bpm"] - found["hr_before_bpm"] > 25
    assert found["speed_before_mps"] == pytest.approx(3.0)
    assert found["cadence_after_spm"] == 170.0
    assert 0 < found["trimp_estimated"] < found["trimp"]
    streams = client.get(f"/api/activities/{START}/streams").json()
    assert streams["hr_bpm"][100] is None
    assert streams["hr_recorded_bpm"][100] == pytest.approx(_true_hr(np.array([100.0]))[0] - 35)

    loads = {r["activity_id"]: r for r in client.get("/api/training-load").json()["runs"]}
    assert loads[RIGHT]["hr_left_out_s"] is None
    assert loads[START]["hr_left_out_s"] == found["end_t_s"]
    assert loads[START]["trimp_estimated"] == found["trimp_estimated"]
