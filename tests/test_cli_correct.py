"""`activity-analysis correct`: official distances, applied by recompute everywhere, and races."""

from __future__ import annotations

import json
import shutil
from datetime import UTC, date, datetime
from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from activity_analysis import corrections
from activity_analysis.analysis.pipeline import derived_is_behind, recompute
from activity_analysis.api.main import create_app
from activity_analysis.cli import app
from activity_analysis.config import ANALYSIS_VERSION, Paths
from activity_analysis.ingest.pipeline import ingest
from activity_analysis.store.db import connect
from activity_analysis.store.writer import (
    read_activities,
    read_activity_metrics,
    read_best_efforts,
    read_derived_stream,
    read_distance_corrections,
    read_laps,
)

runner = CliRunner()

#: The fixture run on 2026-08-28, the only run that day; its device recorded
#: 7456.06 m (docs/reference/test-fixtures.md).
REFERENCE_DAY = "2026-08-28"
REFERENCE_DISTANCE_M = 7456.06

#: An official distance 1.9% longer than the recorded one.
OFFICIAL_KM = 7.6


def _correct(paths: Paths, *args: str):
    return runner.invoke(app, ["correct", *args, "--root", str(paths.root)])


def _run_on(paths: Paths, day: str) -> str:
    stored = read_activities(paths)
    local = stored["start_time_utc"] + stored["utc_offset_s"].fillna(0).astype("timedelta64[s]")
    return str(stored.loc[local.dt.date == date.fromisoformat(day), "activity_id"].item())


def _efforts(paths: Paths, activity_id: str | None = None, *, other: bool = False) -> pd.DataFrame:
    efforts = read_best_efforts(paths)
    if activity_id is not None:
        mask = (
            efforts["activity_id"] != activity_id
            if other
            else efforts["activity_id"] == activity_id
        )
        efforts = efforts[mask]
    columns = ["activity_id", "distance_key", "elapsed_time_s", "start_t_s"]
    return efforts[columns].sort_values(["activity_id", "distance_key"]).reset_index(drop=True)


def test_a_corrected_run_reads_at_its_official_distance_everywhere(ingested_store: Paths):
    paths = ingested_store
    run_id = _run_on(paths, REFERENCE_DAY)
    grid_before = read_derived_stream(paths, run_id)
    efforts_before = _efforts(paths, run_id)
    others_before = _efforts(paths, run_id, other=True)
    laps_before = read_laps(paths)
    laps_before = laps_before[laps_before["activity_id"] == run_id]

    result = _correct(paths, "distance", REFERENCE_DAY, "--km", str(OFFICIAL_KM))
    assert result.exit_code == 0, result.output
    assert f"{run_id}  {REFERENCE_DAY}" in result.output
    assert "official distance 7.6 km" in result.output
    assert "recomputing the derived layer" in result.output
    assert "1 run(s) at an official distance" in result.output

    stored = json.loads(paths.corrections.read_text())
    assert list(stored["official_distances"]) == [run_id]
    assert stored["official_distances"][run_id]["distance_m"] == pytest.approx(7600.0)

    # The table keeps what the device recorded and the factor.
    (row,) = read_distance_corrections(paths).to_dict("records")
    grid_covered = float(grid_before["distance_m"].max() - grid_before["distance_m"].min())
    assert row["activity_id"] == run_id
    assert row["official_distance_m"] == pytest.approx(7600.0)
    assert row["recorded_distance_m"] == pytest.approx(REFERENCE_DISTANCE_M)
    assert row["grid_distance_m"] == pytest.approx(grid_covered)
    assert row["scale"] == pytest.approx(7600.0 / grid_covered)
    assert row["analysis_version"] == ANALYSIS_VERSION

    # The grid, the metrics and every best effort read the course.
    grid = read_derived_stream(paths, run_id)
    assert grid["distance_m"].max() == 7600.0
    assert grid["speed_mps"].to_numpy() == pytest.approx(
        grid_before["speed_mps"].to_numpy() * row["scale"], nan_ok=True
    )
    metrics = read_activity_metrics(paths).set_index("activity_id").loc[run_id]
    assert metrics["distance_m"] == 7600.0
    assert metrics["avg_speed_mps"] == pytest.approx(7600.0 / metrics["moving_time_s"])
    efforts = _efforts(paths, run_id)
    assert set(efforts["distance_key"]) >= set(efforts_before["distance_key"])
    paired = efforts_before.merge(efforts, on="distance_key", suffixes=("_before", ""))
    assert (paired["elapsed_time_s"] < paired["elapsed_time_s_before"]).all()

    # Every other run is as it was.
    pd.testing.assert_frame_equal(_efforts(paths, run_id, other=True), others_before)

    # The views serve the official distance, the device's, and scaled laps.
    with connect(paths) as con:
        distance, recorded = con.execute(
            "SELECT distance_m, recorded_distance_m FROM activities WHERE activity_id = ?",
            [run_id],
        ).fetchone()
        uncorrected = con.execute(
            "SELECT count(*) FROM activities "
            "WHERE activity_id <> ? AND recorded_distance_m IS NOT NULL",
            [run_id],
        ).fetchone()
        laps = con.execute(
            "SELECT distance_m, avg_speed_mps FROM laps WHERE activity_id = ? ORDER BY lap_index",
            [run_id],
        ).fetchall()
    assert distance == pytest.approx(7600.0)
    assert recorded == pytest.approx(REFERENCE_DISTANCE_M)
    assert uncorrected == (0,)
    assert [lap[0] for lap in laps] == pytest.approx(
        (laps_before.sort_values("lap_index")["distance_m"] * row["scale"]).tolist()
    )

    # And the API says the run was corrected.
    with TestClient(create_app(paths), base_url="http://localhost") as client:
        summary = client.get(f"/api/activities/{run_id}").json()["summary"]
        listed = client.get("/api/activities").json()["items"]
    assert summary["distance_m"] == pytest.approx(7600.0)
    assert summary["recorded_distance_m"] == pytest.approx(REFERENCE_DISTANCE_M)
    assert {i["activity_id"] for i in listed if i["recorded_distance_m"] is not None} == {run_id}

    listing = _correct(paths, "list")
    assert listing.exit_code == 0, listing.output
    assert "official 7.6 km, recorded 7.46 km, 1.9% short" in listing.output


def test_a_run_corrected_to_a_standard_distance_holds_that_effort(ingested_store: Paths):
    # The 2026-08-23 fixture recorded 10.43 km and its first record already
    # carries a couple of metres of odometer. Corrected to 10 km, the whole
    # run is a 10 km effort; a grid covering 10 km less those metres held none.
    paths = ingested_store
    day = "2026-08-23"
    run_id = _run_on(paths, day)
    assert read_derived_stream(paths, run_id)["distance_m"].min() > 0.0, "the case under test"
    run = read_activities(paths).set_index("activity_id").loc[run_id]
    elapsed = float(run["elapsed_time_s"])

    result = _correct(paths, "distance", day, "--km", "10")
    assert result.exit_code == 0, result.output

    grid = read_derived_stream(paths, run_id)
    assert grid["distance_m"].max() - grid["distance_m"].min() == 10000.0
    efforts = _efforts(paths, run_id).set_index("distance_key")
    assert "10k" in efforts.index
    assert efforts.loc["10k", "elapsed_time_s"] <= elapsed


def test_clearing_a_correction_restores_the_recorded_run(ingested_store: Paths):
    paths = ingested_store
    run_id = _run_on(paths, REFERENCE_DAY)
    before = _efforts(paths)
    assert _correct(paths, "distance", run_id, "--km", "7.2").exit_code == 0
    assert not _efforts(paths).equals(before)

    cleared = _correct(paths, "distance", REFERENCE_DAY, "--clear")
    assert cleared.exit_code == 0, cleared.output
    assert f"cleared the official distance of {run_id}" in cleared.output
    pd.testing.assert_frame_equal(_efforts(paths), before)
    assert read_distance_corrections(paths).empty
    # Kept, empty, so its time still tells derived_is_behind it changed.
    assert json.loads(paths.corrections.read_text()) == {
        "official_distances": {},
        "races": {},
        "track_lanes": {},
    }
    assert "official distances: none" in _correct(paths, "list").output


def test_a_correction_set_without_recompute_leaves_the_store_behind(ingested_store: Paths):
    paths = ingested_store
    assert not derived_is_behind(paths)
    result = _correct(paths, "distance", REFERENCE_DAY, "--km", "7.6", "--no-recompute")
    assert result.exit_code == 0, result.output
    assert "recomputing" not in result.output
    assert derived_is_behind(paths)
    recompute(paths)
    assert not derived_is_behind(paths)


def test_setting_the_same_distance_again_applies_a_pending_correction(ingested_store: Paths):
    paths = ingested_store
    run_id = _run_on(paths, REFERENCE_DAY)
    pending = _correct(paths, "distance", REFERENCE_DAY, "--km", "7.6", "--no-recompute")
    assert pending.exit_code == 0, pending.output
    assert derived_is_behind(paths)

    again = _correct(paths, "distance", REFERENCE_DAY, "--km", "7.6")
    assert again.exit_code == 0, again.output
    assert f"{run_id} is already at 7.6 km" in again.output
    assert "recomputing the derived layer" in again.output
    assert not derived_is_behind(paths)
    (row,) = read_distance_corrections(paths).to_dict("records")
    assert row["official_distance_m"] == pytest.approx(7600.0)

    settled = _correct(paths, "distance", REFERENCE_DAY, "--km", "7.6")
    assert settled.exit_code == 0, settled.output
    assert "recomputing" not in settled.output


def test_a_correction_on_a_run_without_stream_data_is_reported(ingested_store: Paths):
    paths = ingested_store
    run_id = _run_on(paths, REFERENCE_DAY)
    corrections.write(
        paths,
        corrections.Corrections().with_distance(
            run_id, 7600.0, now=datetime(2026, 12, 5, tzinfo=UTC)
        ),
    )
    paths.stream_path(run_id).unlink()
    result = recompute(paths)
    assert result.skipped_no_streams == 1
    assert result.errors == [(run_id, "official distance not applied: the run has no stream data")]
    assert read_distance_corrections(paths).empty


def test_an_implausible_or_malformed_correction_is_refused_and_nothing_is_written(
    ingested_store: Paths,
):
    paths = ingested_store
    miles = _correct(paths, "distance", REFERENCE_DAY, "--km", "12")  # 7.46 miles as km
    assert miles.exit_code == 1
    assert "at most 20%" in miles.output
    assert "Traceback" not in miles.output
    neither = _correct(paths, "distance", REFERENCE_DAY)
    assert neither.exit_code == 1
    both = _correct(paths, "distance", REFERENCE_DAY, "--km", "7.6", "--clear")
    assert "exactly one of --km and --clear" in both.output
    negative = _correct(paths, "distance", REFERENCE_DAY, "--km", "-1")
    assert negative.exit_code == 1
    unknown = _correct(paths, "distance", "not-an-activity", "--km", "7.6")
    assert unknown.exit_code == 1
    assert "no activity not-an-activity" in unknown.output
    no_run = _correct(paths, "distance", "2026-08-22", "--km", "7.6")
    assert "no run on 2026-08-22" in no_run.output
    not_set = _correct(paths, "distance", REFERENCE_DAY, "--clear")
    assert not_set.exit_code == 1
    assert "has no official distance set" in not_set.output
    assert not paths.corrections.exists()


def test_list_flags_a_correction_whose_run_is_gone(tmp_path: Path):
    paths = Paths(root=tmp_path)
    stored = corrections.Corrections().with_distance(
        "gone", 5000.0, now=datetime(2026, 12, 5, tzinfo=UTC)
    )
    corrections.write(paths, stored)
    listed = _correct(paths, "list")
    assert listed.exit_code == 0, listed.output
    assert "no longer in the store" in listed.output
    assert "gone  official 5 km" in listed.output
    assert _correct(paths, "distance", "gone", "--clear").exit_code == 0


def test_an_unreadable_file_is_reported_and_corrects_nothing(ingested_store: Paths):
    paths = ingested_store
    before = _efforts(paths)
    paths.corrections.write_text('{"official_distances": {"x": {"distance_m": -5}}}')
    result = recompute(paths)
    assert [name for name, _ in result.errors] == ["corrections"]
    assert str(paths.corrections) in result.errors[0][1]
    pd.testing.assert_frame_equal(_efforts(paths), before)
    refused = _correct(paths, "list")
    assert refused.exit_code == 1
    assert "does not validate" in refused.output


def test_a_correction_beyond_the_bound_on_the_grid_is_not_applied(ingested_store: Paths):
    # Written by hand past the command's check: the run is computed as
    # recorded, and the rebuild says why.
    paths = ingested_store
    run_id = _run_on(paths, REFERENCE_DAY)
    before = _efforts(paths)
    corrections.write(
        paths,
        corrections.Corrections().with_distance(
            run_id, 20000.0, now=datetime(2026, 12, 5, tzinfo=UTC)
        ),
    )
    result = recompute(paths)
    assert len(result.errors) == 1
    assert result.errors[0][0] == run_id
    assert "official distance not applied" in result.errors[0][1]
    pd.testing.assert_frame_equal(_efforts(paths), before)
    assert read_distance_corrections(paths).empty


def test_the_correction_survives_a_forced_reingest(tmp_path: Path, all_fit_fixtures: list[Path]):
    """Nothing but ``correct`` writes the file, and run ids are stable across a re-read."""
    dump = tmp_path / "dump"
    dump.mkdir()
    for fixture in all_fit_fixtures:
        shutil.copy(fixture, dump / fixture.name)
    paths = Paths(root=tmp_path / "store")
    ingest(paths, dump)
    recompute(paths)
    assert _correct(paths, "distance", REFERENCE_DAY, "--km", "7.6").exit_code == 0
    before = paths.corrections.read_text()

    shutil.rmtree(paths.canonical)
    ingest(paths, dump, force=True)
    recompute(paths)

    assert paths.corrections.read_text() == before
    (row,) = read_distance_corrections(paths).to_dict("records")
    assert row["activity_id"] == _run_on(paths, REFERENCE_DAY)
    assert row["official_distance_m"] == pytest.approx(7600.0)


def test_a_marked_race_is_stored_listed_and_unmarked(ingested_store: Paths):
    paths = ingested_store
    run_id = _run_on(paths, REFERENCE_DAY)
    marked = _correct(paths, "race", REFERENCE_DAY, "--no-recompute")
    assert marked.exit_code == 0, marked.output
    assert "marked a race" in marked.output
    assert set(corrections.read(paths).races) == {run_id}
    assert derived_is_behind(paths)

    again = _correct(paths, "race", run_id, "--no-recompute")
    assert again.exit_code == 0, again.output
    assert "already marked a race" in again.output

    listed = _correct(paths, "list")
    assert listed.exit_code == 0, listed.output
    assert "races:" in listed.output
    assert REFERENCE_DAY in listed.output.split("races:")[1]
    assert "(official distance)" not in listed.output

    cleared = _correct(paths, "race", REFERENCE_DAY, "--clear", "--no-recompute")
    assert cleared.exit_code == 0, cleared.output
    assert corrections.read(paths).races == {}
    assert "races: none marked" in _correct(paths, "list").output
    refused = _correct(paths, "race", run_id, "--clear", "--no-recompute")
    assert refused.exit_code == 1
    assert "is not marked a race" in refused.output


def test_a_run_with_an_official_distance_is_shown_and_kept_as_a_race(ingested_store: Paths):
    """Marking it again writes nothing, unmarking it names the distance, and the list shows it."""
    paths = ingested_store
    run_id = _run_on(paths, REFERENCE_DAY)
    measured = _correct(
        paths, "distance", REFERENCE_DAY, "--km", str(OFFICIAL_KM), "--no-recompute"
    )
    assert measured.exit_code == 0, measured.output
    written = paths.corrections.read_bytes()

    again = _correct(paths, "race", REFERENCE_DAY, "--no-recompute")
    assert again.exit_code == 0, again.output
    assert "already counts as a race through its official distance" in again.output
    assert paths.corrections.read_bytes() == written

    refused = _correct(paths, "race", run_id, "--clear", "--no-recompute")
    assert refused.exit_code == 1
    assert "counts as one through its official distance" in refused.output
    assert f"correct distance {run_id} --clear" in refused.output
    assert paths.corrections.read_bytes() == written

    listed = _correct(paths, "list")
    assert listed.exit_code == 0, listed.output
    races = listed.output.split("races:")[1].splitlines()
    (line,) = [line for line in races if REFERENCE_DAY in line]
    assert line.endswith(" (official distance)")
    assert "no longer in the store" not in listed.output

    cleared = _correct(paths, "distance", run_id, "--clear", "--no-recompute")
    assert cleared.exit_code == 0, cleared.output
    assert "races: none marked" in _correct(paths, "list").output


def test_unmarking_a_race_with_an_official_distance_says_it_still_counts(
    ingested_store: Paths,
):
    paths = ingested_store
    run_id = _run_on(paths, REFERENCE_DAY)
    assert _correct(paths, "race", REFERENCE_DAY, "--no-recompute").exit_code == 0
    measured = _correct(
        paths, "distance", REFERENCE_DAY, "--km", str(OFFICIAL_KM), "--no-recompute"
    )
    assert measured.exit_code == 0, measured.output

    cleared = _correct(paths, "race", run_id, "--clear", "--no-recompute")
    assert cleared.exit_code == 0, cleared.output
    assert "no longer marked a race" in cleared.output
    assert "still counts as a race through its official distance" in cleared.output
    assert f"correct distance {run_id} --clear" in cleared.output
    stored = corrections.read(paths)
    assert stored.races == {}
    assert stored.race_ids() == {run_id}


def test_a_run_with_an_official_distance_is_a_race_without_a_mark():
    now = datetime(2026, 12, 9, tzinfo=UTC)
    stored = corrections.Corrections().with_distance("measured", 5000.0, now=now)
    stored = stored.with_race("marked", now=now)
    assert stored.race_ids() == {"measured", "marked"}
    # Marking again keeps the time it was first marked.
    later = stored.with_race("marked", now=datetime(2026, 12, 10, tzinfo=UTC))
    assert later.races["marked"].recorded_at == now


def test_a_file_written_before_races_existed_still_reads():
    stored = corrections.Corrections.model_validate_json(
        '{"official_distances": {"x": {"distance_m": 5000, "recorded_at": "2026-12-05T10:00:00Z"}}}'
    )
    assert stored.races == {}
    assert stored.race_ids() == {"x"}


def test_recompute_scores_the_band_around_the_marked_races(
    ingested_store: Paths, monkeypatch: pytest.MonkeyPatch
):
    """The races reach the fitness pass beside the threshold readings, which they add to."""
    from activity_analysis.analysis import pipeline

    paths = ingested_store
    run_id = _run_on(paths, REFERENCE_DAY)
    now = datetime(2026, 12, 9, tzinfo=UTC)
    corrections.write(
        paths,
        corrections.Corrections()
        .with_race(run_id, now=now)
        .with_distance("measured", 5000.0, now=now),
    )
    seen: list[set[str]] = []
    real = pipeline.fitness_rows

    def capture(*args, **kwargs):
        seen.append(set(args[5]))
        return real(*args, **kwargs)

    monkeypatch.setattr(pipeline, "fitness_rows", capture)
    result = recompute(paths)
    assert result.errors == []
    assert len(seen) == 1
    assert {run_id, "measured"} <= seen[0]
