"""How far a planned session and a planned week go, worked out from their steps.

A session with steps has no distance of its own: it goes as far as its steps,
counted as the Plan view's workout profile draws them, the walks between
strides included. The rule is mirrored in
``web/src/components/plan/planDistance.ts``, and
``web/src/components/plan/distanceContract.json`` holds both sides to the same
answers. ``docs/reference/plans.md``, "Distances", states it in words and gives
the run it was calibrated against.
"""

from __future__ import annotations

from activity_analysis.plan.models import RUNNING_KINDS, Session, Step, Week

#: The speed an untargeted timed step is counted at, about 6:10/km: the view's
#: ``DEFAULT_EASY_MPS``.
DEFAULT_EASY_MPS = 2.7
#: An untargeted recovery runs this much slower than easy, and so does the walk
#: back between two strides.
RECOVERY_FACTOR = 0.85
#: An untargeted work step of a session that is not an easy, long or strides run
#: runs this much faster than easy.
WORK_FACTOR = 1.2
#: Strides are drawn this much faster than the session's fastest work...
STRIDE_FACTOR = 1.15
#: ...and never slower than this, about 3:42/km: their top speed.
DEFAULT_STRIDE_MPS = 4.5
#: A stride builds up to its top speed and eases off, so it covers this share
#: of what its duration at the top speed would.
STRIDE_MEAN_FACTOR = 0.75
#: The walk back between two strides, which the plan does not write as a step.
STRIDE_GAP_S = 45.0

#: Kinds whose work steps are the session's easy running, not its quality.
_EASY_KINDS = frozenset({"easy", "long", "strides"})


def _mid_speed(step: Step) -> float | None:
    return None if step.speed is None else (step.speed.low_mps + step.speed.high_mps) / 2


def interleaves(work: Step, recovery: Step | None) -> bool:
    """Whether a work step and the recovery after it alternate, rep, recovery, rep.

    The recovery is written with the work's repeats, two or more, or with one
    fewer; either way one recovery fewer than the reps is run, since none
    follows the last rep.
    """
    if work.role != "work" or recovery is None or recovery.role != "recovery":
        return False
    return (recovery.repeat == work.repeat and work.repeat > 1) or (
        recovery.repeat == work.repeat - 1
    )


def step_counts(steps: list[Step]) -> list[int]:
    """How many times each step is run: its repeats, except an interleaved recovery's.

    A recovery that ``interleaves`` with the work step before it is run once
    fewer than that step's repeats.
    """
    counts = [step.repeat for step in steps]
    for i, step in enumerate(steps[:-1]):
        if interleaves(step, steps[i + 1]):
            counts[i + 1] = step.repeat - 1
    return counts


def assumed_speed(session: Session, step: Step) -> float:
    """The speed a step is drawn at: its speed range's middle, else its role's.

    Warm-up and cool-down at easy speed, recovery slower, work at easy speed in
    an easy, long or strides run and faster in any other, and strides faster
    than the session's fastest work but never slower than ``DEFAULT_STRIDE_MPS``.
    """
    mid = _mid_speed(step)
    if mid is not None:
        return mid
    if step.role == "recovery":
        return DEFAULT_EASY_MPS * RECOVERY_FACTOR
    if step.role == "work":
        if session.kind in _EASY_KINDS:
            return DEFAULT_EASY_MPS
        return DEFAULT_EASY_MPS * WORK_FACTOR
    if step.role == "strides":
        work = [m for s in session.steps if s.role == "work" and (m := _mid_speed(s)) is not None]
        return max(DEFAULT_STRIDE_MPS, max(work, default=0.0) * STRIDE_FACTOR)
    return DEFAULT_EASY_MPS


def _step_distance_m(session: Session, step: Step, count: int) -> float:
    """One step's metres: ``count`` times its distance, or its duration at its speed.

    A strides step adds the walks back between its strides.
    """
    if step.role == "strides":
        if step.distance_m is not None:
            stride = step.distance_m
        else:
            stride = (step.duration_s or 0.0) * assumed_speed(session, step) * STRIDE_MEAN_FACTOR
        walk = STRIDE_GAP_S * DEFAULT_EASY_MPS * RECOVERY_FACTOR
        return count * stride + max(0, count - 1) * walk
    if step.distance_m is not None:
        return count * step.distance_m
    return count * (step.duration_s or 0.0) * assumed_speed(session, step)


def step_distances_m(session: Session) -> list[float]:
    """Each step's metres as run, by ``step_counts`` and ``_step_distance_m``."""
    return [
        _step_distance_m(session, step, count)
        for step, count in zip(session.steps, step_counts(session.steps), strict=True)
    ]


def steps_distance_m(session: Session) -> float | None:
    """The metres a running session's steps add up to; None without steps or for no run."""
    if session.kind not in RUNNING_KINDS or not session.steps:
        return None
    return sum(step_distances_m(session))


def session_distance_m(session: Session) -> float | None:
    """A session's planned distance: its steps', else the ``planned_distance_m`` it states."""
    from_steps = steps_distance_m(session)
    return session.planned_distance_m if from_steps is None else from_steps


def week_distance_m(week: Week) -> float | None:
    """A week's planned running distance.

    A detailed week's is its running sessions' summed, an outline week's the
    ``planned_distance_m`` it states.
    """
    if not week.detailed:
        return week.planned_distance_m
    return sum(session_distance_m(s) or 0.0 for s in week.sessions if s.kind in RUNNING_KINDS)
