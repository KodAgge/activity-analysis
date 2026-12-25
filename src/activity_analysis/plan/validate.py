"""Semantic checks a draft must pass beyond what the schema can say.

The schema refuses a malformed file; these refuse a well-formed plan that
contradicts itself, the athlete's constraints or the history it revises. Each
problem is one sentence, so Claude can read the list and fix the draft.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Mapping
from datetime import date, timedelta
from typing import Any

from activity_analysis.plan.distance import step_distances_m, steps_distance_m, week_distance_m
from activity_analysis.plan.models import (
    EXPECTED_VDOT_START_TOLERANCE,
    RUNNING_KINDS,
    ZONE_MINUTES_TOLERANCE,
    Checkpoint,
    Outcome,
    PlanDraft,
    PlanVersion,
    Session,
)
from activity_analysis.plan.render import format_km

#: Goal ids that name another route: ``GET /api/plans/rules`` serves the training
#: rules, and the app's ``/plan/method`` explains them.
RESERVED_GOAL_IDS = frozenset({"rules", "method"})


def resolve_pointer(document: Any, pointer: str) -> Any:
    """Follow an RFC 6901 JSON Pointer, raising ``KeyError`` when it does not resolve."""
    if pointer == "":
        return document
    if not pointer.startswith("/"):
        raise KeyError(pointer)
    node = document
    for raw in pointer[1:].split("/"):
        token = raw.replace("~1", "/").replace("~0", "~")
        if isinstance(node, Mapping):
            if token not in node:
                raise KeyError(pointer)
            node = node[token]
        elif isinstance(node, list):
            # ASCII only: "²".isdigit() is true and int("²") raises.
            if not (token.isascii() and token.isdigit()) or (len(token) > 1 and token[0] == "0"):
                raise KeyError(pointer)
            index = int(token)
            if index >= len(node):
                raise KeyError(pointer)
            node = node[index]
        else:
            raise KeyError(pointer)
    return node


def _sessions(draft: PlanDraft) -> dict[str, Session]:
    return {s.id: s for week in draft.weeks for s in week.sessions}


#: The verdicts under which a checkpoint was not run at its distance, so it has no time.
_UNTIMED_VERDICTS = frozenset({"partial", "missed", "moved", "replaced"})


def checkpoints_without_result(
    plan: PlanDraft, data_through: date | None
) -> list[tuple[Checkpoint, Session, Outcome | None]]:
    """Each checkpoint still owed a ``result_time_s``, with its session and its outcome.

    That is a checkpoint without a result whose session is dated on or before
    ``data_through`` and has no outcome saying it was not run at its distance:
    an outcome of ``done``, or none yet. The Key sessions card shows "run, no
    time" for such a checkpoint until a revision records its time. Nothing is
    owed before any run, with ``data_through`` null, and nothing by a
    checkpoint that is the race itself, whose time is the goal's ``result``,
    as the card reads it.
    """
    if data_through is None:
        return []
    sessions = _sessions(plan)
    outcomes = {o.session_id: o for o in plan.outcomes}
    owed: list[tuple[Checkpoint, Session, Outcome | None]] = []
    for checkpoint in plan.checkpoints:
        session = sessions.get(checkpoint.session_id)
        outcome = outcomes.get(checkpoint.session_id)
        if (
            checkpoint.result_time_s is None
            and session is not None
            and session.date <= data_through
            and not (session.kind == "race" and session.date == plan.goal.race_date)
            and (outcome is None or outcome.verdict not in _UNTIMED_VERDICTS)
        ):
            owed.append((checkpoint, session, outcome))
    return owed


def _garmin_vo2max_known(context: Mapping[str, Any]) -> bool:
    """Whether the context holds a Garmin VO2max for the outlook to start from."""
    fitness_now = context.get("fitness_now")
    return isinstance(fitness_now, Mapping) and fitness_now.get("garmin_vo2max") is not None


def _start_problems(
    draft: PlanDraft, data_through: date | None, context: Mapping[str, Any]
) -> list[str]:
    """Check 21: the curve starts within reach of the best-efforts series.

    Skipped when the context holds no series value, since the curve then
    starts from Claude's estimate.
    """
    fitness_now = context.get("fitness_now")
    start = fitness_now.get("best_efforts_vdot") if isinstance(fitness_now, Mapping) else None
    if start is None:
        return []
    for week in draft.weeks:
        if data_through is not None and week.start_date + timedelta(days=6) <= data_through:
            continue
        if week.expected_vdot is not None and (
            abs(week.expected_vdot - start) > EXPECTED_VDOT_START_TOLERANCE
        ):
            return [
                f"week of {week.start_date} expects VDOT {week.expected_vdot:.1f}, more than "
                f"{EXPECTED_VDOT_START_TOLERANCE:g} from the best-efforts series' "
                f"{start:.1f} at data_through; the curve starts there"
            ]
        return []
    return []


def _detail_problems(
    draft: PlanDraft, data_through: date | None, context: Mapping[str, Any]
) -> list[str]:
    """Checks 16 to 21: a week that has not ended carries the load and VO2max outlook."""
    problems: list[str] = []
    problems.extend(_start_problems(draft, data_through, context))
    # A store without Garmin's VO2max, such as a Strava-only one, has no value for
    # the expected curve to start from, so check 16 does not ask for one.
    fields = ["planned_zone_minutes", "expected_vdot"]
    if _garmin_vo2max_known(context):
        fields.append("expected_garmin_vo2max")
    for week in draft.weeks:
        if data_through is not None and week.start_date + timedelta(days=6) <= data_through:
            continue
        start = week.start_date
        for field in fields:
            if getattr(week, field) is None:
                problems.append(f"week of {start} has not ended and needs {field}")
        if not week.detailed:
            continue
        if week.load_note is None or not week.load_note.strip():
            problems.append(
                f"week of {start} is detailed and has not ended, so it needs a load_note"
            )
        # Check 8 freezes sessions dated on or before data_through, so a past session
        # cannot be asked to gain a heart rate or a duration.
        future = [s for s in week.sessions if data_through is None or s.date > data_through]
        running = [s for s in future if s.kind in RUNNING_KINDS]
        for s in future:
            if s.kind not in ("easy", "long"):
                continue
            for step in s.steps:
                if step.speed is not None:
                    problems.append(
                        f"session {s.id} is an easy or long run, so its {step.role} step "
                        "gives a heart rate, not a speed"
                    )
                if step.role != "strides" and step.heart_rate is None:
                    problems.append(
                        f"session {s.id} is an easy or long run, so its {step.role} step "
                        "needs a heart_rate"
                    )
        missing = [s.id for s in running if s.planned_duration_s is None]
        for session_id in missing:
            problems.append(f"session {session_id} is a run and needs planned_duration_s")
        # A week holding a past session has a total no one can check against its frozen
        # sessions' unknown durations, so only a wholly future week is held to check 19.
        whole = len(future) == len(week.sessions)
        if week.planned_zone_minutes is not None and not missing and whole:
            planned = sum(s.planned_duration_s or 0.0 for s in running) / 60
            zoned = sum(week.planned_zone_minutes)
            if abs(zoned - planned) > ZONE_MINUTES_TOLERANCE * planned:
                problems.append(
                    f"week of {start} plans {zoned:g} zone minutes, but its runs last "
                    f"{planned:g} minutes, more than {ZONE_MINUTES_TOLERANCE:.0%} apart"
                )
    return problems


#: The description blocks check 24 reads, by label with its case, spaces and hyphens dropped.
_BLOCKS = {"warmup": "warmup", "mainset": "main", "cooldown": "cooldown"}
_DISTANCE = re.compile(r"(\d+(?:\.\d+)?)\s*(km|m)\b")
#: A distance that is not a pace, such as the ``5 km`` of ``at 5 km race pace``.
_NOT_PACE = re.compile(r"(\d+(?:\.\d+)?)\s*(km|m)\b(?!\s+(?i:(?:race\s+)?pace)\b)")
_REPS = re.compile(r"(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(km|m)\b")


def _metres(value: str, unit: str) -> float:
    return float(value) * 1000 if unit == "km" else float(value)


def _block_items(description: str) -> dict[str, list[str]]:
    """The items of each warm-up, main set and cool-down block, by block.

    A block is a label line ending in ``:`` and the ``- `` items under it, up to
    a blank line, as the Plan view reads a description. A label matches with
    any case and with ``-``, a space or nothing between its two words.
    """
    items: dict[str, list[str]] = {}
    block: str | None = None
    for raw in description.splitlines():
        line = raw.strip()
        if not line:
            block = None
        elif line.endswith(":") and not line.startswith("- "):
            block = _BLOCKS.get(re.sub(r"[\s-]+", "", line[:-1].lower()))
        elif block is not None and line.startswith("- "):
            items.setdefault(block, []).append(line[2:])
    return items


def _main_set_problems(session: Session, items: list[str]) -> list[str]:
    """A main set's ``N x D`` figures and recovery distance are its steps'.

    Each ``N x D`` must be a work or strides step's repeat and distance, and the last
    distance before ``between`` in an item, paces left out, a recovery step's,
    only against steps written by distance.
    """
    problems: list[str] = []
    reps_steps = [
        s for s in session.steps if s.role in ("work", "strides") and s.distance_m is not None
    ]
    roles = " and ".join(r for r in ("work", "strides") if any(s.role == r for s in reps_steps))
    recoveries = [s for s in session.steps if s.role == "recovery" and s.distance_m is not None]
    for item in items:
        for reps in _REPS.finditer(item):
            count, metres = int(reps.group(1)), _metres(reps.group(2), reps.group(3))
            if reps_steps and not any(
                s.repeat == count and abs((s.distance_m or 0.0) - metres) <= 0.5 for s in reps_steps
            ):
                written = ", ".join(
                    f"{s.repeat} x {format_km(s.distance_m or 0.0)}" for s in reps_steps
                )
                problems.append(
                    f"session {session.id}'s main set block says {reps.group(0)}, but its "
                    f"{roles} steps are {written}; make the description and the steps agree"
                )
        rest = _REPS.sub("", item)
        at = rest.lower().find("between")
        before = list(_NOT_PACE.finditer(rest[:at])) if at >= 0 else []
        if not before or not recoveries:
            continue
        between = before[-1]
        metres = _metres(between.group(1), between.group(2))
        if not any(abs((s.distance_m or 0.0) - metres) <= 0.5 for s in recoveries):
            written = ", ".join(format_km(s.distance_m or 0.0) for s in recoveries)
            problems.append(
                f"session {session.id}'s main set block says {between.group(0)} between the "
                f"reps, but its recovery steps are {written}; make the description and the "
                "steps agree"
            )
    return problems


def _description_problems(session: Session) -> list[str]:
    """Check 24: the warm-up, main set and cool-down blocks quote their steps' distances."""
    problems: list[str] = []
    blocks = _block_items(session.description)
    metres = step_distances_m(session)
    for role, label in (("warmup", "warm-up"), ("cooldown", "cool-down")):
        quoted = next(
            (m for item in blocks.get(role, []) if (m := _DISTANCE.search(item)) is not None),
            None,
        )
        steps = [(s, m) for s, m in zip(session.steps, metres, strict=True) if s.role == role]
        if quoted is None or not steps or any(s.distance_m is None for s, _ in steps):
            continue
        said = _metres(quoted.group(1), quoted.group(2))
        written = sum(m for _, m in steps)
        if abs(written - said) > 0.5:
            problems.append(
                f"session {session.id}'s {label} block says {format_km(said)}, but its "
                f"{role} step is {format_km(written)}; make the description and the step agree"
            )
    problems.extend(_main_set_problems(session, blocks.get("main", [])))
    return problems


def _distance_problems(
    draft: PlanDraft, previous: PlanVersion | None, data_through: date | None
) -> list[str]:
    """Checks 22 to 24: distances come from the steps, and the descriptions agree with them.

    Sessions and weeks check 8 and check 14 freeze are exempt, since a version
    stored before this rule may state a distance its steps contradict.
    """
    frozen_through = data_through if previous is not None else None
    problems: list[str] = []
    for week in draft.weeks:
        ended = frozen_through is not None and week.start_date + timedelta(days=6) <= frozen_through
        stated = week.planned_distance_m
        if not ended and week.detailed and stated is not None:
            derived = week_distance_m(week) or 0.0
            problems.append(
                f"week of {week.start_date} is detailed, so its distance is its sessions', "
                f"{format_km(derived)}; leave out planned_distance_m ({format_km(stated)})"
            )
        if not ended and not week.detailed and stated is None:
            problems.append(f"week of {week.start_date} is an outline and needs planned_distance_m")
        for s in week.sessions:
            if frozen_through is not None and s.date <= frozen_through:
                continue
            steps = steps_distance_m(s)
            if steps is not None and s.planned_distance_m is not None:
                problems.append(
                    f"session {s.id} has steps, which add up to {format_km(steps)}, so its "
                    f"distance is theirs; leave out planned_distance_m "
                    f"({format_km(s.planned_distance_m)})"
                )
            if s.kind in RUNNING_KINDS and steps is None and s.planned_distance_m is None:
                problems.append(
                    f"session {s.id} is a run with no steps, so it needs planned_distance_m"
                )
            problems.extend(_description_problems(s))
    return problems


def check_draft(
    draft: PlanDraft,
    *,
    previous: PlanVersion | None,
    context: Mapping[str, Any],
    data_through: date | None,
) -> list[str]:
    """Return one sentence per problem, or an empty list when the draft is valid."""
    problems: list[str] = []
    weeks = draft.weeks
    goal = draft.goal

    if goal.goal_id in RESERVED_GOAL_IDS:
        problems.append(f"goal id {goal.goal_id} is taken by the app; choose another")
    for week in weeks:
        if week.start_date.weekday() != 0:
            problems.append(f"week starting {week.start_date} does not start on a Monday")
    for earlier, later in zip(weeks, weeks[1:], strict=False):
        if later.start_date != earlier.start_date + timedelta(days=7):
            problems.append(
                f"week of {later.start_date} does not follow the week of "
                f"{earlier.start_date} by exactly seven days"
            )

    if weeks:
        last = weeks[-1].start_date
        if not last <= goal.race_date <= last + timedelta(days=6):
            problems.append(
                f"race date {goal.race_date} is outside the last week, which starts {last}"
            )
    else:
        problems.append("the plan has no weeks")

    seen: Counter[str] = Counter(s.id for w in weeks for s in w.sessions)
    for session_id, count in seen.items():
        if count > 1:
            problems.append(f"session id {session_id} is used {count} times")

    for week in weeks:
        end = week.start_date + timedelta(days=6)
        for s in week.sessions:
            if not week.start_date <= s.date <= end:
                problems.append(
                    f"session {s.id} is dated {s.date}, outside the week of {week.start_date}"
                )
        if week.detailed and not week.sessions:
            problems.append(f"week of {week.start_date} is detailed but has no sessions")
        if not week.detailed and week.sessions:
            problems.append(f"week of {week.start_date} is an outline but has sessions")
        runs = sum(1 for s in week.sessions if s.kind in RUNNING_KINDS)
        if runs > draft.constraints.runs_per_week:
            problems.append(
                f"week of {week.start_date} has {runs} runs, more than the "
                f"{draft.constraints.runs_per_week} a week the athlete set"
            )

    if weeks:
        race_week = weeks[-1]
        if not race_week.detailed:
            problems.append(f"the race week of {race_week.start_date} must be detailed")
        if not any(
            s.kind == "race" and s.date == goal.race_date for w in weeks for s in w.sessions
        ):
            problems.append(f"no session of kind race is dated on the race date {goal.race_date}")

    for citation in draft.assessment.citations:
        try:
            resolve_pointer(context, citation.pointer)
        except KeyError:
            problems.append(
                f"citation {citation.label!r} points at {citation.pointer}, "
                "which does not resolve in the context"
            )

    current = _sessions(draft)
    if draft.assessment.estimate_s is None and draft.result is None and weeks:
        start = weeks[0].start_date
        if previous is not None and data_through is not None:
            start = max(start, data_through + timedelta(days=1))
        end = start + timedelta(days=13)
        named = {c.session_id for c in draft.checkpoints}
        if not start <= goal.race_date <= end and not any(
            s.kind == "time_trial" and start <= s.date <= end and s.id in named
            for s in current.values()
        ):
            problems.append(
                "no estimate is given, so a time trial within two weeks of the version's "
                f"start, from {start} to {end}, must be scheduled and named by a checkpoint"
            )

    for checkpoint in draft.checkpoints:
        session = current.get(checkpoint.session_id)
        if session is None:
            problems.append(
                f"checkpoint names session {checkpoint.session_id}, which is not in the plan"
            )
        elif checkpoint.result_time_s is not None and (
            data_through is None or session.date > data_through
        ):
            problems.append(
                f"checkpoint {checkpoint.session_id} gives a result, but its session is dated "
                f"{session.date}, which is not in the past of the data"
            )
    for checkpoint, session, outcome in checkpoints_without_result(draft, data_through):
        if outcome is not None:
            problems.append(
                f"checkpoint {checkpoint.session_id} was run on {session.date}, by its outcome "
                "done, but gives no result_time_s; record the time it was run in, at the "
                "distance of its target"
            )
    # A change may also name a session the accepted version had and the draft removes.
    removable = set(_sessions(previous)) if previous is not None else set()
    for change in draft.changes:
        for session_id in change.session_ids:
            if session_id not in current and session_id not in removable:
                problems.append(
                    f"change {change.title!r} names session {session_id}, which is not in the plan"
                )

    if draft.result is not None and (data_through is None or data_through < goal.race_date):
        through = "no run" if data_through is None else f"only through {data_through}"
        problems.append(
            f"a result is given, but the data runs {through}, before the race date {goal.race_date}"
        )

    for outcome in draft.outcomes:
        session = current.get(outcome.session_id)
        if session is None:
            problems.append(f"outcome names session {outcome.session_id}, which is not in the plan")
        elif data_through is None or session.date > data_through:
            problems.append(
                f"outcome names session {outcome.session_id}, dated {session.date}, "
                "which is not in the past of the data"
            )

    if draft.result is None:
        problems.extend(_detail_problems(draft, data_through, context))
        problems.extend(_distance_problems(draft, previous, data_through))

    if previous is not None:
        if goal.goal_id != previous.goal.goal_id:
            problems.append(
                f"goal id {goal.goal_id} differs from the previous version's "
                f"{previous.goal.goal_id}; a new goal needs its own plan"
            )
        elif goal != previous.goal and not (draft.changes and draft.changes[0].goal_change):
            problems.append(
                "the goal differs from the previous version's, "
                "but the first change entry does not say goal_change"
            )
        kept = {o.session_id: o for o in draft.outcomes}
        for outcome in previous.outcomes:
            if outcome.session_id not in kept:
                problems.append(
                    f"the outcome for session {outcome.session_id} in the previous version "
                    "is missing from the draft; earlier outcomes are kept"
                )
            elif kept[outcome.session_id] != outcome:
                problems.append(
                    f"the outcome for session {outcome.session_id} differs from the previous "
                    "version's; earlier outcomes are kept"
                )
        results = {c.session_id: c.result_time_s for c in draft.checkpoints}
        for checkpoint in previous.checkpoints:
            if checkpoint.result_time_s is not None and (
                results.get(checkpoint.session_id) != checkpoint.result_time_s
            ):
                problems.append(
                    f"the result of checkpoint {checkpoint.session_id} in the previous version "
                    "is missing from the draft or differs; earlier checkpoint results are kept"
                )
        if data_through is not None:
            old_weeks = {w.start_date: w for w in previous.weeks}
            new_weeks = {w.start_date: w for w in weeks}
            for week_start, week in new_weeks.items():
                if week_start + timedelta(days=6) > data_through:
                    continue
                before = old_weeks.get(week_start)
                if before is None:
                    problems.append(
                        f"week of {week_start} has ended but is not in the previous version; "
                        "past weeks are frozen"
                    )
                    continue
                for field in ("phase", "focus", "planned_distance_m"):
                    if getattr(week, field) != getattr(before, field):
                        problems.append(
                            f"week of {week_start} has ended and changes {field} from the "
                            "previous version; past weeks are frozen"
                        )
            for week_start in old_weeks:
                if week_start + timedelta(days=6) <= data_through and week_start not in new_weeks:
                    problems.append(
                        f"week of {week_start} has ended and is missing from the draft; "
                        "past weeks are frozen"
                    )
            old = _sessions(previous)
            for session_id, session in current.items():
                if session.date > data_through:
                    continue
                if session_id not in old:
                    problems.append(
                        f"session {session_id} is dated {session.date}, in the past of the "
                        "data, but is not in the previous version; past sessions are frozen"
                    )
                elif session != old[session_id]:
                    problems.append(
                        f"session {session_id} is dated {session.date}, in the past of the "
                        "data, and differs from the previous version; past sessions are frozen"
                    )
            for session_id, session in old.items():
                if session.date <= data_through and session_id not in current:
                    problems.append(
                        f"session {session_id} is dated {session.date}, in the past of the "
                        "data, and is missing from the draft; past sessions are frozen"
                    )

    return problems
