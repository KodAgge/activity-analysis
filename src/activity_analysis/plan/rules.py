"""The training rules a plan follows, and the studies and coaching material behind them.

``rules.json`` is the one place a rule, its grade, its sources and its numbers
are written. ``rule_checks.py`` reads the numbers, ``GET /api/plans/rules``
serves the whole file, and the coaching text repeats the numbers by hand, a
copy ``tests/test_plan_rules.py`` keeps equal to the file. Claude names rules
by id and never writes a source.

``docs/reference/plans.md``, "The training rules", has the format and how to
change a rule.
"""

from __future__ import annotations

from functools import cache
from importlib import resources
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

#: The four race distances the rules are written for.
Distance = Literal["5k", "10k", "half", "marathon"]

#: How well a rule is supported, from meta-analyses that agree to a number we chose.
Grade = Literal["strong", "moderate", "weak", "conflicting", "expert-practice", "judgement"]

#: What ``propose`` does when a plan breaks the rule: refuse it, ask for a
#: written reason in ``rule_exceptions``, or nothing, since code cannot check it.
Enforcement = Literal["refuse", "reason", "guidance"]

#: How much of a source was read when the rules were written.
ReadExtent = Literal["full", "parts", "abstract", "listing"]

DISTANCES_M: dict[Distance, float] = {
    "5k": 5000.0,
    "10k": 10000.0,
    "half": 21097.5,
    "marathon": 42195.0,
}

#: A goal takes the rules of the distance nearest it by ratio, and only the
#: rules every distance shares when it is further than this factor from the
#: nearest, about midway between two neighbours: under 3.5 km or over 59.7 km.
NEAREST_DISTANCE_FACTOR = 2**0.5


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Source(_Strict):
    id: str
    kind: Literal["study", "coaching"]
    authors: str
    year: int | None
    title: str
    published_in: str
    url: str
    read: ReadExtent
    #: Who was studied; null for coaching material.
    studied: str | None
    note: str | None


class Rule(_Strict):
    id: str
    title: str
    #: In plain words, for the athlete.
    text: str
    grade: Grade
    distances: list[Distance]
    enforcement: Enforcement
    #: Ids in the registry's ``sources``; empty when no source was found.
    sources: list[str]
    #: What the evidence does not show.
    limits: str | None
    #: The rule's numbers, by name, with the unit in the name.
    values: dict[str, float]

    @model_validator(mode="after")
    def _fill_in_numbers(self) -> Self:
        """``{name}`` in the text and the limits becomes that value, so each is written once."""
        shown = {name: f"{value:g}" for name, value in self.values.items()}
        self.text = self.text.format(**shown)
        if self.limits is not None:
            self.limits = self.limits.format(**shown)
        return self


class Rounding(_Strict):
    """How far past a limit a check lets a plan go, since plans are written in round figures."""

    distance_km: float
    percentage_points: float


class RuleRegistry(_Strict):
    """Every rule and source, at a version each plan is stamped with."""

    version: int = Field(ge=1)
    rounding: Rounding
    rules: list[Rule]
    sources: list[Source]

    def find(self, rule_id: str) -> Rule | None:
        return next((r for r in self.rules if r.id == rule_id), None)

    def value(self, rule_id: str, name: str) -> float:
        rule = self.find(rule_id)
        if rule is None:
            raise KeyError(rule_id)
        return rule.values[name]


@cache
def registry() -> RuleRegistry:
    """The registry, from the package. Callers share it, so do not change it."""
    text = resources.files("activity_analysis.plan").joinpath("rules.json").read_text("utf-8")
    return RuleRegistry.model_validate_json(text)


def rule_distance(distance_m: float) -> Distance | None:
    """The race distance whose rules a goal takes, or None when none is near it."""

    def ratio(key: Distance) -> float:
        reference = DISTANCES_M[key]
        return max(distance_m / reference, reference / distance_m)

    nearest = min(DISTANCES_M, key=ratio)
    return nearest if ratio(nearest) <= NEAREST_DISTANCE_FACTOR else None


def applies(rule: Rule, distance: Distance | None) -> bool:
    """Whether a rule covers a goal: its distance is listed, or the rule covers every distance."""
    return distance in rule.distances or set(rule.distances) == set(DISTANCES_M)
