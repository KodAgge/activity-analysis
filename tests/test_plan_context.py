"""The context a training plan is written from, against the ingested fixtures.

Every figure in it is one the app already serves, so the tests compare it with
the endpoint or the stored table it comes from rather than with a number.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import duckdb
import pandas as pd
import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from activity_analysis import athlete_log, settings
from activity_analysis.analysis.fitness import PREDICTION_WINDOW_DAYS
from activity_analysis.analysis.load import decay_warning
from activity_analysis.analysis.pipeline import recompute
from activity_analysis.api import queries
from activity_analysis.api.load_series import load_series
from activity_analysis.athlete_log import AthleteLog
from activity_analysis.cli import app
from activity_analysis.config import Paths
from activity_analysis.plan.context import build_context
from activity_analysis.plan.models import PlanDraft
from activity_analysis.plan.store import PlanStore
from activity_analysis.store.db import connect
from activity_analysis.store.writer import (
    read_activities,
    read_fitness_series,
    upsert_activities,
)
from tests.test_pipeline_threshold import write_resting, write_session, write_store
from tests.test_plan_models import five_week_draft


@pytest.fixture
def cur(ingested_store: Paths) -> Iterator[duckdb.DuckDBPyConnection]:
    con = connect(ingested_store)
    try:
        yield con
    finally:
        con.close()


def _local_dates(paths: Paths) -> pd.Series:
    """Each stored activity's local date, computed here rather than in SQL."""
    stored = read_activities(paths)
    offsets = pd.to_timedelta(stored["utc_offset_s"].fillna(0), unit="s")
    local = (stored["start_time_utc"].dt.tz_convert("UTC") + offsets).dt.date
    return pd.Series(local.to_numpy(), index=stored["activity_id"].to_numpy())


def _newest_run(paths: Paths) -> date:
    return max(_local_dates(paths))


def _context(cur: duckdb.DuckDBPyConnection, paths: Paths, today: date) -> dict[str, Any]:
    return build_context(cur, today=today, store=PlanStore(paths), log=AthleteLog())


def test_context_predictions_equal_what_the_api_serves(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths, api_client: TestClient
) -> None:
    context = _context(cur, ingested_store, _newest_run(ingested_store) + timedelta(days=1))
    served = api_client.get("/api/predictions").json()
    assert served["items"], "the fixtures must produce predictions for this to mean anything"
    assert context["predictions"]["items"] == served["items"]
    assert context["predictions"]["insufficient_data"] == served["insufficient_data"]
    assert context["predictions"]["reason"] == served["reason"]


def test_context_predictions_carry_no_anchor(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths
) -> None:
    context = _context(cur, ingested_store, _newest_run(ingested_store) + timedelta(days=1))
    assert "anchor" not in context["predictions"]
    assert context["predictions"]["recent_best_efforts"]


def test_context_fitness_now_carries_best_efforts_vdot(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths
) -> None:
    context = _context(cur, ingested_store, _newest_run(ingested_store) + timedelta(days=1))
    series = read_fitness_series(ingested_store).sort_values(["start_time_utc", "activity_id"])
    expected = series["best_efforts_vdot"].iloc[-1]
    served = context["fitness_now"]["best_efforts_vdot"]
    if pd.isna(expected):
        assert served is None
    else:
        assert served == pytest.approx(expected)
    assert context["fitness_now"]["vdot"] is not None or served is None


def test_context_fitness_peak_is_the_series_highest_value_in_two_years(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths
) -> None:
    newest = _newest_run(ingested_store)
    series = read_fitness_series(ingested_store)
    local = _local_dates(ingested_store)
    top = series.loc[series["best_efforts_vdot"].idxmax()]
    peak = _context(cur, ingested_store, newest + timedelta(days=1))["fitness_peak"]
    assert peak["best_efforts_vdot"] == pytest.approx(top["best_efforts_vdot"])
    assert str(peak["local_date"]) == str(local[top["activity_id"]])
    # Two years and a day after the newest run, nothing is recent enough.
    assert _context(cur, ingested_store, newest + timedelta(days=732))["fitness_peak"] is None


def test_context_records_carry_the_fitness_in_force_on_their_day(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths
) -> None:
    context = _context(cur, ingested_store, _newest_run(ingested_store) + timedelta(days=1))
    local = _local_dates(ingested_store)
    series = read_fitness_series(ingested_store)
    series["local_date"] = [local[a] for a in series["activity_id"]]
    series = series.sort_values(["start_time_utc", "activity_id"])

    assert context["records"], "the fixtures must hold records for this to mean anything"
    assert all(record["distance_m"] >= 1000.0 for record in context["records"])
    checked = 0
    for record in context["records"]:
        day = date.fromisoformat(record["local_date"])
        assert day == local[record["activity_id"]]
        then = series[series["local_date"] <= day].iloc[-1]
        assert record["fitness_then"]["vdot"] == then["vdot"]
        assert record["fitness_then"]["hr_vo2max_smoothed"] == then["hr_vo2max_smoothed"]
        checked += record["fitness_then"]["vdot"] is not None
    assert checked, "at least one record must carry a VDOT"


def test_context_records_carry_the_age_grade_the_api_serves(
    ingested_store: Paths, api_client: TestClient
) -> None:
    settings.write(ingested_store, "default", settings.AthleteSettings(birth_date=date(1990, 1, 1)))
    assert recompute(ingested_store).errors == []
    con = connect(ingested_store)
    try:
        context = _context(con, ingested_store, _newest_run(ingested_store) + timedelta(days=1))
    finally:
        con.close()
    served = {
        r["distance_key"]: r["age_grade"] for r in api_client.get("/api/records").json()["items"]
    }
    graded = [r for r in context["records"] if r["age_grade"] is not None]
    assert graded, "a graded store must grade at least one record at a prediction distance"
    for record in context["records"]:
        assert record["age_grade"] == served[record["distance_key"]]


def test_fitness_on_a_day_before_any_run_is_all_none(cur: duckdb.DuckDBPyConnection) -> None:
    assert queries.fitness_on(cur, on=date(2000, 1, 1)) == {
        "hr_vo2max_smoothed": None,
        "best_efforts_vdot": None,
        "vdot": None,
        "garmin_vo2max": None,
    }


def test_context_reports_how_old_the_newest_run_is(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths
) -> None:
    newest = _newest_run(ingested_store)
    context = _context(cur, ingested_store, newest + timedelta(days=10))
    assert context["generated_for"] == (newest + timedelta(days=10)).isoformat()
    # The fixtures are single-run files, which carry no resting heart rate.
    # The load is measured through the newest run and decayed for ten days.
    assert context["freshness"] == {
        "newest_run_local_date": newest.isoformat(),
        "days_since_newest_run": 10,
        "resting_hr_measured_through": None,
        "days_since_resting_hr": None,
        "load_measured_through": newest.isoformat(),
        "load_decay_warning": decay_warning(newest),
    }
    # Ten days on, every fixture run is still inside the 84-day window.
    assert len(context["recent_runs"]) == len(_local_dates(ingested_store))


def test_recent_runs_files_a_late_evening_run_under_its_local_day(
    ingested_store: Paths,
) -> None:
    """22:30Z at +01:00 is 23:30 on the 28th; 23:30Z is half past midnight on the 29th.

    The session runs in a timezone far from UTC so that a local date taken
    from the session's own rendering of the instant would land on the wrong
    day for both.
    """
    stored = read_activities(ingested_store)
    late, later = (str(a) for a in stored["activity_id"].iloc[:2])
    for activity_id, instant in ((late, "2026-03-28T22:30:00Z"), (later, "2026-03-28T23:30:00Z")):
        row = stored["activity_id"] == activity_id
        stored.loc[row, "start_time_utc"] = pd.Timestamp(instant)
        stored.loc[row, "utc_offset_s"] = 3600
    upsert_activities(ingested_store, stored)

    con = connect(ingested_store)
    try:
        con.execute("SET TimeZone = 'Pacific/Auckland'")
        rows = queries.recent_runs(con, since=date(2026, 3, 28), through=date(2026, 3, 29))
        through_first = queries.recent_runs(con, since=date(2026, 3, 28), through=date(2026, 3, 28))
    finally:
        con.close()
    days = {row["activity_id"]: row["local_date"] for row in rows}
    assert days[late] == date(2026, 3, 28)
    assert days[later] == date(2026, 3, 29)
    # A run after ``through`` is left out, as the context's freshness leaves it out.
    assert [row["activity_id"] for row in through_first] == [late]
    assert [row["local_date"] for row in rows] == sorted(row["local_date"] for row in rows)


def test_recent_runs_carry_the_fields_a_plan_is_judged_on(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths
) -> None:
    rows = queries.recent_runs(cur, since=date(2000, 1, 1), through=date(2100, 1, 1))
    assert len(rows) == len(_local_dates(ingested_store))
    for row in rows:
        assert set(row) == {
            "activity_id",
            "local_date",
            "distance_m",
            "moving_time_s",
            "session_time_s",
            "avg_speed_mps",
            "avg_hr_bpm",
            "max_hr_bpm",
            "indoor",
            "tags",
            "zone_time_s",
            "decoupling_pct",
            "longest_prior_30d_m",
            "longest_prior_30d_ratio",
            "trimp",
            "trimp_estimated",
            "hr_left_out_s",
            "rest_from_setting",
            "estimated_zone_s",
            "laps",
        }
        assert isinstance(row["tags"], list) and row["tags"]
        assert isinstance(row["zone_time_s"], list)
        # The five fixtures fall within 30 days of the first, so the store
        # cannot know their longest prior run; see test_run_spike.py for
        # the values themselves.
        assert row["longest_prior_30d_m"] is None
        assert row["longest_prior_30d_ratio"] is None
    assert any(row["zone_time_s"] for row in rows)
    stood = next(row for row in rows if row["activity_id"] == "6116b2e90f551a6c")
    assert stood["moving_time_s"] == pytest.approx(3181.0)
    assert stood["session_time_s"] == pytest.approx(3318.0)


def test_recent_runs_carry_each_laps_peak_heart_rate(
    cur: duckdb.DuckDBPyConnection, api_client: TestClient
) -> None:
    """A rep is judged by its peak, so every lap carries ``max_hr_bpm`` as the
    activity page serves it, and nothing positional."""
    rows = queries.recent_runs(cur, since=date(2000, 1, 1), through=date(2100, 1, 1))
    fields = {
        "lap_index",
        "trigger",
        "elapsed_time_s",
        "distance_m",
        "avg_speed_mps",
        "avg_hr_bpm",
        "max_hr_bpm",
    }
    for row in rows:
        served = api_client.get(f"/api/activities/{row['activity_id']}").json()
        assert row["max_hr_bpm"] == served["summary"]["max_hr_bpm"]
        assert row["laps"], "every fixture run is a FIT file with laps"
        assert [set(lap) for lap in row["laps"]] == [fields] * len(row["laps"])
        assert row["laps"] == [{k: lap[k] for k in fields} for lap in served["laps"]]
        for lap in row["laps"]:
            if lap["avg_hr_bpm"] is not None:
                assert lap["max_hr_bpm"] >= lap["avg_hr_bpm"]


def test_context_trends_are_the_served_trends_of_the_last_twelve_weeks(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths, api_client: TestClient
) -> None:
    newest = _newest_run(ingested_store)
    served = api_client.get("/api/trends").json()
    context = _context(cur, ingested_store, newest + timedelta(days=1))
    assert context["trends"]["references"] == served["references"]
    assert context["trends"]["items"] == served["items"]

    far = _context(cur, ingested_store, newest + timedelta(days=200))
    assert far["trends"]["references"] == served["references"]
    assert far["trends"]["items"] == []


def test_context_weekly_volume_is_26_weeks_ending_with_today(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths
) -> None:
    today = _newest_run(ingested_store) + timedelta(days=3)
    weekly = _context(cur, ingested_store, today)["weekly"]
    starts = [date.fromisoformat(week["period_start"]) for week in weekly]
    this_monday = today - timedelta(days=today.weekday())
    assert starts[-1] == this_monday
    assert len(starts) <= 26
    assert starts[0] >= this_monday - timedelta(weeks=25)
    assert sum(week["runs"] for week in weekly) == len(_local_dates(ingested_store))


def _add_other_sports(paths: Paths, rows: list[dict[str, Any]]) -> None:
    """Each of ``rows`` stored as a copy of the first fixture run with its fields replaced."""
    stored = read_activities(paths)
    template = stored.iloc[[0]]
    added = []
    for fields in rows:
        row = template.copy()
        for name, value in fields.items():
            row[name] = value
        added.append(row)
    upsert_activities(paths, pd.concat([stored, *added], ignore_index=True))


def test_other_sports_are_empty_in_a_store_of_runs(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths
) -> None:
    context = _context(cur, ingested_store, _newest_run(ingested_store) + timedelta(days=1))
    assert context["recent_runs"]
    assert context["other_sports"] == []


def test_other_sports_hold_the_window_oldest_first_without_runs_or_walks(
    ingested_store: Paths,
) -> None:
    """Every other sport from 84 days before today through it, as the calendar's cards show it.

    The gym at 23:30Z at +01:00 is half past midnight on the next local day,
    and records no distance; the ride has no timer, so its time is the
    elapsed time. A walk is left out, as the calendar leaves it out, and so
    is anything outside the window.
    """
    today = date(2026, 9, 30)
    _add_other_sports(
        ingested_store,
        [
            {
                "activity_id": "gym",
                "start_time_utc": pd.Timestamp("2026-09-20T23:30:00Z"),
                "utc_offset_s": 3600,
                "sport": "training",
                "recorded_sport": "training",
                "sub_sport": "strength_training",
                "distance_m": 0.0,
                "timer_time_s": 3000.0,
                "elapsed_time_s": 3300.0,
                "avg_hr_bpm": 110.0,
                "max_hr_bpm": 150.0,
            },
            {
                "activity_id": "ride",
                "start_time_utc": pd.Timestamp("2026-09-10T08:00:00Z"),
                "utc_offset_s": 7200,
                "sport": "cycling",
                "recorded_sport": "cycling",
                "sub_sport": "road",
                "distance_m": 30000.0,
                "timer_time_s": None,
                "elapsed_time_s": 4000.0,
                "avg_hr_bpm": 130.0,
                "max_hr_bpm": 160.0,
            },
            {
                "activity_id": "walk",
                "start_time_utc": pd.Timestamp("2026-09-15T08:00:00Z"),
                "sport": "walking",
                "recorded_sport": "walking",
            },
            {
                "activity_id": "before",
                "start_time_utc": pd.Timestamp("2026-07-07T12:00:00Z"),
                "utc_offset_s": 0,
                "sport": "tennis",
                "recorded_sport": "tennis",
            },
            {
                "activity_id": "first",
                "start_time_utc": pd.Timestamp("2026-07-08T12:00:00Z"),
                "utc_offset_s": 0,
                "sport": "tennis",
                "recorded_sport": "tennis",
                "sub_sport": None,
                "distance_m": None,
                "avg_hr_bpm": None,
                "max_hr_bpm": None,
            },
            {
                "activity_id": "after",
                "start_time_utc": pd.Timestamp("2026-10-01T06:00:00Z"),
                "utc_offset_s": 0,
                "sport": "hiking",
                "recorded_sport": "hiking",
            },
        ],
    )
    con = connect(ingested_store)
    try:
        con.execute("SET TimeZone = 'Pacific/Auckland'")
        context = _context(con, ingested_store, today)
    finally:
        con.close()
    assert today - timedelta(days=84) == date(2026, 7, 8)
    others = context["other_sports"]
    assert [o["activity_id"] for o in others] == ["first", "ride", "gym"]
    first, ride, gym = others
    assert gym == {
        "activity_id": "gym",
        "local_date": "2026-09-21",
        "sport": "training",
        "sub_sport": "strength_training",
        "duration_s": 3000.0,
        "distance_m": None,
        "avg_hr_bpm": 110.0,
        "max_hr_bpm": 150.0,
        "trimp": None,
    }
    assert (ride["local_date"], ride["duration_s"], ride["distance_m"]) == (
        "2026-09-10",
        4000.0,
        30000.0,
    )
    assert first["local_date"] == "2026-07-08"
    assert (first["distance_m"], first["avg_hr_bpm"], first["max_hr_bpm"]) == (None, None, None)
    json.dumps(context, allow_nan=False)


def test_a_hiit_session_in_other_sports_carries_its_trimp(tmp_path: Path) -> None:
    """A HIIT session counts towards the load, so the plan's author sees its share.

    The gym session beside it does not count, and its ``trimp`` is null
    rather than 0: it was not weighed, not weighed as effortless.
    """
    paths = Paths(root=tmp_path)
    write_store(paths)
    write_session(paths, "h1", 3, "hiit", 160.0)
    write_session(paths, "gym", 3.1, "training", 110.0)
    assert recompute(paths).errors == []
    con = connect(paths)
    try:
        loads = {r["activity_id"]: r for r in queries.run_loads(con, since=None, through=None)}
        context = _context(con, paths, date(2026, 6, 8))
    finally:
        con.close()
    others = {o["activity_id"]: o for o in context["other_sports"]}
    assert others["h1"]["trimp"] == pytest.approx(loads["h1"]["trimp"])
    assert others["h1"]["trimp"] > 0
    assert others["gym"]["trimp"] is None


def test_context_is_json_serialisable(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths
) -> None:
    context = _context(cur, ingested_store, _newest_run(ingested_store) + timedelta(days=1))
    assert set(context) == {
        "generated_for",
        "freshness",
        "profile",
        "zones",
        "load",
        "recent_runs",
        "other_sports",
        "weekly",
        "predictions",
        "records",
        "fitness_now",
        "fitness_peak",
        "trends",
        "plan",
        "athlete_log",
    }
    json.dumps(context, allow_nan=False)
    assert context["plan"] is None
    assert context["profile"]["max_hr_bpm"] is not None
    assert context["profile"]["zone_boundaries_bpm"] == queries.current_zone_boundaries(cur)


def _on_series(draft: PlanDraft, context: dict[str, Any]) -> PlanDraft:
    """``draft`` with every week's expected VDOT at the series' value, where check 21 looks."""
    start = context["fitness_now"]["best_efforts_vdot"]
    data = draft.model_dump()
    for week in data["weeks"]:
        week["expected_vdot"] = start if start is not None else week["expected_vdot"]
    return PlanDraft.model_validate(data)


def test_context_carries_the_active_plan(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths
) -> None:
    today = _newest_run(ingested_store) + timedelta(days=1)
    store = PlanStore(ingested_store)
    draft = five_week_draft(goal=five_week_draft().goal.model_dump() | {"goal_id": "5k-2027-03-13"})
    seen = build_context(cur, today=today, store=store, log=AthleteLog())
    store.propose(_on_series(draft, seen), seen, now=datetime(2026, 11, 14, 12, 0, tzinfo=UTC))

    context = build_context(cur, today=today, store=store, log=AthleteLog())
    assert context["plan"]["goal_id"] == "5k-2027-03-13"
    assert context["plan"]["accepted"] is None
    assert context["plan"]["pending"]["goal"]["goal_id"] == "5k-2027-03-13"
    assert context["plan"]["pending_new_goal"] is None
    assert context["plan"]["checkpoints_without_result"] == []
    json.dumps(context, allow_nan=False)

    store.accept("5k-2027-03-13")
    accepted = build_context(cur, today=today, store=store, log=AthleteLog())["plan"]
    assert accepted["accepted"]["goal"]["goal_id"] == "5k-2027-03-13"
    assert accepted["pending"] is None


def test_context_shows_a_new_goal_proposed_while_another_is_active(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths
) -> None:
    today = _newest_run(ingested_store) + timedelta(days=1)
    store = PlanStore(ingested_store)
    base = five_week_draft().goal.model_dump()
    now = datetime(2026, 11, 14, 12, 0, tzinfo=UTC)
    seen = build_context(cur, today=today, store=store, log=AthleteLog())
    store.propose(
        _on_series(five_week_draft(goal=base | {"goal_id": "5k-2027-03-13"}), seen),
        seen,
        now=now,
    )
    store.accept("5k-2027-03-13")
    seen = build_context(cur, today=today, store=store, log=AthleteLog())
    store.propose(
        _on_series(five_week_draft(goal=base | {"goal_id": "10k-2027-03-01"}), seen),
        seen,
        now=now + timedelta(days=1),
    )

    plan = build_context(cur, today=today, store=store, log=AthleteLog())["plan"]
    assert plan["goal_id"] == "5k-2027-03-13"
    assert plan["accepted"]["goal"]["goal_id"] == "5k-2027-03-13"
    assert plan["pending"] is None
    assert plan["pending_new_goal"]["goal"]["goal_id"] == "10k-2027-03-01"

    store.reject("10k-2027-03-01")
    assert (
        build_context(cur, today=today, store=store, log=AthleteLog())["plan"]["pending_new_goal"]
        is None
    )


def test_context_lists_the_recent_best_effort_at_every_distance(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths
) -> None:
    context = _context(cur, ingested_store, _newest_run(ingested_store) + timedelta(days=1))
    listed = context["predictions"]["recent_best_efforts"]
    expected = [
        row
        for row in queries.recent_eligible_efforts(cur, window_days=PREDICTION_WINDOW_DAYS)
        if row["distance_m"] >= 1000
    ]
    assert listed, "the fixtures must hold a recent effort for this to mean anything"
    assert [e["distance_key"] for e in listed] == [r["distance_key"] for r in expected]
    assert [e["distance_m"] for e in listed] == sorted(e["distance_m"] for e in listed)
    dates = _local_dates(ingested_store)
    for entry, row in zip(listed, expected, strict=True):
        assert entry["elapsed_time_s"] == row["elapsed_time_s"]
        assert entry["distance_m"] == row["distance_m"]
        assert entry["activity_id"] in dates.index
        assert entry["local_date"] == dates[entry["activity_id"]].isoformat()


#: The synthetic store's runs, as local days: each starts 23:30Z at UTC+1.
SYNTH_DAY = {"a1": date(2026, 6, 2), "a3": date(2026, 6, 4), "b1": date(2026, 6, 6)}


def _synthetic_store(root: Path, extra: list[tuple[str, int, float, float | None]]) -> Paths:
    paths = Paths(root=root)
    write_store(paths, extra)
    assert recompute(paths).errors == []
    return paths


@pytest.fixture
def synthetic(tmp_path: Path) -> Iterator[tuple[Paths, duckdb.DuckDBPyConnection]]:
    paths = _synthetic_store(tmp_path, [])
    con = connect(paths)
    try:
        yield paths, con
    finally:
        con.close()


def test_context_carries_zones_and_daily_load(
    synthetic: tuple[Paths, duckdb.DuckDBPyConnection],
) -> None:
    paths, con = synthetic
    today = date(2026, 6, 10)
    context = _context(con, paths, today)
    zones = context["zones"]
    assert zones["lthr_bpm"] == 180.0
    assert zones["boundaries_bpm"] == pytest.approx([153.0, 162.0, 171.0, 180.0])
    assert sorted(r["activity_id"] for r in zones["readings"]) == ["a1", "a2", "a3"]
    stored = queries.load_days(con, since=today - timedelta(days=84), through=today)
    assert stored
    # The stored days as they are, then the days after the last run through
    # today, decayed, which is what the API serves for the same dates.
    expected = load_series(con, since=today - timedelta(days=84), through=today, today=today)
    assert [r["decayed"] for r in expected.days] == [False] * len(stored) + [True] * (
        len(expected.days) - len(stored)
    )
    assert expected.days[-1]["local_date"] == today
    # The skill reads the rolling distance, so the day's own is left out.
    assert context["load"] == _json_ready_rows(
        [{k: v for k, v in row.items() if k != "distance_m"} for row in expected.days]
    )
    assert set(context["load"][0]) == {
        "local_date",
        "trimp",
        "trimp_running",
        "ctl",
        "atl",
        "form",
        "distance_7d_m",
        "decayed",
    }
    freshness = context["freshness"]
    assert freshness["load_measured_through"] == stored[-1]["local_date"].isoformat()
    assert "fatigue is understated" in freshness["load_decay_warning"]


def test_context_on_the_last_run_day_has_nothing_decayed(
    synthetic: tuple[Paths, duckdb.DuckDBPyConnection],
) -> None:
    paths, con = synthetic
    last = queries.load_measured_through(con)
    assert last is not None
    context = _context(con, paths, last)
    assert not any(row["decayed"] for row in context["load"])
    assert context["freshness"]["load_measured_through"] == last.isoformat()
    assert context["freshness"]["load_decay_warning"] is None


def test_context_zones_carry_trimp_per_minute(
    synthetic: tuple[Paths, duckdb.DuckDBPyConnection],
) -> None:
    paths, con = synthetic
    today = date(2026, 6, 10)
    zones = _context(con, paths, today)["zones"]
    expected = queries.trimp_per_minute_by_zone(
        con, since=today - timedelta(days=84), through=today
    )
    assert len(zones["trimp_per_minute"]) == 5
    assert zones["trimp_per_minute"] == expected
    assert any(v is not None for v in expected)
    # A window with no run gives five nulls, not a missing key.
    later = _context(con, paths, date(2027, 1, 1))["zones"]
    assert later["trimp_per_minute"] == [None] * 5


def test_propose_stamps_five_trimp_per_minute_values(
    synthetic: tuple[Paths, duckdb.DuckDBPyConnection],
) -> None:
    paths, con = synthetic
    store = PlanStore(paths)
    context = build_context(con, today=date(2026, 6, 10), store=store, log=AthleteLog())
    draft = _on_series(five_week_draft(), context)
    version = store.propose(draft, context, now=datetime(2026, 6, 10, 12, 0, tzinfo=UTC))
    stamped = version.provenance.trimp_per_minute
    assert stamped is not None
    assert len(stamped) == 5
    assert stamped == context["zones"]["trimp_per_minute"]
    assert any(v is not None for v in stamped)


def _json_ready_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{**row, "local_date": row["local_date"].isoformat()} for row in rows]


def test_context_zones_is_null_without_an_estimate(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths
) -> None:
    context = _context(cur, ingested_store, _newest_run(ingested_store) + timedelta(days=1))
    assert context["zones"] is None


def test_recent_runs_carry_trimp_and_estimated_zones(
    synthetic: tuple[Paths, duckdb.DuckDBPyConnection],
) -> None:
    paths, con = synthetic
    runs = {r["activity_id"]: r for r in _context(con, paths, date(2026, 6, 10))["recent_runs"]}
    stored = {r["activity_id"]: r for r in queries.run_loads(con, since=None, through=None)}
    assert runs["a3"]["trimp"] == stored["a3"]["trimp"] > 0
    assert len(runs["a3"]["estimated_zone_s"]) == 5
    assert runs["a3"]["estimated_zone_s"] == stored["a3"]["zone_seconds"]
    # No heart rate: no TRIMP and no zone seconds.
    assert runs["c1"]["trimp"] is None
    assert runs["c1"]["estimated_zone_s"] == []


def test_weekly_rows_carry_trimp(tmp_path: Path) -> None:
    # A run without heart rate two weeks after the others.
    paths = _synthetic_store(tmp_path, [("d1", 15, 3.0, None)])
    # A match beside that run, and one in the week without runs.
    write_session(paths, "t1", 8, "tennis", 160.0)
    write_session(paths, "t2", 16, "tennis", 160.0)
    assert recompute(paths).errors == []
    con = connect(paths)
    try:
        today = date(2026, 6, 24)
        weekly = {w["period_start"]: w for w in _context(con, paths, today)["weekly"]}
        expected = {
            w["period_start"]: w
            for w in queries.weekly_load(con, since=date(2026, 6, 1), through=today)
        }
    finally:
        con.close()
    first = weekly["2026-06-01"]
    assert first["trimp"] == expected[date(2026, 6, 1)]["trimp"] > 0
    assert first["zone_minutes"] == expected[date(2026, 6, 1)]["zone_minutes"]
    assert len(first["zone_minutes"]) == 5
    assert first["trimp_running"] == pytest.approx(first["trimp"])
    assert first["zone_minutes_running"] == first["zone_minutes"]
    # A week of runs without heart rate is unknown, a week without runs is
    # zero, and the matches in both count in the whole load alone.
    unknown, rested = weekly["2026-06-15"], weekly["2026-06-08"]
    assert unknown["runs"] == 1
    assert (unknown["trimp_running"], unknown["zone_minutes_running"]) == (None, None)
    assert (rested["trimp_running"], rested["zone_minutes_running"]) == (0.0, [0.0] * 5)
    assert unknown["trimp"] > 0 and rested["trimp"] > 0
    assert sum(unknown["zone_minutes"]) > 0 and sum(rested["zone_minutes"]) > 0


def test_context_reports_how_old_the_measured_resting_heart_rate_is(tmp_path: Path) -> None:
    """The newest measured resting day on or before today, and each run's fallback.

    One measured day 90 days before a1's local day: a1 carries its rest
    forward, every later run falls back to the device setting, and a measured
    day after today is not counted.
    """
    paths = Paths(root=tmp_path)
    write_store(paths)
    measured = SYNTH_DAY["a1"] - timedelta(days=90)
    write_resting(paths, 46.0, [measured])
    write_resting(paths, 44.0, [date(2026, 7, 1)])
    assert recompute(paths).errors == []
    con = connect(paths)
    try:
        context = _context(con, paths, date(2026, 6, 10))
    finally:
        con.close()
    freshness = context["freshness"]
    assert freshness["resting_hr_measured_through"] == measured.isoformat()
    assert freshness["days_since_resting_hr"] == (date(2026, 6, 10) - measured).days
    flags = {r["activity_id"]: r["rest_from_setting"] for r in context["recent_runs"]}
    assert flags == {"a1": False, "a2": True, "a3": True, "b1": True, "c1": True}


def test_context_carries_the_athlete_log_across_goals_and_each_runs_effort(
    cur: duckdb.DuckDBPyConnection, ingested_store: Paths
) -> None:
    """Every body entry, whatever goal is active, and the RPE of each recent run that has one."""
    today = _newest_run(ingested_store) + timedelta(days=1)
    dates = _local_dates(ingested_store)
    newest_id = str(dates.idxmax())
    now = datetime(2026, 12, 4, 19, 0, tzinfo=UTC)
    log = AthleteLog()
    for on, status, severity in (
        (date(2025, 3, 1), "injury", 7),
        (date(2025, 4, 2), "resolved", 0),
        (today + timedelta(days=1), "niggle", 2),
    ):
        log, _ = athlete_log.add_entry(
            log, on=on, site="left calf", status=status, severity=severity, note=None, now=now
        )
    log, _ = athlete_log.set_effort(
        log, activity_id=newest_id, rpe=8, note="last rep hard", now=now
    )

    context = build_context(cur, today=today, store=PlanStore(ingested_store), log=log)

    # An entry a year before the recent runs' window is kept; one after today is not.
    assert [e["id"] for e in context["athlete_log"]["entries"]] == ["2025-03-01-1", "2025-04-02-1"]
    assert context["athlete_log"]["entries"][0]["severity"] == 7
    by_id = {r["activity_id"]: r for r in context["recent_runs"]}
    assert (by_id[newest_id]["rpe"], by_id[newest_id]["rpe_note"]) == (8, "last rep hard")
    others = [r for r in context["recent_runs"] if r["activity_id"] != newest_id]
    assert others and all(r["rpe"] is None and r["rpe_note"] is None for r in others)
    json.dumps(context, allow_nan=False)


def test_plan_context_reads_what_log_wrote(ingested_store: Paths) -> None:
    runner = CliRunner()
    root = ["--root", str(ingested_store.root)]
    logged = runner.invoke(
        app, ["log", "niggle", "--site", "knee", "--severity", "2", "--date", "2026-08-27", *root]
    )
    assert logged.exit_code == 0, logged.output
    printed = runner.invoke(app, ["plan", "context", "--today", "2026-08-29", *root])
    assert printed.exit_code == 0, printed.output
    entries = json.loads(printed.stdout)["athlete_log"]["entries"]
    assert [(e["site"], e["status"]) for e in entries] == [("knee", "niggle")]
