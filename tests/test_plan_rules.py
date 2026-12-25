"""The training rule registry, and the coaching text's agreement with it."""

from __future__ import annotations

import hashlib
import re
from typing import get_args

from activity_analysis.analysis.threshold import ZONE_FRACTIONS
from activity_analysis.plan.rule_checks import CHECKED_RULES
from activity_analysis.plan.rules import (
    DISTANCES_M,
    Distance,
    applies,
    registry,
    rule_distance,
)
from activity_analysis.planner.prompt import coaching_text

#: The hash of each registry version's content, however the file is laid out.
#: Stored plans say which version they were checked against, so a version once
#: released keeps its hash: raise ``version`` in ``rules.json`` and add a line.
PINNED = {
    1: "d16c70b1d895487fc1aa490951128646e1470f501599b548647ac4e36a9e7780",
    2: "de694bc1e9f734b3a440ffdb874c6a714d7312d3d1ab51061475b49715173664",
    3: "0cd7cd2ff02c73e8ac22b27a19ca17cb2ede8a58ed2fca6bb066b4cf6efb82c1",
}

GUIDE = coaching_text()


def test_the_registry_holds_what_its_version_is_pinned_to() -> None:
    content = registry().model_dump_json().encode()
    assert PINNED[registry().version] == hashlib.sha256(content).hexdigest()


def test_every_rule_source_and_topic_of_the_registry_is_well_formed() -> None:
    rules, sources = registry().rules, registry().sources
    assert len({r.id for r in rules}) == len(rules)
    assert len({s.id for s in sources}) == len(sources)
    assert {s for r in rules for s in r.sources} == {s.id for s in sources}

    for source in sources:
        assert source.url.startswith("https://"), source.id
        # A study says who was studied; coaching material has nobody to name.
        assert (source.studied is not None) == (source.kind == "study"), source.id
        assert (source.year is not None) == (source.kind == "study"), source.id

    kinds = {s.id: s.kind for s in sources}
    topics: dict[str, set[str]] = {key: set() for key in get_args(Distance)}
    for rule in rules:
        if not rule.sources:
            assert rule.grade == "judgement", rule.id
            assert rule.limits, f"{rule.id} has no source and does not say so"
        elif {kinds[s] for s in rule.sources} == {"coaching"}:
            assert rule.grade == "expert-practice", rule.id
        if len(rule.distances) == 1:
            topic, _, key = rule.id.rpartition("-")
            assert key == rule.distances[0]
            topics[key].add(topic)
        else:
            assert set(rule.distances) == set(DISTANCES_M), rule.id
    # A marathon's race-pace work is its second hard session.
    assert topics["5k"] == topics["10k"] == topics["half"]
    assert topics["marathon"] == topics["5k"] - {"race-pace"}


def test_every_number_is_filled_into_the_text() -> None:
    for rule in registry().rules:
        assert "{" not in rule.text + (rule.limits or ""), rule.id
    step = registry().find("single-run")
    assert step is not None
    assert "10% longer than your longest in the last 30 days" in step.text


def test_the_checked_rules_are_the_ones_the_registry_says_are_enforced() -> None:
    enforced = {r.id for r in registry().rules if r.enforcement != "guidance"}
    assert enforced == CHECKED_RULES


def test_the_zone_edges_are_the_ones_the_zones_are_computed_with() -> None:
    edges = [registry().value("threshold-zones", f"zone_{z}_max_pct") for z in (1, 2, 3, 4)]
    assert edges == [f * 100 for f in ZONE_FRACTIONS]


def test_a_goal_takes_the_rules_of_the_nearest_distance() -> None:
    expected: dict[float, Distance | None] = {
        5000.0: "5k",
        7000.0: "5k",
        7100.0: "10k",
        15000.0: "half",
        21097.5: "half",
        42195.0: "marathon",
        3600.0: "5k",
        3500.0: None,
        59000.0: "marathon",
        60000.0: None,
    }
    assert {metres: rule_distance(metres) for metres in expected} == expected


def test_a_goal_near_no_distance_takes_only_the_shared_rules() -> None:
    kept = {r.id for r in registry().rules if applies(r, None)}
    assert "single-run" in kept and "verdict" in kept
    assert not any(k.rpartition("-")[2] in DISTANCES_M for k in kept)


# -- the coaching text -------------------------------------------------------


def test_the_guide_lists_every_shared_rule_and_every_topic() -> None:
    listed = set(re.findall(r"^- `([a-z0-9-]+)`:", GUIDE, re.M))
    shared = {r.id for r in registry().rules if len(r.distances) == 4}
    assert shared <= listed
    [topics] = re.findall(r"^The topics are (.+?), such as", GUIDE, re.M)
    per_distance = {r.id.rpartition("-")[0] for r in registry().rules if len(r.distances) == 1}
    assert set(re.findall(r"`([a-z-]+)`", topics)) == per_distance


def test_every_rule_id_the_guide_names_exists() -> None:
    suffixed = re.findall(r"`([a-z-]+-(?:5k|10k|half|marathon))`", GUIDE)
    assert suffixed
    for rule_id in suffixed:
        assert (registry().find(rule_id) is not None) != (rule_id == "race-pace-marathon")


def _span(rule: str, low: str, high: str) -> str:
    a, b = (registry().value(rule, name) for name in (low, high))
    return f"{a:g}" if a == b else f"{a:g}-{b:g}"


def test_the_guides_shape_table_is_the_registrys() -> None:
    rows = {
        cells[0]: cells[1:]
        for line in GUIDE.split("### The shape of the plan")[1].splitlines()
        if line.startswith("| ") and "---" not in line
        for cells in [[c.strip() for c in line.strip("|").split("|")]]
    }
    keys = list(get_args(Distance))
    for key, weeks, after in zip(keys, rows["Weeks"], rows["Easy days after"], strict=True):
        assert weeks.split(",")[0] == _span(f"length-{key}", "weeks_min", "weeks_max")
        assert after == _span(f"after-race-{key}", "days_min", "days_max")
    for key, runs in zip(keys, rows["Runs a week"], strict=True):
        assert runs.split(",")[0] == _span(f"runs-{key}", "runs_min", "runs_max")
    workable = registry().value("runs-marathon", "runs_workable")
    assert rows["Runs a week"][3].split(", ")[1] == f"{workable:g} workable"
    five, ten, half, marathon = rows["Longest run"]
    assert five == _span("long-run-5k", "minutes_min", "minutes_max") + " min"
    assert ten == _span("long-run-10k", "minutes_min", "minutes_max") + " min"
    assert half == _span("long-run-half", "km_min", "km_max") + " km"
    hours, minutes = divmod(int(registry().value("long-run-marathon", "minutes_max")), 60)
    km = _span("long-run-marathon", "km_min", "km_max")
    assert marathon == f"{km} km or {hours} h {minutes} min"
    for key, taper in zip(keys[:3], rows["Taper"], strict=False):
        assert taper == _span(f"taper-{key}", "days_min", "days_max") + " days"
    weeks_min = registry().value("taper-marathon", "days_min") / 7
    weeks_max = registry().value("taper-marathon", "days_max") / 7
    assert rows["Taper"][3] == f"{weeks_min:g}-{weeks_max:g} weeks"


#: A figure in the guide, in digits or as a word.
N = r"(\d+(?:\.\d+)?|one|two|three|four)"
WORDS = {"one": 1.0, "two": 2.0, "three": 3.0, "four": 4.0}
#: The part of ``1.05`` that is a percentage.
PCT = r"1\.(\d\d)"

ALL = tuple(get_args(Distance))

#: Where the guide repeats a number of the registry's: the words around it, and
#: the ``rule.value`` each figure copies. A figure may stand for several rules.
FIGURES: list[tuple[str, list[str | list[str]]]] = [
    (rf"more than {N}% longer than the longest run", ["single-run.max_step_pct"]),
    (rf"at most about {N}% above that longest run", ["single-run.max_step_pct"]),
    (rf"Staying under {N}% is not proof", ["single-run.max_step_pct"]),
    (rf"When it is above {PCT}", ["single-run.max_step_pct"]),
    (rf"previous {N} days", ["single-run.window_days"]),
    (rf"{N} days before (?:it|its date)\b", ["single-run.window_days"]),
    (rf"After {N} days without a run", ["single-run.window_days"]),
    (rf"keep the rise to about {N}%", ["week-distance.max_rise_pct"]),
    (rf"The {N}% has weak evidence", ["week-distance.max_rise_pct"]),
    (rf"A rise above {N}% has some evidence", ["week-distance.strong_reason_pct"]),
    (
        rf"highest of the last {N} weeks",
        [["week-distance.weeks_back", "week-load.weeks_back"]],
    ),
    (rf"weekly TRIMP by about {N}% at most", ["week-load.max_rise_pct"]),
    (
        rf"about {N}% lower and at least {N}%, after at most {N} building weeks",
        [
            "recovery-week.typical_drop_pct",
            "recovery-week.min_drop_pct",
            "recovery-week.max_building_weeks",
        ],
    ),
    (rf"at least {N}% of the plan's running time", ["easy-share.plan_min_pct"]),
    (
        rf"at least {N}% in any week without a race, {N}% for a marathon",
        ["easy-share.week_min_pct", "easy-share.marathon_week_min_pct"],
    ),
    (
        rf"Plan {N} hard session a week on up to three runs, and at most {N} on four or more",
        ["hard-sessions.max_on_three_runs", "hard-sessions.max_on_more_runs"],
    ),
    (
        rf"about {N}% of the week on three or four runs, {N}% in a marathon's biggest weeks, "
        rf"{N}% on five runs and {N}% on six or more",
        [
            "long-run-share.max_pct_on_four_runs",
            "long-run-share.marathon_peak_pct",
            "long-run-share.max_pct_on_five_runs",
            "long-run-share.max_pct_on_more_runs",
        ],
    ),
    (rf"rise by about {N}% in time", ["improvement.typical_pct"]),
    (
        rf"runners in {N} to {N} week studies",
        ["improvement.study_weeks_min", "improvement.study_weeks_max"],
    ),
    (rf"follows runners for longer than {N} weeks", ["improvement.study_weeks_max"]),
    (rf"give a reason for more than {N}%", ["improvement.reason_pct"]),
    (
        rf"more than {N}% faster in time than today counts only up to that {N}%",
        ["improvement.outer_pct", "improvement.outer_pct"],
    ),
    (rf"higher level in the last {N} years", ["improvement.held_within_years"]),
    (rf"race is more than {N} weeks away", ["verdict.max_weeks_ahead"]),
    (rf"no effort in the last {N} days", ["verdict.near_effort_days"]),
    (rf"Without a band, use {N}%", ["verdict.no_band_pct"]),
    (
        rf"divide the target time by {PCT} first, or by {PCT}",
        ["distance-conversion.marathon_pct", "distance-conversion.marathon_low_volume_pct"],
    ),
    (
        rf"last {N} whole weeks average below {N} km",
        ["distance-conversion.low_volume_weeks", "distance-conversion.low_volume_km"],
    ),
    (
        rf"under {N} months of regular running or under about {N} km a week",
        ["newcomer.months_running", "newcomer.week_km"],
    ),
    (
        rf"time trial after {N} to {N} weeks",
        ["newcomer.trial_weeks_min", "newcomer.trial_weeks_max"],
    ),
    (rf"Under {N}% is a coaching mark", ["decoupling.ready_pct"]),
    (
        rf"Zone 1 is below {N}% .*, zone 2 from {N}% to {N}%, zone 3 from {N}% to {N}%, "
        rf"zone 4 from {N}% to {N}%",
        [
            "threshold-zones.zone_1_max_pct",
            *(f"threshold-zones.zone_{z}_max_pct" for z in (1, 2, 2, 3, 3, 4)),
        ],
    ),
    (rf"a duration of {N}-{N} s and a repeat", ["strides.seconds_min", "strides.seconds_max"]),
    (rf"- {N} strides", ["strides.example_count"]),
    (rf"could race at for {N} minutes", ["strides.race_minutes"]),
    (rf"has missed {N} days or more", ["missed-training.gap_days"]),
    (rf"difference under about {N}%", ["test-noise.noise_pct"]),
    (
        rf"above about {N} km a week where .* at least {N} km",
        ["volume-half.week_km", "volume-marathon.week_km"],
    ),
    (
        rf"reach it {N} to {N} weeks",
        [f"long-run-marathon.weeks_before_{e}" for e in ("min", "max")],
    ),
    (rf"limit comes before {N} km", ["long-run-marathon.km_max"]),
    (
        rf"by about {N} to {N}% over the taper",
        [[f"taper-{d}.cut_{e}_pct" for d in ALL] for e in ("min", "typical_max")],
    ),
    (
        rf"Take {N} to {N} days for a 5 km, {N} to {N} for a 10 km, {N} to {N} for a half",
        [f"taper-{d}.days_{e}" for d in ALL[:3] for e in ("min", "max")],
    ),
    (rf"A plan longer than {N} weeks", [[f"checkpoint-{d}.over_weeks" for d in ALL]]),
    (
        rf"{N} to {N} weeks before the race, or {N} to {N} weeks before a marathon",
        [
            *(
                [f"checkpoint-{d}.weeks_before_{e}" for d in ("10k", "half")]
                for e in ("min", "max")
            ),
            *(f"checkpoint-marathon.weeks_before_{e}" for e in ("min", "max")),
        ],
    ),
    (
        rf"every run over {N} hours in the last {N} to {N} weeks",
        [
            "fuelling-marathon.run_hours",
            "fuelling-marathon.practice_weeks_min",
            "fuelling-marathon.practice_weeks_max",
        ],
    ),
    (rf"hard in the first {N} days after a half", ["after-race-half.quiet_days"]),
    (rf"about {N} g of carbohydrate an hour", ["fuelling-marathon.grams_per_hour"]),
    (
        rf"{N} to {N} days after a 5 km, {N} to {N} after a 10 km, {N} after a half marathon "
        rf"and {N} after a marathon",
        [
            *(f"after-race-{d}.days_{e}" for d in ALL[:2] for e in ("min", "max")),
            ["after-race-half.days_min", "after-race-half.days_max"],
            ["after-race-marathon.days_min", "after-race-marathon.days_max"],
        ],
    ),
]

#: The values compared elsewhere: the shape table's, and the times written in hours or weeks.
COMPARED_APART = {
    *(f"length-{d}.weeks_{e}" for d in ALL for e in ("min", "max")),
    *(f"runs-{d}.runs_{e}" for d in ALL for e in ("min", "max")),
    *(f"long-run-{d}.minutes_{e}" for d in ALL[:2] for e in ("min", "max")),
    *(f"long-run-{d}.km_{e}" for d in ALL[2:] for e in ("min", "max")),
    "runs-marathon.runs_workable",
    "long-run-marathon.minutes_max",
    "taper-marathon.days_min",
    "taper-marathon.days_max",
}

#: The limits only the checks use, which the guide does not give.
NOT_IN_THE_GUIDE = {
    "verdict.near_effort_min_pct",
    "long-run-share.peak_within_pct",
    *(f"taper-{d}.cut_max_pct" for d in ALL),
}


def _registry_value(name: str) -> float:
    rule, _, value = name.partition(".")
    return registry().value(rule, value)


def test_the_guide_gives_the_registrys_numbers() -> None:
    for pattern, names in FIGURES:
        found = [m.groups() for m in re.finditer(pattern, GUIDE)]
        assert found, f"the guide no longer gives this number where the test looks: {pattern}"
        for figures in found:
            for figure, copied in zip(figures, names, strict=True):
                shown = WORDS[figure] if figure in WORDS else float(figure)
                for name in [copied] if isinstance(copied, str) else copied:
                    assert shown == _registry_value(name), (name, pattern)


def test_the_guide_gives_the_registrys_hours_and_taper_weeks() -> None:
    limits = {int(h) * 60 + int(m) for h, m in re.findall(r"(\d) h (\d+) min", GUIDE)}
    assert limits == {_registry_value("long-run-marathon.minutes_max")}
    [weeks] = re.findall(rf"{N} to {N} weeks for a marathon", GUIDE)
    days = [_registry_value(f"taper-marathon.days_{e}") for e in ("min", "max")]
    assert [float(w) * 7 for w in weeks] == days


def test_every_number_of_the_registry_is_compared_with_the_guide() -> None:
    compared = {
        name
        for _, names in FIGURES
        for copied in names
        for name in ([copied] if isinstance(copied, str) else copied)
    }
    values = {f"{r.id}.{name}" for r in registry().rules for name in r.values}
    assert compared | COMPARED_APART | NOT_IN_THE_GUIDE == values


def test_every_study_the_guide_names_is_in_the_registry() -> None:
    """Except the TRIMP and decoupling papers, which the math documents cite, not a rule."""
    studies = {(s.authors, s.year) for s in registry().sources if s.kind == "study"}
    section = GUIDE.split("## 5.")[0] + GUIDE.split("### The shape of the plan")[1]
    named = re.findall(r"([A-Z][\w.' ]*?(?: et al\.| and [A-Z]\w+)), (\d{4})\)", section)
    assert len(named) > 8
    unknown = {
        (authors, int(year))
        for authors, year in named
        if not any(authors.lower() in a.lower() and int(year) == y for a, y in studies)
    }
    assert unknown == set()
