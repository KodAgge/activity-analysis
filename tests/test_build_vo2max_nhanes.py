"""`scripts/build_vo2max_nhanes.py`: the cycle weights, the weighted percentile and who is kept.

Synthetic frames only: the survey files are downloaded by the script, never by a test.
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from types import ModuleType

import numpy as np
import pandas as pd
import pytest

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "build_vo2max_nhanes.py"


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("build_vo2max_nhanes", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["build_vo2max_nhanes"] = module
    spec.loader.exec_module(module)
    return module


build = _load()


def test_the_cycles_combine_as_nchs_documents_for_six_years():
    # 1999-2000 and 2001-2002 carry a four-year weight, 2003-2004 only a
    # two-year one: 2/3 of the first and 1/3 of the second.
    frame = pd.DataFrame(
        {
            "SDDSRVYR": [1.0, 2.0, 3.0],
            "WTMEC4YR": [3000.0, 6000.0, np.nan],
            "WTMEC2YR": [9999.0, 9999.0, 4500.0],
        }
    )
    assert build.combined_weight(frame).tolist() == pytest.approx([2000.0, 4000.0, 1500.0])


def test_a_cycle_outside_1999_2004_is_refused():
    frame = pd.DataFrame({"SDDSRVYR": [4.0], "WTMEC4YR": [np.nan], "WTMEC2YR": [100.0]})
    with pytest.raises(ValueError, match="outside the 1999-2004 cycles"):
        build.combined_weight(frame)


def test_a_cycle_whose_four_year_weight_is_missing_gets_no_weight():
    # A 2003-2004 frame alone has no WTMEC4YR column at all.
    frame = pd.DataFrame({"SDDSRVYR": [3.0], "WTMEC2YR": [300.0]})
    assert build.combined_weight(frame).tolist() == pytest.approx([100.0])


def test_equal_weights_give_the_straight_line_between_distinct_values():
    # Shares 0.25, 0.5, 0.75, 1.0 at 10, 20, 30, 40.
    values = [10.0, 20.0, 30.0, 40.0]
    weights = [1.0, 1.0, 1.0, 1.0]
    assert build.weighted_percentile(values, weights, 50.0) == pytest.approx(20.0)
    assert build.weighted_percentile(values, weights, 62.5) == pytest.approx(25.0)
    # Below the first value's share it is the first value.
    assert build.weighted_percentile(values, weights, 10.0) == pytest.approx(10.0)


def test_a_weight_counts_as_that_many_people():
    # 20 weighted three times is the same distribution as 20 listed three times.
    weighted = build.weighted_percentile([10.0, 20.0, 30.0], [1.0, 3.0, 1.0], 70.0)
    listed = build.weighted_percentile([10.0, 20.0, 20.0, 20.0, 30.0], [1.0] * 5, 70.0)
    assert weighted == pytest.approx(listed)


def test_tied_values_are_one_step_of_the_distribution():
    # Shares 0.2 at 10, 0.8 at 20 (three ties), 1.0 at 30: the 50th lies on
    # the line from 10 to 20, half-way between their shares.
    values = [20.0, 10.0, 20.0, 30.0, 20.0]
    weights = [1.0] * 5
    assert build.weighted_percentile(values, weights, 50.0) == pytest.approx(15.0)


def _people(**columns: list[float]) -> pd.DataFrame:
    base = {
        "SEQN": [float(i) for i in range(len(next(iter(columns.values()))))],
        "SDDSRVYR": [1.0],
        "WTMEC4YR": [300.0],
        "WTMEC2YR": [100.0],
        "RIAGENDR": [1.0],
        "RIDAGEYR": [30.0],
        "RIDEXPRG": [np.nan],
        "CVDESVO2": [40.0],
    }
    n = len(base["SEQN"])
    frame = {key: value * n if len(value) == 1 else value for key, value in base.items()}
    frame.update(columns)
    return pd.DataFrame(frame)


def test_only_tested_adults_of_20_to_49_who_are_not_pregnant_are_kept():
    frame = _people(
        RIDAGEYR=[19.0, 20.0, 49.0, 50.0, 30.0, 30.0, 30.0],
        RIDEXPRG=[np.nan, np.nan, np.nan, np.nan, 1.0, 2.0, np.nan],
        CVDESVO2=[40.0, 40.0, 40.0, 40.0, 40.0, 40.0, np.nan],
    )
    kept = build.tested_adults(frame)
    assert kept["SEQN"].tolist() == [1.0, 2.0, 5.0]
    assert kept["weight"].tolist() == pytest.approx([200.0] * 3)


def test_each_sex_and_decade_is_tabulated_at_every_percentile():
    rng = np.random.default_rng(7)
    ages = [25.0, 35.0, 45.0] * 40
    frame = _people(
        RIDAGEYR=ages * 2,
        RIAGENDR=[1.0] * 120 + [2.0] * 120,
        CVDESVO2=list(rng.uniform(20.0, 60.0, 240)),
    )
    rows = build.band_rows(build.tested_adults(frame))
    assert [(sex, first, last, n) for sex, first, last, n, _ in rows] == [
        ("male", 20, 29, 40),
        ("male", 30, 39, 40),
        ("male", 40, 49, 40),
        ("female", 20, 29, 40),
        ("female", 30, 39, 40),
        ("female", 40, 49, 40),
    ]
    for *_, values in rows:
        assert len(values) == len(build.PERCENTILES)
        assert list(values) == sorted(values)


def test_the_bundled_table_uses_the_scripts_percentiles():
    from activity_analysis.analysis.vo2max_norms import NHANES_PERCENTILES

    assert build.PERCENTILES == NHANES_PERCENTILES
