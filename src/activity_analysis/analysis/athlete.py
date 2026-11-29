"""Which sex and birth date the derived layer grades an athlete by, and where each came from.

Three places can say, and they are read in a fixed order, the first that
holds a value winning:

1. **The setting**, ``activity-analysis athlete``. It wins because it is the
   one place the athlete stated the value on purpose.
2. **A Garmin export's** ``user_profile.json``, the account's own record of
   sex and birth date.
3. **FIT** ``user_profile.gender``, for sex only: the message carries no
   birth date and no age on the device this project was built against.
   The most recent observation that names a sex wins, whatever the
   activity's sport, because the message is not per sport.

A value none of them holds stays unknown, and every metric that needs it is
left out rather than guessed. See docs/reference/math/age-grading.md, "Where
sex and age come from".
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from typing import Any

import pandas as pd

from activity_analysis.settings import AthleteSettings

SOURCE_SETTING = "setting"
SOURCE_GARMIN_EXPORT = "garmin_export"
SOURCE_FIT = "fit"


@dataclass(frozen=True)
class Athlete:
    athlete_id: str
    sex: str | None
    sex_source: str | None
    birth_date: date | None
    birth_date_source: str | None


def _present(value: Any) -> bool:
    return value is not None and not bool(pd.isna(value))


def _latest_fit_sex(observations: pd.DataFrame) -> dict[str, str]:
    """Each athlete's most recently observed FIT sex."""
    if observations.empty or "sex" not in observations.columns:
        return {}
    named = observations[observations["sex"].notna()]
    if named.empty:
        return {}
    latest = named.sort_values("observed_at", kind="stable").groupby("athlete_id").tail(1)
    return {str(row["athlete_id"]): str(row["sex"]) for _, row in latest.iterrows()}


def resolve_athletes(
    athlete_ids: Iterable[str],
    *,
    settings: dict[str, AthleteSettings],
    details: pd.DataFrame,
    observations: pd.DataFrame,
) -> dict[str, Athlete]:
    """Each athlete's sex and birth date, by the order the module docstring gives.

    ``athlete_ids`` is every athlete to resolve; one that appears only in the
    settings or the export details is resolved too.
    """
    fit_sex = _latest_fit_sex(observations)
    by_details = {str(row["athlete_id"]): row for _, row in details.iterrows()}
    everyone = set(athlete_ids) | set(settings) | set(by_details)
    resolved: dict[str, Athlete] = {}
    for athlete_id in sorted(everyone):
        setting = settings.get(athlete_id, AthleteSettings())
        detail = by_details.get(athlete_id)

        sex: str | None = None
        sex_source: str | None = None
        if setting.sex is not None:
            sex, sex_source = setting.sex, SOURCE_SETTING
        elif detail is not None and _present(detail["sex"]):
            sex, sex_source = str(detail["sex"]), SOURCE_GARMIN_EXPORT
        elif athlete_id in fit_sex:
            sex, sex_source = fit_sex[athlete_id], SOURCE_FIT

        birth_date: date | None = None
        birth_source: str | None = None
        if setting.birth_date is not None:
            birth_date, birth_source = setting.birth_date, SOURCE_SETTING
        elif detail is not None and _present(detail["birth_date"]):
            birth_date = pd.Timestamp(detail["birth_date"]).date()
            birth_source = SOURCE_GARMIN_EXPORT

        resolved[athlete_id] = Athlete(athlete_id, sex, sex_source, birth_date, birth_source)
    return resolved


def age_on(birth_date: date, day: date) -> int:
    """Whole years of age on ``day``, the way a birthday counts them.

    The age rises on the birthday itself. Someone born on 29 February turns a
    year older on 1 March in a year with no 29 February, because 28 February
    still falls before the birthday in calendar order.
    """
    before_birthday = (day.month, day.day) < (birth_date.month, birth_date.day)
    return day.year - birth_date.year - int(before_birthday)


def athlete_table(athletes: dict[str, Athlete]) -> pd.DataFrame:
    """The rows of the derived ``athlete`` table, without the birth date itself."""
    return pd.DataFrame(
        [
            {
                "athlete_id": athlete.athlete_id,
                "sex": athlete.sex,
                "sex_source": athlete.sex_source,
                "has_birth_date": athlete.birth_date is not None,
                "birth_date_source": athlete.birth_date_source,
            }
            for athlete in athletes.values()
        ],
        columns=["athlete_id", "sex", "sex_source", "has_birth_date", "birth_date_source"],
    )
