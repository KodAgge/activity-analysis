"""The training rules a draft is held to, beyond being a plan that agrees with itself.

``validate.check_draft`` refuses a plan that contradicts itself or its history.
These checks compare a plan with the rules in ``rules.json``. A rule may be
broken with a written reason, an entry in the draft's ``rule_exceptions``,
which the athlete reads; a breach without one is a problem. The verdict takes
no exception. Every number comes from the registry.

Weeks that have ended are not checked, since nobody can change them, but they
count as what the ones after them are measured against, at what was run: a
session planned for a day before today and not run counts as nothing. A
closing version, with a ``result``, plans nothing and is checked only for
unknown rule ids. ``docs/reference/plans.md``, "What ``propose`` checks", lists
the checks and ``docs/reference/math/plan-rules.md`` derives them.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

from activity_analysis.analysis.fitness import time_for_vdot, vdot
from activity_analysis.analysis.goal_odds import expected_ceiling, needed_vdot
from activity_analysis.plan.distance import session_distance_m, week_distance_m
from activity_analysis.plan.models import (
    RUNNING_KINDS,
    PlanDraft,
    PlanVersion,
    RuleException,
    Session,
    Verdict,
    Week,
    planned_trimp,
)
from activity_analysis.plan.render import format_duration, format_km
from activity_analysis.plan.rules import DISTANCES_M, Distance, applies, registry, rule_distance

#: The kinds that count as a hard session. The goal race is not one of the week's.
HARD_KINDS = frozenset({"intervals", "tempo", "threshold", "time_trial", "race"})

#: Every rule checked here, which is every one ``rules.json`` does not call guidance.
CHECKED_RULES = frozenset(
    {
        "verdict",
        "improvement",
        "single-run",
        "week-distance",
        "week-load",
        "recovery-week",
        "easy-share",
        "hard-sessions",
        "long-run-share",
        "long-run-half",
        "long-run-marathon",
        *(f"{topic}-{key}" for topic in ("taper", "checkpoint") for key in DISTANCES_M),
    }
)

#: The verdicts, most hopeful first.
_VERDICTS: tuple[Verdict, ...] = ("likely", "possible", "unlikely")

_WEEK = timedelta(days=7)


@dataclass(frozen=True)
class Breach:
    """A rule the plan breaks, in one week or, with ``week`` null, as a whole."""

    rule: str
    week: date | None
    text: str


@dataclass
class RuleReport:
    #: One sentence per thing ``propose`` refuses.
    problems: list[str] = field(default_factory=list)
    #: What ``check`` and ``propose`` print beside a plan without refusing it.
    notes: list[str] = field(default_factory=list)
    #: Every rule the plan breaks, whether or not the draft gives a reason.
    breaches: list[Breach] = field(default_factory=list)
    #: The most hopeful verdict the rules allow, null when it cannot be worked out.
    verdict: RulesVerdict | None = None


@dataclass(frozen=True)
class RulesVerdict:
    """The most hopeful verdict the rules allow, and the figures it rests on."""

    allowed: Verdict
    #: The VDOT the goal time needs, after the marathon correction.
    needed: float
    #: The race week's ``expected_vdot``, as far as the improvement rule counts it.
    expected: float
    #: The fastest VDOT still called possible.
    reach: float
    #: Why the verdict is lower than the figures alone would give.
    capped_by: list[str]

    def sentence(self) -> str:
        line = (
            f"Verdict by the rules: {self.allowed}. The goal needs VDOT {self.needed:.1f}; the "
            f"plan expects {self.expected:.1f} at the race, and up to {self.reach:.1f} is possible"
        )
        return ". ".join([line, *self.capped_by]) + "."


def _pct(rule_id: str, name: str) -> float:
    """A registry percentage as a fraction."""
    return registry().value(rule_id, name) / 100


def _slack() -> float:
    return registry().rounding.percentage_points / 100


def _slack_m() -> float:
    return registry().rounding.distance_km * 1000


def _is_goal_race(draft: PlanDraft, session: Session) -> bool:
    return session.kind == "race" and session.date == draft.goal.race_date


def _runs(week: Week) -> list[Session]:
    return [s for s in week.sessions if s.kind in RUNNING_KINDS]


def _in_order(draft: PlanDraft) -> bool:
    """Whether the weeks are the consecutive Mondays through the race that the checks read.

    ``check_draft`` names what is wrong when they are not.
    """
    weeks = draft.weeks
    return (
        bool(weeks)
        and weeks[0].start_date.weekday() == 0
        and all(
            b.start_date - a.start_date == _WEEK for a, b in zip(weeks, weeks[1:], strict=False)
        )
        and weeks[-1].start_date <= draft.goal.race_date < weeks[-1].start_date + _WEEK
    )


@dataclass(frozen=True)
class _Run:
    """One run, done or planned. An outline week's longest run is dated its Sunday."""

    day: date
    metres: float
    #: The Monday of the draft's week it is planned in, or null for any other run.
    week: date | None = None
    seconds: float | None = None
    #: What a problem calls it.
    name: str = ""


class _Training:
    """What was run through ``through`` and what is planned after it, week by week and run by run.

    ``through`` is the last day that is over: the day before the context's
    ``generated_for``, or ``data_through``, the newest run's, when that is
    later. ``data_through`` alone says what a revision may no longer change.

    A week that has ended counts at what was run, from the context. One before
    the draft's first week that has not ended takes the plan of the other goal
    whose weeks hold it, the soonest race first, as the load projection does;
    a week no plan holds counts as no running.
    """

    def __init__(
        self,
        draft: PlanDraft,
        context: Mapping[str, Any],
        data_through: date | None,
        others: Sequence[PlanDraft],
    ) -> None:
        self.draft = draft
        self.distance: Distance | None = rule_distance(draft.goal.distance_m)
        self.data_through = data_through
        today = context.get("generated_for")
        over = [] if today is None else [date.fromisoformat(str(today)) - timedelta(days=1)]
        if data_through is not None:
            over.append(data_through)
        self.through: date | None = max(over, default=None)
        self.first = draft.weeks[0].start_date
        #: The first day the version can still plan.
        self.start = self.first
        if self.through is not None:
            self.start = max(self.first, self.through + timedelta(days=1))
        self._own = {w.start_date: w for w in draft.weeks}
        self._per_minute = (context.get("zones") or {}).get("trimp_per_minute")
        self._measured: dict[date, Mapping[str, Any]] = {
            date.fromisoformat(str(row["period_start"])): row for row in context.get("weekly") or []
        }
        self._other: dict[date, Week] = {}
        for plan in sorted(others, key=lambda p: p.goal.race_date):
            for week in plan.weeks:
                if week.start_date < self.first and not self.ended(week.start_date):
                    self._other.setdefault(week.start_date, week)
        self.runs = sorted(self._all_runs(context), key=lambda r: r.day)
        self.verdicts = {o.session_id: o.verdict for o in draft.outcomes}
        self._session_days = {s.date for w in draft.weeks for s in _runs(w)}
        self._run_days = {
            r.day for r in self.runs if self.through is not None and r.day <= self.through
        }
        #: Weeks planned as an outline that does not say how long its longest run is.
        self._unknown = [
            w.start_date
            for w in [*self._other.values(), *draft.weeks]
            if not w.detailed and w.long_run_m is None and not self.ended(w.start_date)
        ]

    def ended(self, monday: date) -> bool:
        return self.through is not None and monday + timedelta(days=6) <= self.through

    def frozen(self, monday: date) -> bool:
        """Whether a revision may no longer change a week, as ``check_draft`` has it."""
        return self.data_through is not None and monday + timedelta(days=6) <= self.data_through

    def planned_week(self, monday: date) -> Week | None:
        """The week as the draft plans it, else as the other goal's plan does."""
        return self._own.get(monday) or self._other.get(monday)

    def open_weeks(self) -> list[Week]:
        """The draft's weeks that have not ended."""
        return [w for w in self.draft.weeks if not self.ended(w.start_date)]

    def is_race_week(self, week: Week) -> bool:
        return week.start_date == self.draft.weeks[-1].start_date

    def _all_runs(self, context: Mapping[str, Any]) -> Iterator[_Run]:
        if self.data_through is not None:
            for row in context.get("recent_runs") or []:
                day = date.fromisoformat(str(row["local_date"]))
                if day <= self.data_through and row.get("distance_m") is not None:
                    yield _Run(day, float(row["distance_m"]), seconds=row.get("moving_time_s"))
        for week in self._other.values():
            yield from self._planned_runs(week, own=False, before=self.first)
        for week in self.draft.weeks:
            yield from self._planned_runs(week, own=True, before=self.draft.goal.race_date)

    def _planned_runs(self, week: Week, *, own: bool, before: date) -> Iterator[_Run]:
        monday = week.start_date if own else None
        for s in _runs(week):
            metres = session_distance_m(s)
            if metres is None or s.date >= before:
                continue
            if self.through is None or s.date > self.through:
                yield _Run(s.date, metres, monday, s.planned_duration_s, name=f"session {s.id}")
        if not week.detailed and week.long_run_m and not self.ended(week.start_date):
            yield _Run(
                week.start_date + timedelta(days=6),
                week.long_run_m,
                monday,
                name=f"the long run of the week of {week.start_date}",
            )

    def _was_run(self, session: Session) -> bool:
        """Whether a session whose day is over was run, by its outcome when it has one.

        Without one, a run on its day did it, or a run a day early or late, on
        a day with no session of its own.
        """
        verdict = self.verdicts.get(session.id)
        if verdict is not None:
            return verdict != "missed"
        beside = {session.date - timedelta(days=1), session.date + timedelta(days=1)}
        return bool(self._run_days & ({session.date} | (beside - self._session_days)))

    def counted_sessions(self, week: Week) -> list[Session]:
        """A detailed week's running sessions, without those whose day passed and were not run."""
        return [
            s
            for s in _runs(week)
            if self.through is None or s.date > self.through or self._was_run(s)
        ]

    def longest_m(self, monday: date) -> float:
        """The longest run of a detailed week, done or planned, up to the goal race."""
        return max((r.metres for r in self.runs if monday <= r.day < monday + _WEEK), default=0.0)

    def known_since(self, day: date) -> bool:
        """Whether stored history reaches back to ``day``, so no running since is a break."""
        return bool(self._measured) and min(self._measured) <= day

    def longest_unknown(self, since: date, before: date) -> bool:
        """Whether a week touching ``[since, before)`` is planned without its longest run."""
        return any(m < before and m + timedelta(days=6) >= since for m in self._unknown)

    def distance_m(self, monday: date) -> float | None:
        """A week's running, or None for a week nothing is known of.

        The goal race and what follows it are left out. In a detailed week that
        has begun, the days that are over count at what was run.
        """
        week = self.planned_week(monday)
        if week is None or self.ended(monday):
            row = self._measured.get(monday)
            return None if row is None else float(row["distance_m"])
        if not week.detailed:
            return week_distance_m(week)
        return self.run_m(monday, monday + _WEEK)

    def run_m(self, since: date, before: date) -> float:
        """The running of ``[since, before)``, done or planned, up to the goal race."""
        return sum(r.metres for r in self.runs if since <= r.day < before)

    def trimp(self, monday: date) -> float | None:
        """A week's running TRIMP, None where it is not known and for the draft's own race week.

        A plan prices its running alone, so a measured week counts its runs
        alone too: tennis or a ride would otherwise raise what the plan may
        ask for. The race week's zone minutes hold the race, whose load is not the plan's to limit.
        """
        week = self.planned_week(monday)
        if week is None or self.ended(monday):
            measured = self._measured.get(monday, {}).get("trimp_running")
            return None if measured is None else float(measured)
        if self.is_race_week(week):
            return None
        if week.planned_zone_minutes is None or self._per_minute is None:
            return None
        return planned_trimp(week.planned_zone_minutes, self._per_minute)

    def recent_high(
        self, monday: date, figure: Callable[[date], float | None], weeks_back: float
    ) -> float | None:
        """The highest of the weeks before ``monday``, or None when none of them held any."""
        known = [figure(monday - _WEEK * k) for k in range(1, int(weeks_back) + 1)]
        return max((v for v in known if v), default=None)


# -- the verdict and the improvement ----------------------------------------


def _expected_at_race(draft: PlanDraft) -> float | None:
    return draft.weeks[-1].expected_vdot


def _fitness_now(training: _Training, context: Mapping[str, Any]) -> float | None:
    """Where the expected curve starts: the series, else the estimate, else the first open week."""
    draft = training.draft
    now = (context.get("fitness_now") or {}).get("best_efforts_vdot")
    if now is not None:
        return float(now)
    if draft.assessment.estimate_s is not None:
        return vdot(draft.goal.distance_m, draft.assessment.estimate_s)
    weeks = training.open_weeks()
    return weeks[0].expected_vdot if weeks else None


def _improvement(distance_m: float, now: float, then: float) -> float:
    """How much faster ``then`` is than ``now`` at a distance, as a fraction of the time."""
    return 1 - time_for_vdot(distance_m, then) / time_for_vdot(distance_m, now)


def conversion_slower(
    distance: Distance | None, through: date | None, week_m: Callable[[date], float | None]
) -> float:
    """How much slower a goal is than its converted time, as a fraction: 0 but for a marathon.

    A marathon time converted from shorter races is too fast for most runners,
    and more so on few kilometres. ``week_m`` is the distance run in the week
    from a Monday, None when it is not known, and is asked for the last whole
    weeks up to ``through``, the last day that is over.
    """
    if distance != "marathon":
        return 0.0
    weeks: list[float] = []
    if through is not None:
        last = through - timedelta(days=through.weekday())
        if through.weekday() != 6:
            last -= _WEEK
        back = int(registry().value("distance-conversion", "low_volume_weeks"))
        known = [week_m(last - _WEEK * k) for k in range(back)]
        weeks = [metres for metres in known if metres is not None]
    low = registry().value("distance-conversion", "low_volume_km") * 1000
    few = bool(weeks) and sum(weeks) / len(weeks) < low
    return _pct("distance-conversion", "marathon_low_volume_pct" if few else "marathon_pct")


def _band_fast_offset(context: Mapping[str, Any]) -> float | None:
    """How far the best-efforts band's fast edge sits above the prediction, in VDOT units.

    Every distance gives the same offset, since the band is one pair of VDOT
    offsets turned into times, so the first with a band will do.
    """
    for item in (context.get("predictions") or {}).get("items") or []:
        for model in item.get("models") or []:
            if model.get("model") == "best_efforts" and model.get("low_s") is not None:
                metres = float(item["distance_m"])
                fast = vdot(metres, model["low_s"]) - vdot(metres, model["predicted_time_s"])
                return float(fast)
    return None


def _has_near_effort(distance_m: float, context: Mapping[str, Any], today: date | None) -> bool:
    """Whether an effort of the last 90 days lies from about half to twice the goal distance.

    The context's efforts end at the newest run, so after a break they can all be
    older than that. Each distance's newest effort is dated, not its best, which
    may be an older one.

    The lower bound admits a 10 km for a half marathon. A percent is allowed above
    twice, so a course a few metres off its distance counts.
    """
    least = distance_m * _pct("verdict", "near_effort_min_pct")
    efforts = (context.get("predictions") or {}).get("recent_best_efforts") or []
    near = [e for e in efforts if least <= float(e["distance_m"]) <= 1.01 * distance_m * 2]
    if today is None:
        return bool(near)
    since = today - timedelta(days=registry().value("verdict", "near_effort_days"))
    return any(date.fromisoformat(str(e["newest_local_date"])) >= since for e in near)


def rules_verdict(training: _Training, context: Mapping[str, Any]) -> RulesVerdict | None:
    """The most hopeful verdict the rules allow, or None without a race-week ``expected_vdot``."""
    draft = training.draft
    expected = _expected_at_race(draft)
    if expected is None:
        return None
    goal = draft.goal
    capped_by: list[str] = []

    now = _fitness_now(training, context)
    if now is not None:
        outer = _pct("improvement", "outer_pct")
        held = (context.get("fitness_peak") or {}).get("best_efforts_vdot")
        ceiling = expected_ceiling(goal.distance_m, now, held, most_faster=outer)
        if expected > ceiling:
            capped_by.append(
                f"The plan expects {expected:.1f}, but only {ceiling:.1f} counts: more than "
                f"{outer:.0%} faster than today, and above any level held in the last "
                f"{registry().value('improvement', 'held_within_years'):g} years"
            )
            expected = ceiling

    fast = _band_fast_offset(context)
    if fast is None:
        faster = time_for_vdot(goal.distance_m, expected) * (1 - _pct("verdict", "no_band_pct"))
        reach = vdot(goal.distance_m, faster)
    else:
        reach = expected + fast
    slower = conversion_slower(training.distance, training.through, training.distance_m)
    needed = needed_vdot(goal.distance_m, goal.target_time_s, slower=slower)
    allowed: Verdict = (
        "likely" if needed <= expected else "possible" if needed <= reach else "unlikely"
    )

    limits: list[str] = []
    ahead = registry().value("verdict", "max_weeks_ahead")
    planned_on = context.get("generated_for") or training.data_through
    today = None if planned_on is None else date.fromisoformat(str(planned_on))
    if today is not None:
        days = (goal.race_date - today).days
        if days > ahead * 7:
            limits.append(f"At most possible, since the race is more than {ahead:g} weeks away")
    if not _has_near_effort(goal.distance_m, context, today):
        limits.append(
            "At most possible, since no effort in the last "
            f"{registry().value('verdict', 'near_effort_days'):g} days lies from about half "
            "to twice the goal distance"
        )
    if limits and allowed == "likely":
        allowed = "possible"
        capped_by += limits
    return RulesVerdict(allowed, needed, expected, reach, capped_by)


def _improvement_breaches(training: _Training, context: Mapping[str, Any]) -> Iterator[Breach]:
    expected = _expected_at_race(training.draft)
    now = _fitness_now(training, context)
    if expected is None or now is None:
        return
    rise = _improvement(training.draft.goal.distance_m, now, expected)
    if rise > _pct("improvement", "reason_pct"):
        yield Breach(
            "improvement",
            None,
            f"the plan expects VDOT to go from {now:.1f} to {expected:.1f}, {rise:.1%} faster at "
            f"the goal distance, more than {_pct('improvement', 'reason_pct'):.0%}",
        )


# -- the steps from run to run and week to week -------------------------------


def _single_run_breaches(training: _Training, notes: list[str]) -> Iterator[Breach]:
    window = timedelta(days=int(registry().value("single-run", "window_days")))
    step = _pct("single-run", "max_step_pct")
    for run in training.runs:
        if run.week is None:
            continue
        since = run.day - window
        before = max((r.metres for r in training.runs if since <= r.day < run.day), default=0.0)
        if run.metres <= before * (1 + step) + _slack_m():
            continue
        if training.longest_unknown(since, run.day):
            notes.append(
                f"{run.name}, {format_km(run.metres)}, cannot be held to the single-run step: an "
                "outline week in the 30 days before it does not say how long its long run is"
            )
        elif before == 0 and training.known_since(since):
            yield Breach(
                "single-run",
                run.week,
                f"{run.name} is {format_km(run.metres)}, and the athlete has not run, and no plan "
                f"has a run, in the {window.days} days before it, so there is nothing recent to "
                "measure the step against",
            )
        elif before == 0:
            notes.append(
                f"{run.name}, {format_km(run.metres)}, cannot be held to the single-run step: no "
                "run is known in the 30 days before it, so rebuild from short runs"
            )
        else:
            yield Breach(
                "single-run",
                run.week,
                f"{run.name} is {format_km(run.metres)}, {run.metres / before - 1:.0%} longer "
                f"than the longest run of the 30 days before it, {format_km(before)}",
            )


def _week_rise_breaches(training: _Training, notes: list[str]) -> Iterator[Breach]:
    back = registry().value("week-distance", "weeks_back")
    load_back = registry().value("week-load", "weeks_back")
    for week in training.open_weeks():
        monday = week.start_date
        metres = training.distance_m(monday)
        high = training.recent_high(monday, training.distance_m, back)
        limit = _pct("week-distance", "max_rise_pct")
        if metres is not None and high is None and metres > _slack_m():
            if training.known_since(monday - _WEEK * back):
                yield Breach(
                    "week-distance",
                    monday,
                    f"the week of {monday} is {format_km(metres)}, and the athlete has not run, "
                    f"and no plan has a run, in the {back:g} weeks before it, so there is nothing "
                    "recent to measure the step against",
                )
            else:
                notes.append(
                    f"the week of {monday}, {format_km(metres)}, cannot be held to the "
                    f"week-distance step: no run is known in the {back:g} weeks before it"
                )
        elif metres is not None and high and metres > high * (1 + limit) + _slack_m():
            rise = metres / high - 1
            text = (
                f"the week of {monday} is {format_km(metres)}, {rise:.0%} above the highest of "
                f"the {back:g} weeks before it, {format_km(high)}"
            )
            yield Breach("week-distance", monday, text)
            strong = _pct("week-distance", "strong_reason_pct")
            if rise > strong:
                notes.append(
                    f"{text}: a rise above {strong:.0%} has some evidence against it, so its "
                    "reason has to be a strong one"
                )
        trimp = training.trimp(monday)
        load = training.recent_high(monday, training.trimp, load_back)
        limit = _pct("week-load", "max_rise_pct")
        if trimp and load is None:
            rested = training.recent_high(monday, training.distance_m, load_back) is None
            if rested and training.known_since(monday - _WEEK * load_back):
                yield Breach(
                    "week-load",
                    monday,
                    f"the week of {monday} plans a TRIMP of {trimp:.0f}, and the athlete has not "
                    f"run, and no plan has a run, in the {load_back:g} weeks before it, so there "
                    "is nothing recent to measure the step against",
                )
            else:
                notes.append(
                    f"the week of {monday}, a TRIMP of {trimp:.0f}, cannot be held to the "
                    f"week-load step: no load is known in the {load_back:g} weeks before it"
                )
        elif trimp is not None and load and trimp / load > 1 + limit + _slack():
            yield Breach(
                "week-load",
                monday,
                f"the week of {monday} plans a TRIMP of {trimp:.0f}, {trimp / load - 1:.0%} above "
                f"the highest of the {load_back:g} weeks before it, {load:.0f}",
            )


def _recovery_breaches(training: _Training) -> Iterator[Breach]:
    """More than three weeks in a row, counted from the plan's first, without a lighter one.

    A week is lighter when its distance or its TRIMP is far enough below the
    highest of the four before it. A week without running starts the count again.
    """
    most = int(registry().value("recovery-week", "max_building_weeks"))
    drop = _pct("recovery-week", "min_drop_pct")
    back = registry().value("week-distance", "weeks_back")

    def lighter(monday: date, figure: Callable[[date], float | None]) -> bool:
        value, high = figure(monday), training.recent_high(monday, figure, back)
        return value is not None and high is not None and value / high <= 1 - drop + _slack()

    building = 0
    for week in training.draft.weeks[:-1]:
        monday = week.start_date
        rested = not training.distance_m(monday)
        if rested or lighter(monday, training.distance_m) or lighter(monday, training.trimp):
            building = 0
            continue
        building += 1
        if building > most and not training.ended(monday):
            yield Breach(
                "recovery-week",
                monday,
                f"the week of {monday} is the {building}th in a row without a lighter week, one "
                f"at least {drop:.0%} below the highest of the {back:g} weeks before it",
            )


# -- easy and hard ------------------------------------------------------------


def _easy_and_total(draft: PlanDraft, week: Week) -> tuple[float, float] | None:
    """A week's planned minutes in zones 1 and 2 and in all zones, up to the goal race.

    The race's target time comes out of zones 3 to 5 first, where a race is
    run, and out of the easy zones only once those are empty. Runs after the
    race come out of the easy zones.
    """
    minutes = week.planned_zone_minutes
    if minutes is None:
        return None
    easy, hard = sum(minutes[:2]), sum(minutes[2:])
    if any(_is_goal_race(draft, s) for s in week.sessions):
        race = draft.goal.target_time_s / 60
        after = sum(
            s.planned_duration_s or 0.0 for s in _runs(week) if s.date > draft.goal.race_date
        )
        easy = max(0.0, easy - max(0.0, race - hard) - after / 60)
        hard = max(0.0, hard - race)
    return easy, easy + hard


def _easy_share_breaches(training: _Training) -> Iterator[Breach]:
    draft = training.draft
    easy = total = 0.0
    name = "marathon_week_min_pct" if training.distance == "marathon" else "week_min_pct"
    floor = _pct("easy-share", name)
    for week in training.open_weeks():
        minutes = _easy_and_total(draft, week)
        if minutes is None or minutes[1] <= 0:
            continue
        easy, total = easy + minutes[0], total + minutes[1]
        share = minutes[0] / minutes[1]
        raced = any(s.kind == "race" for s in week.sessions)
        if not raced and share < floor - _slack():
            yield Breach(
                "easy-share",
                week.start_date,
                f"the week of {week.start_date} plans {share:.0%} of its time in zones 1 and 2, "
                f"under {floor:.0%}",
            )
    plan_floor = _pct("easy-share", "plan_min_pct")
    if total > 0 and easy / total < plan_floor - _slack():
        yield Breach(
            "easy-share",
            None,
            f"the plan's weeks that have not ended have {easy / total:.0%} of their time in zones "
            f"1 and 2 without the race, under {plan_floor:.0%}",
        )


def _hard_sessions(training: _Training, week: Week) -> tuple[int, int] | None:
    """How many hard sessions a week holds, the goal race left out, and of how many runs.

    A long run with race pace in it is written as a ``tempo``, so it is one of them.
    A session replaced by another run is one of the runs and not a hard one.
    """
    draft = training.draft
    if not week.detailed:
        if week.hard_sessions is None:
            return None
        return week.hard_sessions, draft.constraints.runs_per_week
    runs = training.counted_sessions(week)
    hard = [
        s
        for s in runs
        if s.kind in HARD_KINDS
        and not _is_goal_race(draft, s)
        and training.verdicts.get(s.id) != "replaced"
    ]
    return len(hard), len(runs)


def _hard_session_breaches(training: _Training) -> Iterator[Breach]:
    for week in training.open_weeks():
        counted = _hard_sessions(training, week)
        if counted is None:
            continue
        hard, runs = counted
        limit = int(
            registry().value(
                "hard-sessions", "max_on_three_runs" if runs <= 3 else "max_on_more_runs"
            )
        )
        if hard > limit:
            yield Breach(
                "hard-sessions",
                week.start_date,
                f"the week of {week.start_date} has {hard} hard sessions on {runs} "
                f"run{'' if runs == 1 else 's'}, more than {limit}",
            )


# -- the long run -------------------------------------------------------------


def _share_limit(training: _Training, runs: int, total_m: float, peak_m: float) -> float:
    if runs >= 6:
        return _pct("long-run-share", "max_pct_on_more_runs")
    if runs == 5:
        return _pct("long-run-share", "max_pct_on_five_runs")
    near_peak = total_m >= peak_m * (1 - _pct("long-run-share", "peak_within_pct"))
    if training.distance == "marathon" and near_peak:
        return _pct("long-run-share", "marathon_peak_pct")
    return _pct("long-run-share", "max_pct_on_four_runs")


def _long_run_share_breaches(training: _Training) -> Iterator[Breach]:
    """Skips a week with a race in it, and one of one or two runs, which no limit fits."""
    draft = training.draft
    peak = max((training.distance_m(w.start_date) or 0.0 for w in draft.weeks), default=0.0)
    for week in training.open_weeks():
        sessions = training.counted_sessions(week)
        runs = len(sessions) if week.detailed else draft.constraints.runs_per_week
        longest = training.longest_m(week.start_date) if week.detailed else week.long_run_m
        total = training.distance_m(week.start_date)
        if runs < 3 or not longest or not total or any(s.kind == "race" for s in sessions):
            continue
        limit = _share_limit(training, runs, total, peak)
        if longest / total > limit + _slack():
            yield Breach(
                "long-run-share",
                week.start_date,
                f"the longest run of the week of {week.start_date}, {format_km(longest)}, is "
                f"{longest / total:.0%} of the week, more than {limit:.0%} on {runs} runs",
            )


def _easy_seconds_per_metre(draft: PlanDraft) -> float | None:
    """The planned pace of the plan's longest long run, else of its longest easy run."""
    for kind in ("long", "easy"):
        paced = [
            (metres, s.planned_duration_s)
            for week in draft.weeks
            for s in week.sessions
            if s.kind == kind and s.planned_duration_s and (metres := session_distance_m(s))
        ]
        if paced:
            metres, seconds = max(paced)
            return seconds / metres
    return None


def _long_run_length_breaches(training: _Training, notes: list[str]) -> Iterator[Breach]:
    """The longest run of a half marathon or marathon plan, runs already done counted.

    A half marathon's counts from the plan's first day, a marathon's in its weeks before the
    race, the days to the race rounded to the nearest whole week.
    """
    distance, race = training.distance, training.draft.goal.race_date
    if distance not in ("half", "marathon"):
        return
    rule = f"long-run-{distance}"

    def value(name: str) -> float:
        return registry().value(rule, name)

    shortest = value("km_min") * 1000
    done = [r for r in training.runs if r.day < race]

    if distance == "marathon":
        longest_m = value("km_max") * 1000
        limit_s = value("minutes_max") * 60
        pace = _easy_seconds_per_metre(training.draft)
        for run in done:
            if run.week is None:
                continue
            per_metre = run.seconds / run.metres if run.seconds else pace
            cap = longest_m if per_metre is None else min(longest_m, limit_s / per_metre)
            if run.metres > cap + _slack_m():
                yield Breach(
                    rule,
                    run.week,
                    f"{run.name} is {format_km(run.metres)}, longer than {format_km(cap)}, the "
                    f"earlier of {format_km(longest_m)} and {format_duration(limit_s)}",
                )
        # A slower runner reaches the time before the distance.
        if pace is not None:
            shortest = min(shortest, limit_s / pace)
        half_week = timedelta(days=3)
        latest = race - _WEEK * value("weeks_before_min") + half_week
        earliest = race - _WEEK * value("weeks_before_max") - half_week
        last_start = latest
        when = (
            f" {value('weeks_before_min'):g} to {value('weeks_before_max'):g} weeks before the race"
        )
    else:
        latest, earliest = race - timedelta(days=1), training.first
        last_start = race - timedelta(days=registry().value("taper-half", "days_max"))
        when = " before the race"

    def reaches(run: _Run) -> bool:
        return run.metres >= shortest - _slack_m() and earliest <= run.day <= latest

    if any(reaches(r) for r in done):
        return
    # What the plan has no time for is not a rule it breaks: past the last day of
    # the window, or for a half marathon once the taper has begun.
    if training.start > last_start:
        longest = max((r.metres for r in done), default=0.0)
        notes.append(
            f"The plan starts too late for a run of {format_km(shortest)}{when}; the longest "
            f"known is {format_km(longest)}"
        )
        return
    if any(earliest <= m + timedelta(days=6) <= latest for m in training._unknown):
        # The outline week without its long run is a problem of its own.
        return
    longest = max((r.metres for r in done if r.day >= training.first), default=0.0)
    yield Breach(
        rule,
        None,
        f"no run of at least {format_km(shortest)} is planned{when}; the plan's longest run is "
        f"{format_km(longest)}",
    )


# -- the taper and the checkpoint ----------------------------------------------


def _last_week_m(training: _Training) -> float | None:
    """The running of the last days before the race.

    The race week's up to the race, or for a race on Monday to Thursday, whose
    week holds little before it, the seven days before it. None when those
    reach into an outline week.
    """
    race = training.draft.goal.race_date
    race_week = training.draft.weeks[-1].start_date
    since = race_week if race.weekday() >= 4 else race - _WEEK
    for monday in {race_week, since - timedelta(days=since.weekday())}:
        week = training.planned_week(monday)
        if week is not None and not week.detailed and not training.ended(monday):
            return None
    return training.run_m(since, race)


def _taper_breaches(training: _Training) -> Iterator[Breach]:
    if training.distance is None:
        return
    rule = f"taper-{training.distance}"
    race_week = training.draft.weeks[-1].start_date
    before = [training.first - _WEEK * k for k in range(4, 0, -1)]
    mondays = [*before, *(w.start_date for w in training.draft.weeks[:-1])]
    peak = max((training.distance_m(m) or 0.0 for m in mondays), default=0.0)
    last = _last_week_m(training)
    if last is not None and peak > 0 and not training.ended(race_week):
        cut = 1 - last / peak
        low, high = _pct(rule, "cut_min_pct"), _pct(rule, "cut_max_pct")
        if not low - _slack() <= cut <= high + _slack():
            yield Breach(
                rule,
                race_week,
                f"the last week before the race is {format_km(last)} without it, {cut:.0%} below "
                f"the biggest week, {format_km(peak)}; the taper cuts {low:.0%} to {high:.0%}",
            )
    if training.distance != "marathon":
        return
    for monday in (race_week - _WEEK, race_week):
        this, earlier = training.distance_m(monday), training.distance_m(monday - _WEEK)
        own = monday if monday >= training.first else race_week
        if this is not None and earlier and this >= earlier and not training.ended(monday):
            yield Breach(
                rule,
                own,
                f"the week of {monday}, {format_km(this)}, is not lower than the week before it, "
                f"{format_km(earlier)}; a marathon taper falls every week",
            )


def _checkpoint_breaches(training: _Training) -> Iterator[Breach]:
    draft = training.draft
    if training.distance is None:
        return
    rule = f"checkpoint-{training.distance}"
    over = registry().value(rule, "over_weeks")
    if len(draft.weeks) <= over:
        return
    races = {s.id for w in draft.weeks for s in w.sessions if _is_goal_race(draft, s)}
    if not any(
        c.target_time_s is not None and c.session_id not in races for c in draft.checkpoints
    ):
        yield Breach(
            rule,
            None,
            f"the plan is {len(draft.weeks)} weeks, over {over:g}, and has no checkpoint with a "
            "target time besides the race",
        )


# -- the rule ids and the exceptions -------------------------------------------


def _id_problems(
    draft: PlanDraft, previous: PlanVersion | None, data_through: date | None
) -> Iterator[str]:
    """Every rule id a plan can still change names a rule in the registry, for its distance.

    What a revision may not change is skipped: it may name a rule since retired.
    """
    frozen = data_through if previous is not None else None
    distance = rule_distance(draft.goal.distance_m)

    def unknown(where: str, ids: Iterable[str]) -> Iterator[str]:
        for rule_id in ids:
            rule = registry().find(rule_id)
            if rule is None:
                yield f"{where} names the rule {rule_id}, which is not in the registry"
            elif not applies(rule, distance):
                yield (
                    f"{where} names the rule {rule_id}, which is for "
                    f"{', '.join(rule.distances)} and not for this goal's distance"
                )

    yield from unknown("the assessment", draft.assessment.rules)
    for week in draft.weeks:
        if frozen is None or week.start_date + timedelta(days=6) > frozen:
            yield from unknown(f"the week of {week.start_date}", week.rules)
        for s in week.sessions:
            if frozen is None or s.date > frozen:
                yield from unknown(f"session {s.id}", s.rules)
    mondays = {w.start_date for w in draft.weeks}
    for exception in draft.rule_exceptions:
        monday = exception.week_start
        if monday is not None and monday not in mondays:
            yield (
                f"the exception to {exception.rule} names the week of {monday}, which is not a "
                "week of the plan"
            )
        if frozen is not None and monday is not None and monday + timedelta(days=6) <= frozen:
            continue
        yield from unknown("an exception", [exception.rule])
        rule = registry().find(exception.rule)
        if rule is not None and rule.enforcement == "refuse":
            yield f"the rule {rule.id} takes no exception"


def _kept_exception_problems(
    draft: PlanDraft, previous: PlanVersion | None, data_through: date | None
) -> Iterator[str]:
    """An ended week's exceptions stay as they were, as the week does: the athlete reads the
    reason in the version shown."""
    if previous is None or data_through is None:
        return

    def ended(plan: PlanDraft) -> list[RuleException]:
        return [
            e
            for e in plan.rule_exceptions
            if e.week_start is not None and e.week_start + timedelta(days=6) <= data_through
        ]

    kept, had = ended(draft), ended(previous)
    for e in had:
        if e not in kept:
            yield (
                f"the exception to {e.rule} for the week of {e.week_start} in the previous version "
                "is missing from the draft or differs; an ended week keeps its exceptions"
            )
    for e in kept:
        if e not in had:
            yield (
                f"an exception to {e.rule} is given for the week of {e.week_start}, which has "
                "ended; past weeks are frozen"
            )


def _field_problems(training: _Training) -> Iterator[str]:
    """The rule ids and outline figures every week not yet ended carries."""
    draft = training.draft
    if not draft.assessment.rules:
        yield "the assessment names no rule; give the ids of the training rules it rests on"
    for week in draft.weeks:
        if training.frozen(week.start_date):
            continue
        where = f"week of {week.start_date}"
        if not week.rules:
            yield f"{where} has not ended and names no rule; give the ids of those that shape it"
        for name in ("long_run_m", "hard_sessions"):
            stated = getattr(week, name) is not None
            if week.detailed and stated:
                yield f"{where} is detailed, so its sessions give its {name}; leave it out"
            elif not week.detailed and not stated:
                yield f"{where} is an outline and needs {name}"
        if (week.long_run_m or 0.0) > (week.planned_distance_m or 0.0) and not week.detailed:
            yield (
                f"{where} has a long run of {format_km(week.long_run_m or 0.0)}, more than its "
                f"planned distance, {format_km(week.planned_distance_m or 0.0)}"
            )
        for s in week.sessions:
            if training.data_through is not None and s.date <= training.data_through:
                continue
            guided = s.kind == "long" or s.kind in HARD_KINDS
            if guided and not _is_goal_race(draft, s) and not s.rules:
                yield (
                    f"session {s.id} is a long or hard run and names no rule; give the ids of "
                    "those that shape it"
                )


def _how_to_except(breach: Breach) -> str:
    week = "null" if breach.week is None else str(breach.week)
    return (
        f"change the plan, or give the reason in rule_exceptions with rule {breach.rule} and "
        f"week_start {week}"
    )


def check_rules(
    draft: PlanDraft,
    *,
    previous: PlanVersion | None,
    context: Mapping[str, Any],
    data_through: date | None,
    others: Sequence[PlanDraft] = (),
) -> RuleReport:
    """Hold a draft to the training rules.

    ``others`` are the other goals' plans still to be run, which a queued
    goal's first weeks are measured against.
    """
    report = RuleReport()
    report.problems.extend(_id_problems(draft, previous, data_through))
    if draft.result is not None:
        return report
    report.problems.extend(_kept_exception_problems(draft, previous, data_through))
    if not _in_order(draft):
        return report
    training = _Training(draft, context, data_through, others)
    report.problems.extend(_field_problems(training))

    verdict = report.verdict = rules_verdict(training, context)
    if verdict is not None:
        report.notes.append(verdict.sentence())
        if _VERDICTS.index(draft.assessment.verdict) < _VERDICTS.index(verdict.allowed):
            report.problems.append(
                f"the verdict is {draft.assessment.verdict}, more hopeful than the rule allows. "
                f"{verdict.sentence()} The verdict takes no exception"
            )

    breaches = report.breaches = [
        *_improvement_breaches(training, context),
        *_single_run_breaches(training, report.notes),
        *_week_rise_breaches(training, report.notes),
        *_recovery_breaches(training),
        *_easy_share_breaches(training),
        *_hard_session_breaches(training),
        *_long_run_share_breaches(training),
        *_long_run_length_breaches(training, report.notes),
        *_taper_breaches(training),
        *_checkpoint_breaches(training),
    ]
    given = {(e.rule, e.week_start) for e in draft.rule_exceptions}
    report.problems.extend(
        f"{b.text} ({b.rule}); {_how_to_except(b)}"
        for b in breaches
        if (b.rule, b.week) not in given
    )
    broken = {(b.rule, b.week) for b in breaches}
    for e in draft.rule_exceptions:
        rule = registry().find(e.rule)
        ended = e.week_start is not None and training.ended(e.week_start)
        if (
            rule is not None
            and rule.enforcement == "reason"
            and not ended
            and (e.rule, e.week_start) not in broken
        ):
            where = "the plan" if e.week_start is None else f"the week of {e.week_start}"
            report.notes.append(
                f"The exception to {e.rule} for {where} matches no breach of that rule; remove it "
                "or correct its week_start, since the athlete reads it"
            )
    return report
