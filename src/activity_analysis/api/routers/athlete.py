"""The sex the derived layer graded by, and where it and the birth date came from.

Records, Progression and Trends read this to say what an age grade or a
VO2max percentile was read against, or why there is none: a page that shows
no grade has to say whether the sex or the birth date is missing, and how to
set it. The birth date itself is never served; nothing here can reach it,
because no view exposes the canonical table that holds it.
"""

from __future__ import annotations

from fastapi import APIRouter

from activity_analysis.api import queries
from activity_analysis.api.deps import CursorDep
from activity_analysis.api.models import Athlete

router = APIRouter(tags=["athlete"])


@router.get("/api/athlete")
def athlete(cur: CursorDep) -> Athlete:
    """What the last recompute graded by. All null before the first recompute that knew."""
    row = queries.athlete(cur)
    if row is None:
        return Athlete(sex=None, sex_source=None, has_birth_date=False, birth_date_source=None)
    return Athlete.model_validate(row)
