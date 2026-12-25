from datetime import date
from typing import Any

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from activity_analysis.api.main import create_app
from activity_analysis.api.routers import overview as overview_router
from activity_analysis.config import Paths
from activity_analysis.store.writer import (
    read_activities,
    read_activity_metrics,
    read_athlete_profile,
    read_hr_histogram,
    upsert_activities,
    write_activity_metrics,
    write_athlete_profile,
    write_hr_histogram,
)


def test_the_overview_buckets_runs_into_weeks_and_months(api_client: TestClient):
    body = api_client.get("/api/overview").json()
    assert sum(w["runs"] for w in body["weeks"]) == 5
    assert sum(m["runs"] for m in body["months"]) == 5


def test_the_fixtures_fall_in_the_two_weeks_they_were_run_in(api_client: TestClient):
    """Bucketed on local date, not on the UTC instant.

    Only the weeks holding a run are compared. The series is dense, so it also
    carries a zero bucket for every week between the fixtures and whichever
    week the test happens to run in, which is not what this test is about.
    """
    weeks = {
        w["period_start"]: w["runs"]
        for w in api_client.get("/api/overview").json()["weeks"]
        if w["runs"]
    }
    assert weeks == {"2026-08-17": 2, "2026-08-24": 3}


def test_the_overview_and_the_detail_view_agree_on_moving_time(api_client: TestClient):
    """One field name, one definition.

    The canonical ``moving_time_s`` column holds the device's timer time,
    which counts the device's own auto-pause rather than this project's pause
    rule, so summing it here would answer a different question from the one
    ``derived.metrics.moving_time_s`` answers for the same runs.
    """
    items = api_client.get("/api/activities", params={"limit": 200}).json()["items"]
    per_activity = sum(
        api_client.get(f"/api/activities/{item['activity_id']}").json()["derived"]["metrics"][
            "moving_time_s"
        ]
        for item in items
    )
    assert per_activity > 0

    body = api_client.get("/api/overview").json()
    assert sum(week["moving_time_s"] for week in body["weeks"]) == pytest.approx(per_activity)
    assert sum(month["moving_time_s"] for month in body["months"]) == pytest.approx(per_activity)


def _period_seconds(period: dict[str, Any]) -> float:
    return float(sum(zone["seconds_s"] for zone in period["zones"]))


def test_the_overview_serves_zone_time_without_inventing_boundaries(
    api_client: TestClient,
):
    body = api_client.get("/api/overview").json()
    weeks = body["zone_periods"]["weeks"]
    assert weeks
    zones = [zone for week in weeks for zone in week["zones"]]
    assert all(zone["seconds_s"] >= 0 for zone in zones)
    assert all(set(zone) == {"zone_index", "seconds_s"} for zone in zones)
    assert isinstance(body["zone_boundaries_bpm"], list)


#: Synthetic zone settings for the zone series tests: two boundaries, so zone
#: 0 below 100 bpm, zone 1 from 100 to 150 and zone 2, open-ended, at or
#: above 150.
_BOUNDARIES = (100.0, 150.0)


def _write_boundaries(paths: Paths, *versions: tuple[str, tuple[float, ...] | None]) -> None:
    """Replace the athlete's zone settings, one row per date they took effect."""
    row = read_athlete_profile(paths).iloc[[0]]
    frames = []
    for effective_from, boundaries in versions:
        frame = row.copy()
        frame["effective_from"] = pd.Timestamp(effective_from, tz="UTC")
        frame["hr_zone_boundaries"] = [None if boundaries is None else list(boundaries)]
        frames.append(frame)
    write_athlete_profile(paths, pd.concat(frames, ignore_index=True))


def _write_seconds(paths: Paths, seconds: dict[str, dict[int, float]]) -> None:
    """Replace ``hr_histogram`` with the given seconds at each bpm per run."""
    version = int(read_hr_histogram(paths)["analysis_version"].iloc[0])
    rows = [
        {"activity_id": run, "hr_bpm": bpm, "seconds_s": value, "analysis_version": version}
        for run, by_bpm in seconds.items()
        for bpm, value in by_bpm.items()
    ]
    write_hr_histogram(paths, pd.DataFrame(rows).astype({"hr_bpm": "int16"}))


def _write_zones(paths: Paths, seconds: dict[str, tuple[float, float, float]]) -> None:
    """The given seconds in zones 0, 1 and 2 of ``_BOUNDARIES`` per run."""
    _write_boundaries(paths, ("2020-01-01", _BOUNDARIES))
    _write_seconds(
        paths, {run: dict(zip((99, 100, 150), row, strict=True)) for run, row in seconds.items()}
    )


def _runs_oldest_first(paths: Paths) -> list[str]:
    stored = read_activities(paths).sort_values("start_time_utc")
    return [str(a) for a in stored["activity_id"]]


def _zone_periods(paths: Paths) -> dict[str, list[dict[str, Any]]]:
    with TestClient(create_app(paths), base_url="http://localhost") as client:
        body: dict[str, list[dict[str, Any]]] = client.get("/api/overview").json()["zone_periods"]
    return body


def _by_zone(period: dict[str, Any]) -> dict[int, float]:
    return {zone["zone_index"]: zone["seconds_s"] for zone in period["zones"]}


def test_zone_time_is_summed_per_week_month_and_year(
    ingested_store: Paths, as_of_month_end: None
) -> None:
    """Each run's seconds land in the period it was run in, zone by zone.

    Two fixtures fall in the week of 2026-08-17 and three in the week of
    2026-08-24, all in August 2026. Run ``k`` holds ``k`` seconds in zone 0
    and ``10 k`` in zone 1, so every expected sum is a sum of known integers.
    """
    runs = _runs_oldest_first(ingested_store)
    _write_zones(
        ingested_store,
        {run: (float(k), 10.0 * k, 1000.0) for k, run in enumerate(runs, start=1)},
    )

    series = _zone_periods(ingested_store)

    weeks = {week["period_start"]: _by_zone(week) for week in series["weeks"]}
    assert weeks == {
        "2026-08-17": {0: 1 + 2, 1: 10 + 20},
        "2026-08-24": {0: 3 + 4 + 5, 1: 30 + 40 + 50},
        # Today's week, with no run yet: a row of zeros, not a gap.
        "2026-08-31": {0: 0.0, 1: 0.0},
    }
    assert [_by_zone(month) for month in series["months"]] == [{0: 15, 1: 150}]
    assert [year["period_start"] for year in series["years"]] == ["2026-01-01"]
    assert [_by_zone(year) for year in series["years"]] == [{0: 15, 1: 150}]


def test_the_band_above_the_last_boundary_is_not_served(
    ingested_store: Paths, as_of_month_end: None
) -> None:
    """The one zone with no upper edge is time above the configured maximum.

    It holds 1000 s in every run here, and no period carries its index or
    its seconds. Zone 0, open-ended at the bottom instead, is served.
    """
    runs = _runs_oldest_first(ingested_store)
    _write_zones(ingested_store, dict.fromkeys(runs, (5.0, 5.0, 1000.0)))

    series = _zone_periods(ingested_store)

    for name in ("weeks", "months", "years"):
        for period in series[name]:
            assert [zone["zone_index"] for zone in period["zones"]] == [0, 1]
    assert sum(_period_seconds(month) for month in series["months"]) == 50.0


def test_runs_without_zone_time_are_counted_apart(
    ingested_store: Paths, as_of_month_end: None
) -> None:
    """A run with no heart rate, or none in a served zone, has nothing to stack.

    The week of 2026-08-17 holds two runs: one with zone time and one with no
    heart rate. The week of 2026-08-24 holds three wholly above the last
    boundary, which must not read as a week off without saying so.
    """
    first, _second, *rest = _runs_oldest_first(ingested_store)
    _write_zones(
        ingested_store,
        {first: (10.0, 10.0, 0.0), **{run: (0.0, 0.0, 60.0) for run in rest}},
    )

    weeks = {week["period_start"]: week for week in _zone_periods(ingested_store)["weeks"]}

    assert (weeks["2026-08-17"]["runs"], weeks["2026-08-17"]["runs_with_zone_time"]) == (2, 1)
    assert (weeks["2026-08-24"]["runs"], weeks["2026-08-24"]["runs_with_zone_time"]) == (3, 0)
    assert (weeks["2026-08-31"]["runs"], weeks["2026-08-31"]["runs_with_zone_time"]) == (0, 0)


def test_every_month_is_read_on_the_boundaries_in_force_now(
    ingested_store: Paths, as_of_month_end: None
) -> None:
    """An edit to the watch's zones is not a change in the training.

    Two runs of the same 140 bpm, one either side of an edit that lifts the
    top of zone 1 from 130 to 150: both are zone 1 as the zones stand now.
    """
    first, *_, last = _runs_oldest_first(ingested_store)
    _write_boundaries(
        ingested_store, ("2020-01-01", (90.0, 130.0, 200.0)), ("2026-08-26", (100.0, 150.0, 200.0))
    )
    _write_seconds(ingested_store, {first: {140: 600.0}, last: {140: 600.0}})

    weeks = {
        week["period_start"]: _by_zone(week) for week in _zone_periods(ingested_store)["weeks"]
    }

    assert weeks["2026-08-17"] == weeks["2026-08-24"] == {0: 0.0, 1: 600.0, 2: 0.0}


def test_a_later_profile_without_zones_keeps_the_last_boundaries(
    ingested_store: Paths, as_of_month_end: None
) -> None:
    first = _runs_oldest_first(ingested_store)[0]
    _write_boundaries(ingested_store, ("2020-01-01", _BOUNDARIES), ("2026-08-26", None))
    _write_seconds(ingested_store, {first: {120: 60.0}})

    assert [_by_zone(month) for month in _zone_periods(ingested_store)["months"]] == [{0: 0, 1: 60}]


def test_a_store_without_zone_settings_has_no_zone_series(ingested_store: Paths) -> None:
    _write_boundaries(ingested_store, ("2020-01-01", None))
    assert _zone_periods(ingested_store) == {"weeks": [], "months": [], "years": []}


def test_the_zone_series_shares_the_volume_series_periods(ingested_store: Paths) -> None:
    """One run six weeks earlier opens a gap, and both series span it alike.

    The zone series reuses the volume series' span, so a chart of either can
    be read against the other period by period.
    """
    stored = read_activities(ingested_store)
    moved = str(stored.iloc[0]["activity_id"])
    stored.loc[stored["activity_id"] == moved, "start_time_utc"] -= pd.Timedelta(weeks=6)
    upsert_activities(ingested_store, stored)

    with TestClient(create_app(ingested_store), base_url="http://localhost") as client:
        body = client.get("/api/overview").json()

    for volume, zones in (("weeks", "weeks"), ("months", "months")):
        assert [p["period_start"] for p in body["zone_periods"][zones]] == [
            p["period_start"] for p in body[volume]
        ]
        assert [p["runs"] for p in body["zone_periods"][zones]] == [p["runs"] for p in body[volume]]
    empty = [week for week in body["zone_periods"]["weeks"] if week["runs"] == 0]
    assert len(empty) >= 3
    assert all(_period_seconds(week) == 0.0 and week["zones"] for week in empty)


def test_the_year_series_starts_on_the_first_of_january(api_client: TestClient) -> None:
    years = api_client.get("/api/overview").json()["zone_periods"]["years"]
    assert years
    assert all(year["period_start"].endswith("-01-01") for year in years)


def test_the_overview_reports_streak_and_consistency(api_client: TestClient):
    body = api_client.get("/api/overview").json()
    assert body["streak"]["current_weeks"] >= 0
    assert body["streak"]["longest_weeks"] >= 2
    assert body["consistency"]["weeks_considered"] == 52
    assert 0 <= body["consistency"]["weeks_with_a_run"] <= 52


def test_the_overview_reports_the_span_of_the_history(api_client: TestClient):
    body = api_client.get("/api/overview").json()
    assert body["first_run_local_date"] == "2026-08-21"
    assert body["last_run_local_date"] == "2026-08-28"


def test_the_last_activity_date_counts_every_sport(ingested_store: Paths):
    """Where the store's history ends, whatever the athlete did last.

    The last run's date cannot say this: an athlete who stops running and
    keeps cycling has a history that continues past it. The latest fixture
    run is recast as a ride, so the two dates part.
    """
    stored = read_activities(ingested_store)
    latest = stored["start_time_utc"].idxmax()
    stored.loc[latest, "sport"] = "cycling"
    upsert_activities(ingested_store, stored)

    with TestClient(create_app(ingested_store), base_url="http://localhost") as client:
        body = client.get("/api/overview").json()

    assert body["last_activity_local_date"] == "2026-08-28"
    assert body["last_run_local_date"] < body["last_activity_local_date"]


def test_an_empty_store_has_an_overview_of_zeroes(empty_api_client: TestClient):
    body = empty_api_client.get("/api/overview").json()
    assert body["weeks"] == []
    assert body["months"] == []
    assert body["zone_periods"] == {"weeks": [], "months": [], "years": []}
    assert body["streak"]["current_weeks"] == 0
    assert body["consistency"]["weeks_with_a_run"] == 0
    assert body["first_run_local_date"] is None
    assert body["last_run_local_date"] is None
    assert body["last_activity_local_date"] is None


def _period_starts(client: TestClient, key: str) -> list[date]:
    body = client.get("/api/overview").json()[key]
    return [date.fromisoformat(bucket["period_start"]) for bucket in body]


def test_weekly_series_is_contiguous_by_iso_week(api_client: TestClient) -> None:
    """Consecutive entries are exactly seven days apart, so position indexes time."""
    weeks = _period_starts(api_client, "weeks")
    gaps = {(b - a).days for a, b in zip(weeks, weeks[1:], strict=False)}
    assert gaps <= {7}, f"non-weekly step in the series: {gaps}"


def test_weekly_series_starts_on_monday(api_client: TestClient) -> None:
    """ISO weeks, Monday to Sunday, matching analysis.consistency.week_start."""
    weeks = _period_starts(api_client, "weeks")
    assert all(w.weekday() == 0 for w in weeks)


def test_weekly_series_is_contiguous_across_a_manufactured_gap(ingested_store: Paths) -> None:
    """The shipped fixtures alone cannot exercise this fix.

    All five fixture activities fall in two adjacent ISO weeks
    (2026-08-17 and 2026-08-24), so there is no real gap between them: the
    dense and the sparse query return the same rows, and every test above
    passes whether or not the series is densified. Move one activity's start
    time six weeks earlier to open a real gap, then check the two properties
    the sparse implementation got wrong across it: the step stays seven days,
    and the weeks in between report zero runs and zero totals rather than
    vanishing.
    """
    stored = read_activities(ingested_store)
    moved = str(stored.iloc[0]["activity_id"])
    stored.loc[stored["activity_id"] == moved, "start_time_utc"] -= pd.Timedelta(weeks=6)
    upsert_activities(ingested_store, stored)

    with TestClient(create_app(ingested_store), base_url="http://localhost") as client:
        weeks = client.get("/api/overview").json()["weeks"]

    starts = [date.fromisoformat(w["period_start"]) for w in weeks]
    gaps = {(b - a).days for a, b in zip(starts, starts[1:], strict=False)}
    assert gaps == {7}, f"non-weekly step across the manufactured gap: {gaps}"

    empty = [w for w in weeks if w["runs"] == 0]
    assert len(empty) >= 3, f"expected at least three empty weeks, got {len(empty)}"
    assert all(w["distance_m"] == 0.0 and w["moving_time_s"] == 0.0 for w in empty)


def test_monthly_series_is_contiguous_by_calendar_month(api_client: TestClient) -> None:
    """Months densify through the same code path as weeks, so this is the real check.

    The brief's original monthly test asserted ``... or True``, which can
    never fail regardless of what the series holds. Contiguity is the
    property that actually matters: consecutive months are exactly one
    calendar month apart, with no skipped month even if the real store never
    happens to show a gap.
    """
    months = _period_starts(api_client, "months")
    for earlier, later in zip(months, months[1:], strict=False):
        assert later.year * 12 + later.month == earlier.year * 12 + earlier.month + 1


def test_empty_store_returns_an_empty_weekly_series(empty_api_client: TestClient) -> None:
    """An empty store is not an error, and generate_series over a NULL bound yields nothing."""
    body = empty_api_client.get("/api/overview").json()
    assert body["weeks"] == []
    assert body["months"] == []


#: A Monday whose ISO week runs into the next calendar month: the week
#: containing 2026-08-31 ends on Sunday 2026-09-06. Every date-dependent
#: assertion below pins this rather than reading the clock.
_MONTH_END_MONDAY = date(2026, 8, 31)


@pytest.fixture
def as_of_month_end(monkeypatch: pytest.MonkeyPatch) -> None:
    """Freeze the endpoint's notion of today on `_MONTH_END_MONDAY`."""
    monkeypatch.setattr(overview_router, "_today", lambda: _MONTH_END_MONDAY)


def test_the_monthly_series_stops_at_the_current_month(
    api_client: TestClient, as_of_month_end: None
) -> None:
    """The window's end is not the series' end.

    The row filter runs through the current week's Sunday, which here is
    2026-09-06, and truncating that to a month emitted a 2026-09 bucket with
    zero runs and zero totals while it was still August. A bar chart draws
    that as "no training in September", and a client reading the last element
    as "this month" reads 0. It recurs for up to six days at the end of most
    months.
    """
    months = _period_starts(api_client, "months")
    assert months[-1] == date(2026, 8, 1)
    assert date(2026, 9, 1) not in months


def test_the_weekly_series_still_runs_through_the_current_week(
    api_client: TestClient, as_of_month_end: None
) -> None:
    """Bounding the series on today rather than on Sunday must not shorten it.

    ``date_trunc('week', week_end(today))`` and ``date_trunc('week', today)``
    are the same Monday, so the weekly series is unchanged by the month fix.
    """
    weeks = _period_starts(api_client, "weeks")
    assert weeks[-1] == _MONTH_END_MONDAY


def _set_spikes(paths: Paths, spikes: dict[str, tuple[float | None, float | None]]) -> None:
    """Overwrite the stored spike columns of the named runs."""
    metrics = read_activity_metrics(paths)
    for activity_id, (longest, ratio) in spikes.items():
        row = metrics["activity_id"] == activity_id
        metrics.loc[row, "longest_prior_30d_m"] = longest
        metrics.loc[row, "longest_prior_30d_ratio"] = ratio
    write_activity_metrics(paths, metrics)


def _fixture_week_runs(paths: Paths) -> list[str]:
    """The three fixtures of the week starting 2026-08-24, oldest first."""
    stored = read_activities(paths).sort_values("start_time_utc")
    return [str(a) for a in stored["activity_id"].iloc[-3:]]


def test_the_longest_run_of_the_week_is_null_while_the_week_has_no_run(
    ingested_store: Paths, as_of_month_end: None
) -> None:
    # Today is Monday 2026-08-31, so the current week holds no fixture yet.
    with TestClient(create_app(ingested_store), base_url="http://localhost") as client:
        assert client.get("/api/overview").json()["this_week_longest_run"] is None


def test_the_longest_run_of_the_week_is_not_the_one_with_the_highest_ratio(
    ingested_store: Paths, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(overview_router, "_today", lambda: date(2026, 8, 28))
    distances = read_activities(ingested_store).set_index("activity_id")["distance_m"]
    week = sorted(_fixture_week_runs(ingested_store), key=lambda run: distances[run])
    shortest, longest = week[0], week[-1]
    _set_spikes(ingested_store, {shortest: (1000.0, 3.0), longest: (20000.0, 0.4)})
    with TestClient(create_app(ingested_store), base_url="http://localhost") as client:
        run = client.get("/api/overview").json()["this_week_longest_run"]
    assert run == {
        "activity_id": longest,
        "distance_m": pytest.approx(distances[longest]),
        "longest_prior_30d_m": 20000.0,
        "longest_prior_30d_ratio": 0.4,
    }


@pytest.mark.parametrize("today", [date(2026, 8, 25), date(2026, 8, 30)])
def test_the_last_four_weeks_are_compared_up_to_the_latest_activity(
    ingested_store: Paths, monkeypatch: pytest.MonkeyPatch, today: date
) -> None:
    """The latest is on Tuesday 2026-08-25, so the earlier span ends on Tuesday
    07-28, on that Tuesday and on the Sunday after it alike.

    Two fixtures move to that Tuesday and the Wednesday after it, and one to
    the first day of the earlier span, which gives the history its reach.
    """
    monkeypatch.setattr(overview_router, "_today", lambda: today)
    stored = read_activities(ingested_store).sort_values("start_time_utc")
    ids = [str(i) for i in stored["activity_id"]]
    moved = ["2026-07-06", "2026-07-28", "2026-07-29", "2026-08-03", "2026-08-25"]
    for activity_id, day, metres in zip(ids, moved, [8e3, 12e3, 5e3, 9e3, 14e3], strict=True):
        row = stored["activity_id"] == activity_id
        stored.loc[row, "start_time_utc"] = pd.Timestamp(f"{day}T09:00:00Z")
        stored.loc[row, "distance_m"] = metres
    upsert_activities(ingested_store, stored)

    with TestClient(create_app(ingested_store), base_url="http://localhost") as client:
        body = client.get("/api/overview").json()

    assert body["last_four_weeks"] == {
        "distance_m": 23_000.0,
        "change": {
            "earlier_distance_m": 20_000.0,
            "change_m": 3000.0,
            "change_ratio": pytest.approx(0.15),
        },
    }
    # The same total as the last four weekly buckets, which the bars draw.
    assert sum(week["distance_m"] for week in body["weeks"][-4:]) == 23_000.0


def test_a_history_of_under_eight_weeks_has_no_four_week_change(
    api_client: TestClient, as_of_month_end: None
) -> None:
    volume = api_client.get("/api/overview").json()["last_four_weeks"]
    assert volume["distance_m"] > 0
    assert volume["change"] is None
