"""A planned session's and week's distance, worked out from the steps."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from typing import Any

import pytest

from activity_analysis.plan.distance import session_distance_m, week_distance_m
from activity_analysis.plan.models import Session, Week

ROOT = Path(__file__).resolve().parents[1]
CONTRACT = json.loads(
    (ROOT / "web" / "src" / "components" / "plan" / "distanceContract.json").read_text()
)


@pytest.mark.parametrize("case", CONTRACT["cases"], ids=lambda c: c["name"])
def test_session_distance_meets_the_contract_the_plan_view_shares(case: dict[str, Any]) -> None:
    distance = session_distance_m(Session.model_validate(case["session"]))
    if case["distance_m"] is None:
        assert distance is None
    else:
        assert distance == pytest.approx(case["distance_m"], abs=1e-6)


def _sessions(*ids: str) -> list[dict[str, Any]]:
    return [c["session"] for c in CONTRACT["cases"] if c["session"]["id"] in ids]


def test_a_detailed_week_goes_as_far_as_its_runs() -> None:
    week = Week.model_validate(
        {
            "start_date": date(2027, 2, 8),
            "phase": "build",
            "focus": "Speed",
            # A stored version's own figure, which the steps overrule.
            "planned_distance_m": 36000,
            "detailed": True,
            "sessions": _sessions("w1-intervals", "w1-easy", "bike", "rest"),
        }
    )
    assert week_distance_m(week) == pytest.approx(11379.825 + 10579.825)


def test_an_outline_week_goes_the_distance_it_states() -> None:
    week = Week(
        start_date=date(2027, 3, 1),
        phase="build",
        focus="Volume",
        planned_distance_m=34000,
        detailed=False,
    )
    assert week_distance_m(week) == 34000
