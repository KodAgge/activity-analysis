"""The records endpoint, and the eligibility rule it must not get wrong.

The rule is the analysis layer's, stated in docs/reference/derived-layer.md
under "Records exclude the efforts the best-efforts invariant above says they
must": a treadmill effort's distance comes from an uncalibrated footpod, and
an effort flagged ``contains_jump`` was credited metres nobody ran. Both are
excluded, and both must be *explicitly* false rather than merely not true,
because a null means "not known" and a record is the one consumer for which
an unverified effort is worse than no effort.

Most of this file tests `queries.records` against a hand-built connection
rather than through the API, for the reason CLAUDE.md gives for the whole
analysis layer: a synthetic fixture has a known analytic answer, and a query
run against real noisy data proves only that it ran.
"""

from __future__ import annotations

import duckdb
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from activity_analysis.analysis.tags import TagHistory
from activity_analysis.api import queries


@pytest.fixture
def store() -> duckdb.DuckDBPyConnection:
    """A connection carrying the three relations `records` reads.

    Built as tables with the same names `store/db.py` exposes as views, so
    the query under test is the same text that runs in production.
    """
    con = duckdb.connect()
    con.execute(
        """
        CREATE TABLE activities (
            activity_id VARCHAR,
            start_time_utc TIMESTAMPTZ,
            utc_offset_s INTEGER,
            name VARCHAR,
            recorded_distance_m DOUBLE
        );
        CREATE TABLE activity_metrics (
            activity_id VARCHAR, is_indoor BOOLEAN, surface VARCHAR
        );
        CREATE TABLE best_efforts (
            activity_id VARCHAR,
            distance_key VARCHAR,
            distance_m DOUBLE,
            elapsed_time_s DOUBLE,
            avg_hr_bpm DOUBLE,
            contains_jump BOOLEAN,
            speed_distance_m DOUBLE,
            distance_trusted BOOLEAN
        );
        CREATE TABLE activity_tags (
            activity_id VARCHAR, kind VARCHAR, tag VARCHAR, distance_key VARCHAR
        );
        CREATE TABLE age_grades (
            activity_id VARCHAR,
            distance_key VARCHAR,
            sex VARCHAR,
            age_years SMALLINT,
            age_factor DOUBLE,
            open_standard_s DOUBLE,
            age_standard_s DOUBLE,
            age_grade DOUBLE
        );
        """
    )
    return con


def _activity(
    con: duckdb.DuckDBPyConnection,
    activity_id: str,
    *,
    indoor: bool | None,
    started: str = "2026-01-01 10:00:00+00",
    surface: str | None = "road",
    recorded_m: float | None = None,
) -> None:
    con.execute(
        "INSERT INTO activities VALUES (?, ?::TIMESTAMPTZ, 3600, 'Run', ?)",
        [activity_id, started, recorded_m],
    )
    con.execute("INSERT INTO activity_metrics VALUES (?, ?, ?)", [activity_id, indoor, surface])


def _effort(
    con: duckdb.DuckDBPyConnection,
    activity_id: str,
    key: str,
    seconds: float,
    *,
    jump: bool | None = False,
    metres: float = 5000.0,
    trusted: bool | None | str = "from jump",
) -> None:
    """``trusted`` defaults to what the flag alone says, the rule before the speed check."""
    if trusted == "from jump":
        trusted = None if jump is None else not jump
    con.execute(
        "INSERT INTO best_efforts VALUES (?, ?, ?, ?, 150.0, ?, NULL, ?)",
        [activity_id, key, metres, seconds, jump, trusted],
    )


def test_the_fastest_eligible_effort_is_the_record(store: duckdb.DuckDBPyConnection):
    _activity(store, "outdoor-a", indoor=False)
    _activity(store, "outdoor-b", indoor=False)
    _effort(store, "outdoor-a", "5k", 1500.0)
    _effort(store, "outdoor-b", "5k", 1400.0)

    (record,) = queries.records(store.cursor())
    assert record["distance_key"] == "5k"
    assert record["elapsed_time_s"] == 1400.0
    assert record["activity_id"] == "outdoor-b"


def test_the_record_carries_its_stored_age_grade_and_only_its_own(
    store: duckdb.DuckDBPyConnection,
):
    _activity(store, "a", indoor=False)
    _effort(store, "a", "5k", 1400.0)
    _effort(store, "a", "1k", 250.0, metres=1000.0)
    # Graded at 5 km only, and a row at another distance of the same run
    # must not attach to the 1 km record.
    store.execute(
        "INSERT INTO age_grades VALUES ('a', '5k', 'male', 29, 1.0, 769.0, 769.0, 0.5493)"
    )
    records = {row["distance_key"]: row for row in queries.records(store.cursor())}
    # Nested as the model serves it, and without the age: on a dated effort
    # it would narrow the birth date.
    assert records["5k"]["age_grade"] == {"grade": 0.5493, "sex": "male", "standard_s": 769.0}
    assert records["1k"]["age_grade"] is None


def test_the_record_is_the_activity_holding_the_most_recent_pr_tag(
    store: duckdb.DuckDBPyConnection,
):
    """Two independent paths to one fact must agree.

    `records` takes the minimum eligible time per distance out of the derived
    tables. `analysis.tags.TagHistory` walks the same efforts in time order
    and tags each improvement ``pr``, so the most recent ``pr`` tag at a
    distance names the same activity - if both apply the eligibility rule.
    The history here carries a faster jump-flagged 5k and a faster treadmill
    5k and 1k, none of which the tagger tags; a records query that dropped
    either half of the filter would name one of them and disagree.

    The 10k has exactly one eligible effort, beside a faster treadmill one.
    That was the documented exception until 2026-09-05, when the first
    eligible effort at a distance became a record so that the tags, this
    endpoint and the progression chart agree; a test that still exempted the
    sole-effort case would pass whether or not that change worked.

    The real tagger produces the tags rather than this test writing them by
    hand, so a drift in either path is what fails here, not a typo in a
    fixture.
    """
    runs = [
        ("jan", "2026-01-01 10:00:00+00", False),
        ("feb", "2026-02-01 10:00:00+00", False),
        ("mar", "2026-03-01 10:00:00+00", False),
        ("apr-jump", "2026-04-01 10:00:00+00", False),
        ("may-treadmill", "2026-05-01 10:00:00+00", True),
    ]
    efforts = [
        ("jan", "5k", 5000.0, 1500.0, False),
        ("feb", "5k", 5000.0, 1400.0, False),
        ("mar", "5k", 5000.0, 1450.0, False),
        ("apr-jump", "5k", 5000.0, 1200.0, True),
        ("may-treadmill", "5k", 5000.0, 1100.0, False),
        ("jan", "1k", 1000.0, 240.0, False),
        ("mar", "1k", 1000.0, 230.0, False),
        ("may-treadmill", "1k", 1000.0, 200.0, False),
        ("mar", "10k", 10000.0, 3100.0, False),
        ("may-treadmill", "10k", 10000.0, 2900.0, False),
    ]
    for activity_id, started, indoor in runs:
        _activity(store, activity_id, indoor=indoor, started=started)
    for activity_id, key, metres, seconds, jump in efforts:
        _effort(store, activity_id, key, seconds, jump=jump, metres=metres)

    history = TagHistory(
        pd.DataFrame(
            {
                "activity_id": [activity_id for activity_id, _, _ in runs],
                "start_time_utc": pd.to_datetime([started for _, started, _ in runs], utc=True),
                "distance_m": [10_000.0] * len(runs),
            }
        ),
        pd.DataFrame(
            {
                "activity_id": [effort[0] for effort in efforts],
                "distance_key": [effort[1] for effort in efforts],
                "elapsed_time_s": [effort[3] for effort in efforts],
                "contains_jump": [effort[4] for effort in efforts],
                "distance_trusted": [
                    None if effort[4] is None else not effort[4] for effort in efforts
                ],
            }
        ),
        excluded_activity_ids=[
            activity_id for activity_id, _, indoor in runs if indoor is not False
        ],
    )
    for activity_id, _, _ in runs:
        for flag in history.flags(activity_id):
            store.execute(
                "INSERT INTO activity_tags VALUES (?, 'flag', ?, ?)",
                [activity_id, flag.tag, flag.distance_key],
            )

    most_recent_pr = dict(
        store.execute(
            """
            SELECT t.distance_key, arg_max(t.activity_id, a.start_time_utc)
            FROM activity_tags t
            JOIN activities a ON a.activity_id = t.activity_id
            WHERE t.tag = 'pr'
            GROUP BY 1
            """
        ).fetchall()
    )
    # The known answer first, so two empty sides cannot agree vacuously.
    assert most_recent_pr == {"5k": "feb", "1k": "mar", "10k": "mar"}

    records = {row["distance_key"]: row["activity_id"] for row in queries.records(store.cursor())}
    assert records == most_recent_pr


def test_a_jump_flagged_effort_cannot_be_the_record(store: duckdb.DuckDBPyConnection):
    """The fault this rule exists for, at the scale it happens on real data.

    Measured on the real store: the five fastest 400 m efforts all carry
    ``contains_jump``, the quickest implying 13.45 m/s - faster than the peak
    of the 100 m world record. Ignoring the flag would print that as the
    athlete's record.
    """
    _activity(store, "outdoor", indoor=False)
    _effort(store, "outdoor", "400m", 95.0, metres=400.0)
    _effort(store, "outdoor", "400m", 29.7, metres=400.0, jump=True)

    (record,) = queries.records(store.cursor())
    assert record["elapsed_time_s"] == 95.0


def test_a_jump_the_measured_speed_confirms_can_be_the_record(
    store: duckdb.DuckDBPyConnection,
):
    """A real half marathon's shape: the faster effort carries a 15 m blip the
    speed channel never saw, the slower one is clean. ``distance_trusted`` is
    the rule, not ``contains_jump``."""
    _activity(store, "clean", indoor=False)
    _activity(store, "blip", indoor=False, started="2025-11-01 09:00:00+00")
    _effort(store, "clean", "half", 7500.0, metres=21097.5)
    _effort(store, "blip", "half", 7200.0, metres=21097.5, jump=True, trusted=True)

    (record,) = queries.records(store.cursor())
    assert record["activity_id"] == "blip"


def test_an_unknown_jump_flag_is_excluded_like_a_known_one(store: duckdb.DuckDBPyConnection):
    """Null means not known, and an unverified effort cannot be a record.

    The rows written before the flag existed carry null, and treating null as
    clean would let exactly the efforts nobody has checked set the records.
    """
    _activity(store, "outdoor", indoor=False)
    _effort(store, "outdoor", "5k", 1500.0)
    _effort(store, "outdoor", "5k", 900.0, jump=None)

    (record,) = queries.records(store.cursor())
    assert record["elapsed_time_s"] == 1500.0


def test_a_treadmill_effort_cannot_be_the_record(store: duckdb.DuckDBPyConnection):
    """Its distance comes from an uncalibrated footpod."""
    _activity(store, "outdoor", indoor=False)
    _activity(store, "treadmill", indoor=True)
    _effort(store, "outdoor", "5k", 1500.0)
    _effort(store, "treadmill", "5k", 1200.0)

    (record,) = queries.records(store.cursor())
    assert record["activity_id"] == "outdoor"
    assert record["elapsed_time_s"] == 1500.0


def test_a_treadmill_effort_cannot_be_the_baseline_either(store: duckdb.DuckDBPyConnection):
    """The worse half of the same fault, and the reason the rule is two-sided.

    Excluding an uncalibrated effort only from the *candidate* side would let
    it stand as the time to beat, silently suppressing a genuine record for
    as long as nobody beat a number that was never real. Here the treadmill
    effort is the fastest; the record must still name the outdoor one rather
    than reporting no record at all.
    """
    _activity(store, "treadmill", indoor=True)
    _activity(store, "outdoor", indoor=False)
    _effort(store, "treadmill", "5k", 1000.0)
    _effort(store, "outdoor", "5k", 1500.0)

    (record,) = queries.records(store.cursor())
    assert record["activity_id"] == "outdoor"


def test_an_activity_with_no_metrics_row_is_excluded(store: duckdb.DuckDBPyConnection):
    """`is_indoor` unknown is excluded on the same side as a treadmill.

    An effort whose activity the derived layer never covered has no
    ``is_indoor`` to read, so nothing says it was run outdoors. The join is
    inner for exactly this reason.
    """
    _activity(store, "outdoor", indoor=False)
    _effort(store, "outdoor", "5k", 1500.0)
    # No `_activity` call, so no metrics row - only the effort.
    store.execute(
        "INSERT INTO activities VALUES ('orphan', '2026-01-01 10:00:00+00', 3600, 'Run', NULL)"
    )
    _effort(store, "orphan", "5k", 800.0)

    (record,) = queries.records(store.cursor())
    assert record["activity_id"] == "outdoor"


def test_records_are_ordered_by_distance_not_by_time(store: duckdb.DuckDBPyConnection):
    """So the list reads as a ladder, which is how paces get compared.

    The two orderings are made to *disagree* here, which is the only way this
    assertion can fail: with a plausible ladder (400 m fastest, 10 k slowest)
    distance order and time order are the same sequence, and ordering by
    either passes. Verified by mutation - `ORDER BY r.elapsed_time_s` in
    place of `ORDER BY r.distance_m` left the plausible version green.

    A 400 m effort slower than a 5 k is not a contrived shape, either. Best
    efforts are elapsed time and span their pauses (CLAUDE.md, "Best efforts
    are elapsed time and span pauses"), so a 400 m window containing a long
    stop genuinely reports a large number.
    """
    _activity(store, "outdoor", indoor=False)
    _effort(store, "outdoor", "5k", 1400.0, metres=5000.0)
    _effort(store, "outdoor", "400m", 2000.0, metres=400.0)
    _effort(store, "outdoor", "10k", 3000.0, metres=10000.0)

    rows = queries.records(store.cursor())
    keys = [row["distance_key"] for row in rows]
    assert keys == ["400m", "5k", "10k"]
    # And that is genuinely not the order the times are in.
    assert [row["elapsed_time_s"] for row in rows] != sorted(row["elapsed_time_s"] for row in rows)


def test_a_distance_with_no_eligible_effort_is_absent_not_null(
    store: duckdb.DuckDBPyConnection,
):
    """There is nothing to say about it, so it says nothing."""
    _activity(store, "treadmill", indoor=True)
    _effort(store, "treadmill", "5k", 1200.0)

    assert queries.records(store.cursor()) == []


def test_the_endpoint_serves_the_records_of_the_ingested_store(api_client: TestClient):
    body = api_client.get("/api/records").json()
    assert "items" in body

    for record in body["items"]:
        # Every field the frontend reads, present and of the right shape.
        assert isinstance(record["distance_key"], str)
        assert record["distance_m"] > 0
        assert record["elapsed_time_s"] > 0
        assert record["start_time_utc"].endswith("Z")

    # Ordered by distance, shortest first.
    distances = [record["distance_m"] for record in body["items"]]
    assert distances == sorted(distances)


def test_no_eligible_effort_beats_its_own_record(api_client: TestClient):
    """The endpoint's answer against the store's own best-effort rows.

    An independent path to the same fact: rather than trusting the query's
    window function, this reads every eligible effort out of the API's own
    activity list and checks that none of them is faster than the record
    claimed for its distance. A record that excluded too much, or ordered by
    the wrong column, fails here.
    """
    records = {
        record["distance_key"]: record for record in api_client.get("/api/records").json()["items"]
    }
    if not records:
        pytest.skip("the ingested fixture store holds no eligible best efforts")

    page = api_client.get("/api/activities", params={"sport": "all", "limit": 200}).json()
    for activity in page["items"]:
        detail = api_client.get(f"/api/activities/{activity['activity_id']}").json()
        derived = detail.get("derived")
        if derived is None or derived["metrics"].get("is_indoor") is not False:
            continue
        for effort in derived["best_efforts"]:
            if effort.get("distance_trusted") is not True:
                continue
            record = records.get(effort["distance_key"])
            assert record is not None, (
                f"{effort['distance_key']} has an eligible effort but no record"
            )
            assert effort["elapsed_time_s"] >= record["elapsed_time_s"]


class TestPersonalRecordKeyOrdering:
    """`pr_distance_keys` is ordered by distance, never by the key's spelling.

    Two documented places state this - `docs/reference/api.md` and
    `ActivitySummary.pr_distance_keys` - and until this class nothing
    asserted it, which is why `queries.PR_DISTANCE_KEYS_FROM` joins
    `best_efforts` for the metres rather than calling a bare `list()`.

    It is not a hypothetical. Measured on the real store on 2026-09-03: 12
    activities hold more than one record, and on **5 of them** the two
    orderings differ. One of them holds a 1k and a 10k, so it reads
    `1k, 10k` by distance and `10k, 1k` alphabetically - the exact inversion
    the documentation cites.
    """

    @staticmethod
    def _store() -> duckdb.DuckDBPyConnection:
        """The relations `SUMMARY_FROM` reads, with the columns it reads of each."""
        con = duckdb.connect()
        con.execute(
            """
            CREATE TABLE activities (
                activity_id VARCHAR, start_time_utc TIMESTAMPTZ, utc_offset_s INTEGER,
                sport VARCHAR, recorded_sport VARCHAR, sub_sport VARCHAR, name VARCHAR,
                distance_m DOUBLE, recorded_distance_m DOUBLE,
                rep_lane DOUBLE, rest_lane DOUBLE,
                elapsed_time_s DOUBLE, timer_time_s DOUBLE, ascent_m DOUBLE,
                descent_m DOUBLE, avg_speed_mps DOUBLE, max_speed_mps DOUBLE,
                avg_hr_bpm DOUBLE, max_hr_bpm DOUBLE, avg_cadence_spm DOUBLE,
                calories DOUBLE, source VARCHAR
            );
            CREATE TABLE activity_metrics (
                activity_id VARCHAR, moving_time_s DOUBLE, session_time_s DOUBLE,
                avg_speed_mps DOUBLE, surface VARCHAR
            );
            CREATE TABLE activity_tags (
                activity_id VARCHAR, tag VARCHAR, distance_key VARCHAR, kind VARCHAR
            );
            CREATE TABLE best_efforts (
                activity_id VARCHAR, distance_key VARCHAR, distance_m DOUBLE
            );
            INSERT INTO activities VALUES
                ('run-1', '2026-01-01 10:00:00+00', 3600, 'running', 'running', NULL, 'Run',
                 10000.0, NULL, NULL, NULL, 3600.0, 3600.0, 50.0, 50.0, 2.8, 3.5, 150.0, 180.0,
                 160.0, 500.0, 'garmin_fit');
            INSERT INTO activity_metrics VALUES ('run-1', 3500.0, 3500.0, 2.857, 'road');
            """
        )
        return con

    def _keys(self, con: duckdb.DuckDBPyConnection) -> list[str]:
        rows = (
            con.cursor()
            .execute(f"SELECT {queries.SUMMARY_SELECT} FROM {queries.SUMMARY_FROM}")
            .to_arrow_table()
            .to_pylist()
        )
        assert len(rows) == 1
        keys: list[str] = list(rows[0]["pr_distance_keys"])
        return keys

    def test_the_keys_are_ordered_by_metres_not_by_spelling(self):
        """The shape of that real run: a 1k and a 10k on one run."""
        con = self._store()
        for key, metres in [("1k", 1000.0), ("10k", 10000.0)]:
            con.execute("INSERT INTO activity_tags VALUES ('run-1', 'pr', ?, 'flag')", [key])
            con.execute("INSERT INTO best_efforts VALUES ('run-1', ?, ?)", [key, metres])

        # Alphabetically this is ['10k', '1k']; by distance it is ['1k', '10k'].
        # A bare `list()` would give whichever order the rows happen to arrive
        # in, which on this store is insertion order and so passes by luck -
        # hence the explicit inversion below rather than only the equality.
        assert self._keys(con) == ["1k", "10k"]
        assert self._keys(con) != sorted(["1k", "10k"])

    def test_a_four_record_run_orders_every_one_of_them(self):
        """The shape of a real four-record run, whose orderings also differ."""
        con = self._store()
        for key, metres in [
            ("3k", 3000.0),
            ("400m", 400.0),
            ("1mi", 1609.344),
            ("1k", 1000.0),
        ]:
            con.execute("INSERT INTO activity_tags VALUES ('run-1', 'pr', ?, 'flag')", [key])
            con.execute("INSERT INTO best_efforts VALUES ('run-1', ?, ?)", [key, metres])

        assert self._keys(con) == ["400m", "1k", "1mi", "3k"]

    def test_a_run_with_no_records_gets_an_empty_list_not_null(self):
        """`list()` over no rows is NULL, and a null would make the client guess."""
        assert self._keys(self._store()) == []

    def test_a_non_pr_tag_never_reaches_the_list(self):
        """The projection filters on `tag = 'pr'`, not on the presence of a key.

        `long_run` is a flag with no distance and `intervals` an effort
        classification; neither is a record, and an activity carrying one
        must still report no records.
        """
        con = self._store()
        con.execute("INSERT INTO activity_tags VALUES ('run-1', 'long_run', NULL, 'flag')")
        con.execute("INSERT INTO activity_tags VALUES ('run-1', 'intervals', NULL, 'flag')")
        assert self._keys(con) == []


# --- Season bests: the same ladder, once per local calendar year. ---


def _season_bests(con: duckdb.DuckDBPyConnection) -> dict[tuple[str, int], dict[str, object]]:
    return {(row["distance_key"], row["year"]): row for row in queries.season_bests(con.cursor())}


def test_each_year_has_its_own_best(store: duckdb.DuckDBPyConnection):
    _activity(store, "y24-slow", indoor=False, started="2024-03-01 10:00:00+00")
    _activity(store, "y24-fast", indoor=False, started="2024-09-01 10:00:00+00")
    _activity(store, "y25-slow", indoor=False, started="2025-05-01 10:00:00+00")
    _activity(store, "y25-fast", indoor=False, started="2025-06-01 10:00:00+00")
    _effort(store, "y24-slow", "5k", 1500.0)
    _effort(store, "y24-fast", "5k", 1450.0)
    _effort(store, "y25-slow", "5k", 1420.0)
    _effort(store, "y25-fast", "5k", 1400.0)

    bests = _season_bests(store)
    assert set(bests) == {("5k", 2024), ("5k", 2025)}
    assert bests[("5k", 2024)]["activity_id"] == "y24-fast"
    assert bests[("5k", 2024)]["elapsed_time_s"] == 1450.0
    assert bests[("5k", 2025)]["activity_id"] == "y25-fast"


def test_a_slower_year_keeps_its_own_best_and_only_the_fastest_is_the_record(
    store: duckdb.DuckDBPyConnection,
):
    """The case an all-time view hides: a year whose best is slower than the year before."""
    _activity(store, "y22", indoor=False, started="2022-06-01 10:00:00+00")
    _activity(store, "y23", indoor=False, started="2023-06-01 10:00:00+00")
    _effort(store, "y22", "1mi", 450.0, metres=1609.344)
    _effort(store, "y23", "1mi", 480.0, metres=1609.344)

    bests = _season_bests(store)
    assert bests[("1mi", 2023)]["elapsed_time_s"] == 480.0
    assert bests[("1mi", 2022)]["is_record"] is True
    assert bests[("1mi", 2023)]["is_record"] is False


def test_the_year_is_the_runs_local_year_not_the_utc_one(store: duckdb.DuckDBPyConnection):
    # 23:30 UTC on 31 December is 00:30 on 1 January at UTC+1.
    store.execute(
        "INSERT INTO activities VALUES "
        "('new-year', '2025-12-31 23:30:00+00'::TIMESTAMPTZ, 3600, 'Run', NULL)"
    )
    store.execute("INSERT INTO activity_metrics VALUES ('new-year', FALSE, 'road')")
    _effort(store, "new-year", "5k", 1400.0)

    assert set(_season_bests(store)) == {("5k", 2026)}


def test_an_ineligible_effort_is_not_a_season_best(
    store: duckdb.DuckDBPyConnection,
):
    _activity(store, "outdoor", indoor=False, started="2025-03-01 10:00:00+00")
    _activity(store, "jump", indoor=False, started="2025-04-01 10:00:00+00")
    _activity(store, "treadmill", indoor=True, started="2025-05-01 10:00:00+00")
    _activity(store, "unknown", indoor=None, started="2025-06-01 10:00:00+00")
    _activity(store, "treadmill-only-year", indoor=True, started="2024-05-01 10:00:00+00")
    _effort(store, "outdoor", "5k", 1500.0)
    _effort(store, "jump", "5k", 1000.0, jump=True)
    _effort(store, "treadmill", "5k", 1100.0)
    _effort(store, "unknown", "5k", 1200.0)
    _effort(store, "treadmill-only-year", "5k", 1300.0)

    bests = _season_bests(store)
    # A year whose every effort is ineligible is absent, not present and null.
    assert set(bests) == {("5k", 2025)}
    assert bests[("5k", 2025)]["activity_id"] == "outdoor"
    assert bests[("5k", 2025)]["is_record"] is True


def test_season_bests_are_ordered_by_distance_then_latest_year_first(
    store: duckdb.DuckDBPyConnection,
):
    _activity(store, "a", indoor=False, started="2024-06-01 10:00:00+00")
    _activity(store, "b", indoor=False, started="2025-06-01 10:00:00+00")
    for activity_id in ("a", "b"):
        _effort(store, activity_id, "5k", 1400.0)
        _effort(store, activity_id, "1k", 250.0, metres=1000.0)

    order = [(row["distance_key"], row["year"]) for row in queries.season_bests(store.cursor())]
    assert order == [("1k", 2025), ("1k", 2024), ("5k", 2025), ("5k", 2024)]


def test_the_season_best_marked_as_the_record_is_the_record(store: duckdb.DuckDBPyConnection):
    """``is_record`` and ``records`` rank the same eligible set and must agree, ties included."""
    _activity(store, "a", indoor=False, started="2024-06-01 10:00:00+00")
    _activity(store, "b", indoor=False, started="2025-06-01 10:00:00+00")
    _activity(store, "c", indoor=False, started="2025-07-01 10:00:00+00")
    _activity(store, "fast-treadmill", indoor=True, started="2025-08-01 10:00:00+00")
    _effort(store, "a", "5k", 1400.0)
    _effort(store, "b", "5k", 1400.0)
    _effort(store, "c", "1k", 250.0, metres=1000.0)
    _effort(store, "a", "1k", 260.0, metres=1000.0)
    _effort(store, "fast-treadmill", "5k", 1000.0)

    flagged = {
        row["distance_key"]: row["activity_id"]
        for row in queries.season_bests(store.cursor())
        if row["is_record"]
    }
    records = queries.records(store.cursor())
    assert flagged == {row["distance_key"]: row["activity_id"] for row in records}


def test_the_season_best_carries_its_stored_age_grade(store: duckdb.DuckDBPyConnection):
    _activity(store, "a", indoor=False, started="2025-06-01 10:00:00+00")
    _effort(store, "a", "5k", 1400.0)
    store.execute(
        "INSERT INTO age_grades VALUES ('a', '5k', 'male', 29, 1.0, 769.0, 769.0, 0.5493)"
    )
    (best,) = queries.season_bests(store.cursor())
    assert best["age_grade"] == {"grade": 0.5493, "sex": "male", "standard_s": 769.0}


def test_the_endpoint_serves_the_season_bests_of_the_ingested_store(api_client: TestClient):
    seasons = api_client.get("/api/records/seasons").json()["items"]
    records = api_client.get("/api/records").json()["items"]
    if not records:
        pytest.skip("the ingested fixture store holds no eligible best efforts")

    for best in seasons:
        assert isinstance(best["year"], int)
        assert best["elapsed_time_s"] > 0
        assert best["start_time_utc"].endswith("Z")

    # Every distance with a record has a season best that is that record,
    # and no season best anywhere is faster than its distance's record.
    by_key = {record["distance_key"]: record for record in records}
    flagged = {best["distance_key"]: best for best in seasons if best["is_record"]}
    assert set(flagged) == set(by_key)
    for key, record in by_key.items():
        assert flagged[key]["activity_id"] == record["activity_id"]
        assert flagged[key]["elapsed_time_s"] == record["elapsed_time_s"]
    for best in seasons:
        assert best["elapsed_time_s"] >= by_key[best["distance_key"]]["elapsed_time_s"]


@pytest.mark.parametrize(
    ("surface", "recorded_m", "marked"),
    [
        ("track", None, True),
        ("track", 5100.0, False),  # corrected, from lanes or an official distance
        ("road", None, False),
        (None, None, False),  # not known: no claim
    ],
)
def test_a_record_at_the_watchs_own_track_distance_says_so(
    store: duckdb.DuckDBPyConnection,
    surface: str | None,
    recorded_m: float | None,
    marked: bool,
):
    _activity(store, "run", indoor=False, surface=surface, recorded_m=recorded_m)
    _effort(store, "run", "5k", 1400.0)
    assert [row["is_uncorrected_track"] for row in queries.records(store)] == [marked]
    assert [row["is_uncorrected_track"] for row in queries.season_bests(store)] == [marked]


def test_the_records_a_faster_run_would_take(store: duckdb.DuckDBPyConnection):
    """The run holds 1 km, is 1% off the 5 km record and 10% off the 3 km one."""
    for run in ("track", "other", "treadmill"):
        _activity(store, run, indoor=run == "treadmill")
    _effort(store, "track", "1k", 200.0, metres=1000.0)
    _effort(store, "other", "1k", 210.0, metres=1000.0)
    _effort(store, "track", "3k", 770.0, metres=3000.0)
    _effort(store, "other", "3k", 700.0, metres=3000.0)
    _effort(store, "track", "5k", 1414.0)
    _effort(store, "other", "5k", 1400.0)
    # Faster than any, and no record: it is not the time to beat.
    _effort(store, "treadmill", "5k", 1000.0)
    # An effort that cannot be a record cannot take one either.
    _effort(store, "track", "2k", 1.0, metres=2000.0, jump=True)
    _effort(store, "other", "2k", 400.0, metres=2000.0)

    assert queries.held_and_open_records(store, "track", 1.0) == (["1k"], [])
    assert queries.held_and_open_records(store, "track", 1.02) == (["1k"], ["5k"])
    assert queries.held_and_open_records(store, "other", 1.0) == (["2k", "3k", "5k"], [])
