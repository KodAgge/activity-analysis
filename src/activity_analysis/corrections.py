"""The athlete's corrections to what a device recorded: official distances, lanes and races.

Written by ``activity-analysis correct``, and for a track run's lanes also by
the app (``api/routers/track_lanes.py``), into ``data/corrections.json`` and
read by ``recompute``, which scales the run's distances and speeds to an
official distance (``analysis/official_distance.py`` and
docs/reference/math/best-efforts.md, "Correcting a run to its official
distance"), measures a track run along the lanes it was run in
(``analysis/track_lanes.py`` and docs/reference/math/track-runs.md,
"Correcting the distance from the lane") and scores the best-efforts band around the races
(docs/reference/math/predictions.md, "Which days are scored"). No device
records that a run was a race, so that is the athlete's to say too.

It sits beside the canonical layer, as ``data/athlete.json`` and
``data/athlete_log.json`` do, rather than in it: every canonical table can be
read again from the files under ``data/raw/``, and an athlete's correction
cannot, so a reset of ``data/canonical/`` must not take it. No ``ingest`` or
``pull`` writes it, and ``derived_is_behind`` lists it, since it changes what
``recompute`` computes.

One JSON object, so other kinds of correction can sit beside the first:

    {"official_distances": {"<activity_id>": {"distance_m": 10000.0,
                                              "recorded_at": "2026-12-05T10:12:00Z"}},
     "track_lanes": {"<activity_id>": {"rep_lane": 1.0, "rest_lane": 7.5,
                                       "recorded_at": "2026-12-22T18:30:00Z"}},
     "races": {"<activity_id>": {"recorded_at": "2026-12-09T21:40:00Z"}}}

A run with an official distance is a race without being marked one: the
course was measured because it was raced. On a run with both, the official
distance wins over the lanes: it covers the whole run and was measured.

Keyed by activity id alone: ids are content-derived from the athlete and the
start, so one id never names two athletes' runs. The models are the one
definition: the CLI writes through them and ``recompute`` parses with them.
"""

from __future__ import annotations

import math
import os
import tempfile
import threading
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Self

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError

from activity_analysis.config import Paths

#: The furthest an official distance may sit from the recorded one, as a
#: fraction of the recorded one. A watch's GPS error over a race is a few
#: percent; a distance 20% away is a typo, such as miles given as kilometres
#: (a factor of 1.61) or a dropped digit, and is refused rather than applied.
MAX_RELATIVE_CORRECTION = 0.2

#: The lanes of a 400 m track. An average over a session can fall between two.
FIRST_LANE, LAST_LANE = 1.0, 8.0
LANE_STEP = 0.5

#: The lane of the rest between reps when only the reps' is given: the
#: maintainer jogs it in lane 7 or 8.
DEFAULT_REST_LANE = 7.5


class CorrectionsError(ValueError):
    """A correction that cannot be stored, or a file that cannot be read; the message says which."""


class CorrectionsUnreadable(CorrectionsError):
    """The stored file cannot be read, whatever was asked of it."""


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class OfficialDistance(_Strict):
    """The distance a run's course officially measures, in metres."""

    distance_m: float = Field(gt=0, allow_inf_nan=False)
    recorded_at: AwareDatetime


class Lanes(_Strict):
    """The average lane a track run's reps were run in, and the one its rest was."""

    rep_lane: float = Field(ge=FIRST_LANE, le=LAST_LANE, multiple_of=LANE_STEP)
    rest_lane: float = Field(
        default=DEFAULT_REST_LANE, ge=FIRST_LANE, le=LAST_LANE, multiple_of=LANE_STEP
    )


class TrackLanes(Lanes):
    """The lanes as stored, with when the athlete gave them."""

    recorded_at: AwareDatetime


class Race(_Strict):
    """A run the athlete raced, or ran as a time trial: an all-out effort by intent."""

    recorded_at: AwareDatetime


class Corrections(_Strict):
    """Every correction the athlete set, by kind."""

    official_distances: dict[str, OfficialDistance] = {}
    track_lanes: dict[str, TrackLanes] = {}
    races: dict[str, Race] = {}

    def race_ids(self) -> set[str]:
        """The runs that were races: those marked one, and those with an official distance."""
        return set(self.races) | set(self.official_distances)

    def with_race(self, activity_id: str, *, now: datetime) -> Self:
        """These corrections with the run marked a race, keeping the time it was first marked."""
        if activity_id in self.races:
            return self
        entry = Race(recorded_at=now)
        return self.model_copy(update={"races": {**self.races, activity_id: entry}})

    def without_race(self, activity_id: str) -> Self:
        if activity_id not in self.races:
            raise CorrectionsError(f"run {activity_id} is not marked a race")
        kept = {key: value for key, value in self.races.items() if key != activity_id}
        return self.model_copy(update={"races": kept})

    def with_distance(self, activity_id: str, distance_m: float, *, now: datetime) -> Self:
        """These corrections with the run's official distance set, replacing any it had."""
        entry = OfficialDistance(distance_m=distance_m, recorded_at=now)
        return self.model_copy(
            update={"official_distances": {**self.official_distances, activity_id: entry}}
        )

    def without_distance(self, activity_id: str) -> Self:
        if activity_id not in self.official_distances:
            raise CorrectionsError(f"run {activity_id} has no official distance set")
        return self.model_copy(
            update={
                "official_distances": {
                    key: value
                    for key, value in self.official_distances.items()
                    if key != activity_id
                }
            }
        )

    def with_lanes(self, activity_id: str, lanes: Lanes, *, now: datetime) -> Self:
        """These corrections with the run's lanes set, replacing any it had."""
        entry = TrackLanes(rep_lane=lanes.rep_lane, rest_lane=lanes.rest_lane, recorded_at=now)
        return self.model_copy(update={"track_lanes": {**self.track_lanes, activity_id: entry}})

    def without_lanes(self, activity_id: str) -> Self:
        if activity_id not in self.track_lanes:
            raise CorrectionsError(f"run {activity_id} has no lane set")
        kept = {key: value for key, value in self.track_lanes.items() if key != activity_id}
        return self.model_copy(update={"track_lanes": kept})


def scale_for(official_m: float, recorded_m: float | None) -> float:
    """The factor a run's distances and speeds are multiplied by: official over recorded.

    Refused when the recorded distance is missing or not positive, since
    there is nothing to scale, and when the two are further apart than
    ``MAX_RELATIVE_CORRECTION``.
    """
    if recorded_m is None or not math.isfinite(recorded_m) or recorded_m <= 0:
        raise CorrectionsError("the run has no recorded distance to correct")
    if not math.isfinite(official_m) or official_m <= 0:
        raise CorrectionsError(f"an official distance is positive, not {official_m}")
    scale = official_m / recorded_m
    if abs(scale - 1.0) > MAX_RELATIVE_CORRECTION:
        raise CorrectionsError(
            f"{official_m / 1000:g} km is {abs(scale - 1.0):.0%} from the "
            f"{recorded_m / 1000:.2f} km recorded; a correction is at most "
            f"{MAX_RELATIVE_CORRECTION:.0%}"
        )
    return scale


def read(paths: Paths) -> Corrections:
    """The stored corrections; none when the file does not exist.

    A file edited by hand into something ``correct`` would refuse is an
    error naming the file, never a correction quietly dropped.
    """
    path = paths.corrections
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return Corrections()
    except (OSError, UnicodeDecodeError) as error:
        raise CorrectionsUnreadable(f"{path} cannot be read: {error}") from error
    try:
        return Corrections.model_validate_json(text)
    except ValidationError as error:
        raise CorrectionsUnreadable(f"{path} does not validate: {error}") from error


def write(paths: Paths, corrections: Corrections) -> None:
    """Store ``corrections``, replacing the file.

    Written to a temporary file and renamed into place, so a reader never
    sees half a file. Kept when the last correction is cleared, so its
    modification time still tells ``derived_is_behind`` something changed.
    """
    path = paths.corrections
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=path.parent, prefix=".corrections.", suffix=".json")
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(corrections.model_dump_json(indent=2).encode("utf-8"))
            stream.write(b"\n")
        os.replace(temporary, path)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise


#: Serialises ``update`` within one process, since the server answers requests
#: on a thread pool. As for the athlete log, a ``correct`` command and the
#: server writing within the same few milliseconds are not covered.
_UPDATE_LOCK = threading.Lock()


def update(paths: Paths, change: Callable[[Corrections], Corrections]) -> Corrections:
    """Read the corrections, apply ``change`` and store what it returns."""
    with _UPDATE_LOCK:
        updated = change(read(paths))
        write(paths, updated)
    return updated
