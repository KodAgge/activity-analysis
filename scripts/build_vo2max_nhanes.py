"""Build the NHANES 1999-2004 VO2max percentiles bundled in `analysis/vo2max_norms.py`.

Committed for provenance, not because it runs often: the numbers it prints
are pasted into `vo2max_norms.py` as `NHANES_PERCENTILES` and `_NHANES_ROWS`,
and this script exists so a reader can see exactly what they are, where they
came from and how to rebuild them.

    uv run python scripts/build_vo2max_nhanes.py                 # download, print
    uv run python scripts/build_vo2max_nhanes.py --data-dir DIR  # read the files from DIR
    uv run python scripts/build_vo2max_nhanes.py --check         # compare, exit 1 on a change

`--check` compares a rebuild with the constants in `vo2max_norms.py`.

**Source.** The US National Health and Nutrition Examination Survey,
cycles 1999-2000, 2001-2002 and 2003-2004: the cardiovascular fitness
component (`CVX`, `CVX_B`, `CVX_C`) joined on `SEQN` to the demographics
(`DEMO`, `DEMO_B`, `DEMO_C`), from `https://wwwn.cdc.gov/Nchs/Data/Nhanes/Public/`.
Each file is checked against the SHA-256 recorded here, as downloaded on
2026-12-10, so a re-release upstream fails the build instead of silently
moving every percentile.

**Licence and citation.** NCHS: "Generally, data and materials produced by
Federal agencies are in the public domain and may be reproduced without
permission." It asks for this citation, which `CITATION` holds:
Centers for Disease Control and Prevention (CDC). National Center for Health
Statistics (NCHS). National Health and Nutrition Examination Survey Data.
Hyattsville, MD: U.S. Department of Health and Human Services, Centers for
Disease Control and Prevention, 1999-2004.
https://wwwn.cdc.gov/nchs/nhanes/NhanesCitation.aspx has the format.

**The test.** A submaximal treadmill test: a warm-up and two three-minute
stages chosen to bring the heart rate to about 75% of an age-predicted
maximum, 220 minus age. `CVDESVO2`, the estimated VO2max in mL/kg/min, is
extrapolated from the heart rate at those known workloads to that maximum,
assuming heart rate and oxygen uptake rise linearly together. Ages 12 to 49
were eligible; people with some heart and lung conditions, on some
medications, such as beta blockers, or with a resting heart rate or blood
pressure over the protocol's limits were not tested.

**Who is kept.** Every row with a `CVDESVO2`, a positive weight, an age of
20 to 49 and no positive pregnancy result (`RIDEXPRG` 1): 3247 people. The
55 tested women recorded as pregnant are left out because pregnancy moves
both body mass, the denominator, and heart rate at a given load; leaving
them out also brings the count to within 3 of the 3250 Wang et al. 2010
analysed. The published tables stop at 20 to 49 in ten-year bands, and so do
these, so the population places no one under 20 or over 49.

**Weights.** NCHS's rule for combining the three cycles into one six-year
sample (NHANES tutorials, "Weighting"): the 1999-2002 rows take the
four-year weight `WTMEC4YR` times 2/3, and the 2003-2004 rows the two-year
weight `WTMEC2YR` times 1/3. The percentiles are weighted, so they stand for
the US population of those years rather than for who happened to be tested.

**The weighted percentile.** A weighted percentile has more than one
definition. This one is SAS PROC SURVEYMEANS's: the weighted empirical
distribution function F at each distinct value, the share of the weight at
or below it, and the p-th percentile read by a straight line between the two
distinct values whose F straddles p, or the smallest value when p is below
F at it.

**The percentile list.** `PERCENTILES`: the 2.5th, the 5th, every 5th from
the 10th to the 90th, the 95th and the 97.5th, 21 in all. `vo2max_norms`
reads a straight line between two anchors, and this script prints the
largest gap, in percentile points, between those lines and the weighted
distribution they stand for. Measured on 2026-12-10, across the six bands:
1.4 to 2.0 points with anchors every 5, 1.5 to 2.8 every 10, and 1.0 to 1.3
every 2.5. Every 5 keeps the gap under the sampling error of the median in
the smallest band, about 2.4 points for 439 people before the survey's design
effect widens it, with half the constants every 2.5 would take.
Not past the 2.5th and 97.5th: at least 10 tested people lie beyond each of
those in every band, while the 1st and 99th rest on 3 to 9, and the top tail
holds estimates up to 132 mL/kg/min, above any VO2max measured in an athlete,
which only the extrapolation can produce. A reading past the ends is
"below the 2.5th" or "above the 97.5th".

**Cross-check.** Wang CY et al. 2010, Am J Epidemiol 171:426-435
(doi:10.1093/aje/kwp412), tabulated the same three cycles for ages 20 to 49.
Its percentile table is behind a paywall and could not be read on
2026-12-10; its abstract prints the weighted mean per sex and decade, and
this script prints the same means from these rows beside them. Measured on
2026-12-10: every one of the six is above the paper's, by 0.22 to 0.58
mL/kg/min, 0.5% to 1.7% of the mean. The rows are the same survey and the
count is within 3, so what differs is not found from the abstract; capping
the estimates at 80 mL/kg/min, as an exclusion of implausible values would,
brings the men's three within 0.1 but leaves the women's 0.3 to 0.6 above.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import sys
import urllib.request
from collections.abc import Iterable
from pathlib import Path

import numpy as np
import pandas as pd

BASE = "https://wwwn.cdc.gov/Nchs/Data/Nhanes/Public"

CITATION = (
    "Centers for Disease Control and Prevention (CDC). National Center for Health Statistics "
    "(NCHS). National Health and Nutrition Examination Survey Data. Hyattsville, MD: U.S. "
    "Department of Health and Human Services, Centers for Disease Control and Prevention, "
    "1999-2004."
)

#: Each file's release year directory and the SHA-256 it had on 2026-12-10.
FILES: dict[str, tuple[str, str]] = {
    "CVX": ("1999", "56085d2ea88e6440db3c1fa61db8daef5a1b393f4ffe28fa0031ce7fc3a5af89"),
    "DEMO": ("1999", "a17bd1ebfd6007b8dc93f16259cb090678eb6c467a39363b7e932bba15febf89"),
    "CVX_B": ("2001", "0335e28e78ce7ff1ef1ac114d9b71bbf65cea1eeca79c7a937574a398363f898"),
    "DEMO_B": ("2001", "6458dc2307cee244ab6ba26f70ec78c7b842ffc68e668bc43f0ab6b9737937d9"),
    "CVX_C": ("2003", "c082843f02a1d64551c270c67efe296d9127a229aefbb21820e0a2b06bad254a"),
    "DEMO_C": ("2003", "2a2fdb88263337bfa06f0516bfb419631595f0a0ee88fb96069bed13d1857c6f"),
}

#: Each cycle's fitness file and demographics file.
CYCLES = (("CVX", "DEMO"), ("CVX_B", "DEMO_B"), ("CVX_C", "DEMO_C"))

#: The percentiles each band is tabulated at; the module docstring has why.
PERCENTILES: tuple[float, ...] = (2.5, 5.0, *(float(p) for p in range(10, 91, 5)), 95.0, 97.5)

#: The bands the published tables use: (first age, last age).
AGE_BANDS = ((20, 29), (30, 39), (40, 49))

#: RIAGENDR's codes.
SEXES = {1.0: "male", 2.0: "female"}

#: Wang et al. 2010's abstract: the weighted mean estimated VO2max, mL/kg/min.
WANG_2010_MEANS = {
    ("male", 20): 44.5,
    ("male", 30): 42.8,
    ("male", 40): 42.2,
    ("female", 20): 36.5,
    ("female", 30): 35.4,
    ("female", 40): 34.4,
}


def _read_xpt(body: bytes) -> pd.DataFrame:
    frame = pd.read_sas(io.BytesIO(body), format="xport")
    assert isinstance(frame, pd.DataFrame)
    return frame


def _bytes(name: str, data_dir: Path | None) -> bytes:
    year, sha256 = FILES[name]
    if data_dir is None:
        url = f"{BASE}/{year}/DataFiles/{name}.xpt"
        with urllib.request.urlopen(url, timeout=300) as response:  # noqa: S310 - fixed https host
            body: bytes = response.read()
    else:
        body = (data_dir / f"{name}.xpt").read_bytes()
    digest = hashlib.sha256(body).hexdigest()
    if digest != sha256:
        raise SystemExit(f"{name}.xpt: SHA-256 {digest}, expected {sha256}; the source changed")
    return body


def load(data_dir: Path | None) -> pd.DataFrame:
    """Every cycle's fitness rows joined to their demographics, one frame."""
    frames = []
    for cvx, demo in CYCLES:
        fitness = _read_xpt(_bytes(cvx, data_dir))
        people = _read_xpt(_bytes(demo, data_dir))
        frames.append(fitness.merge(people, on="SEQN", how="inner", validate="one_to_one"))
    return pd.concat(frames, ignore_index=True)


def combined_weight(frame: pd.DataFrame) -> pd.Series:
    """The six-year exam weight: WTMEC4YR × 2/3 for 1999-2002, WTMEC2YR × 1/3 for 2003-2004.

    The cycle is `SDDSRVYR`: 1 for 1999-2000, 2 for 2001-2002, 3 for
    2003-2004. Any other cycle is an error rather than a zero weight.
    """
    cycle = frame["SDDSRVYR"]
    unknown = sorted(set(cycle.dropna()) - {1.0, 2.0, 3.0})
    if unknown or cycle.isna().any():
        raise ValueError(f"rows outside the 1999-2004 cycles: {unknown or 'missing SDDSRVYR'}")
    four_year = frame["WTMEC4YR"] if "WTMEC4YR" in frame else pd.Series(np.nan, frame.index)
    weight = np.where(cycle <= 2.0, four_year * 2.0 / 3.0, frame["WTMEC2YR"] / 3.0)
    return pd.Series(weight, index=frame.index, name="weight")


def tested_adults(frame: pd.DataFrame) -> pd.DataFrame:
    """The rows the table is built from, with ``weight``: see "Who is kept"."""
    out = frame.assign(weight=combined_weight(frame))
    pregnant = out["RIDEXPRG"] == 1.0 if "RIDEXPRG" in out else False
    kept = (
        out["CVDESVO2"].notna()
        & (out["weight"] > 0)
        & out["RIDAGEYR"].between(AGE_BANDS[0][0], AGE_BANDS[-1][1])
        & ~pregnant
    )
    return out.loc[kept]


def weighted_cdf(
    values: Iterable[float], weights: Iterable[float]
) -> tuple[np.ndarray, np.ndarray]:
    """The distinct values, ascending, and the share of the weight at or below each."""
    frame = pd.DataFrame({"value": list(values), "weight": list(weights)})
    summed = frame.groupby("value", sort=True)["weight"].sum()
    distinct = summed.index.to_numpy(dtype=float)
    shares = summed.cumsum().to_numpy(dtype=float) / float(summed.sum())
    return distinct, shares


def weighted_percentile(values: Iterable[float], weights: Iterable[float], p: float) -> float:
    """SAS PROC SURVEYMEANS's weighted percentile, p from 0 to 100; see the module docstring."""
    distinct, shares = weighted_cdf(values, weights)
    # Below the first distinct value's share, np.interp returns that value,
    # which is SURVEYMEANS's rule; above it, the straight line between the
    # two distinct values whose shares straddle p.
    return float(np.interp(p / 100.0, shares, distinct))


def band_rows(adults: pd.DataFrame) -> list[tuple[str, int, int, int, tuple[float, ...]]]:
    """(sex, first age, last age, people, a value per ``PERCENTILES``) per sex and band."""
    rows = []
    for code, sex in SEXES.items():
        for first, last in AGE_BANDS:
            band = adults[(adults["RIAGENDR"] == code) & adults["RIDAGEYR"].between(first, last)]
            values = tuple(
                round(weighted_percentile(band["CVDESVO2"], band["weight"], p), 2)
                for p in PERCENTILES
            )
            rows.append((sex, first, last, len(band), values))
    return rows


def interpolation_gap(band: pd.DataFrame, values: tuple[float, ...]) -> float:
    """The largest gap, in percentile points, between the weighted distribution and the anchors.

    Read at every distinct value between the first and last anchor, where
    `vo2max_norms` draws straight lines.
    """
    distinct, shares = weighted_cdf(band["CVDESVO2"], band["weight"])
    inside = (distinct >= values[0]) & (distinct <= values[-1])
    lines = np.interp(distinct[inside], values, PERCENTILES)
    return float(np.max(np.abs(shares[inside] * 100.0 - lines)))


def _format(rows: list[tuple[str, int, int, int, tuple[float, ...]]]) -> str:
    lines = [f"NHANES_PERCENTILES: tuple[float, ...] = {PERCENTILES!r}", "", "_NHANES_ROWS = ("]
    for sex, first, last, n, values in rows:
        lines.append(f'    ("{sex}", {first}, {last}, {n}, {values!r}),')
    lines.append(")")
    return "\n".join(lines)


def _report(adults: pd.DataFrame, rows: list[tuple[str, int, int, int, tuple[float, ...]]]) -> None:
    print(f"# {len(adults)} people aged 20-49 with an estimated VO2max", file=sys.stderr)
    for (code, sex), (first, last) in (
        (item, band) for item in SEXES.items() for band in AGE_BANDS
    ):
        band = adults[(adults["RIAGENDR"] == code) & adults["RIDAGEYR"].between(first, last)]
        values = next(r[4] for r in rows if r[0] == sex and r[1] == first)
        mean = float(np.average(band["CVDESVO2"], weights=band["weight"]))
        wang = WANG_2010_MEANS[(sex, first)]
        low, high = values[0], values[-1]
        below = int((band["CVDESVO2"] < low).sum())
        above = int((band["CVDESVO2"] > high).sum())
        print(
            f"# {sex} {first}-{last}: n={len(band)} weighted mean {mean:.2f}"
            f" (Wang 2010 {wang}, {mean - wang:+.2f}); straight-line gap"
            f" {interpolation_gap(band, values):.2f} points; {below} people below the"
            f" {PERCENTILES[0]}th, {above} above the {PERCENTILES[-1]}th",
            file=sys.stderr,
        )


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument(
        "--data-dir",
        type=Path,
        help="read CVX.xpt, DEMO.xpt and the rest from here instead of downloading them",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="compare with the constants in vo2max_norms.py instead of printing them",
    )
    args = parser.parse_args(argv)
    adults = tested_adults(load(args.data_dir))
    rows = band_rows(adults)
    _report(adults, rows)
    if args.check:
        from activity_analysis.analysis import vo2max_norms

        bundled = [(s, f, t, n, tuple(v)) for s, f, t, n, v in vo2max_norms._NHANES_ROWS]
        if vo2max_norms.NHANES_PERCENTILES != PERCENTILES or bundled != rows:
            print("vo2max_norms.py differs from a rebuild:\n" + _format(rows))
            sys.exit(1)
        print(f"vo2max_norms.py matches a rebuild - {len(rows)} bands")
        return
    print(_format(rows))


if __name__ == "__main__":
    main()
