"""`scripts/build_age_grades.py`: the standard-library `.xlsx` reader and the table it builds."""

from __future__ import annotations

import importlib.util
import io
import sys
import urllib.error
import zipfile
from pathlib import Path
from types import ModuleType

import pandas as pd
import pytest

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "build_age_grades.py"


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("build_age_grades", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["build_age_grades"] = module
    spec.loader.exec_module(module)
    return module


build_age_grades = _load()

_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_PACKAGE_REL = "http://schemas.openxmlformats.org/package/2006/relationships"


def _workbook(rows: list[list[object]], *, sheet_part: str = "sheet1.xml") -> bytes:
    """A minimal `.xlsx` whose first sheet holds ``rows``, text as shared strings.

    A second, decoy sheet comes first in the zip but second in the workbook,
    so the reader has to follow the workbook's order and its relationship.
    """
    strings: list[str] = []
    cells_xml = []
    for r, row in enumerate(rows, start=1):
        cells = []
        for c, value in enumerate(row):
            if value is None:
                continue
            ref = f"{chr(ord('A') + c)}{r}"
            if isinstance(value, str):
                strings.append(value)
                cells.append(f'<c r="{ref}" t="s"><v>{len(strings) - 1}</v></c>')
            else:
                cells.append(f'<c r="{ref}"><v>{value!r}</v></c>')
        cells_xml.append(f'<row r="{r}">{"".join(cells)}</row>')
    sheet = f'<worksheet xmlns="{_MAIN}"><sheetData>{"".join(cells_xml)}</sheetData></worksheet>'
    shared = (
        f'<sst xmlns="{_MAIN}">' + "".join(f"<si><t>{text}</t></si>" for text in strings) + "</sst>"
    )
    workbook = (
        f'<workbook xmlns="{_MAIN}" xmlns:r="{_REL}"><sheets>'
        '<sheet name="Age Factors" sheetId="4" r:id="rId1"/>'
        '<sheet name="Other" sheetId="1" r:id="rId2"/>'
        "</sheets></workbook>"
    )
    rels = (
        f'<Relationships xmlns="{_PACKAGE_REL}">'
        f'<Relationship Id="rId1" Target="worksheets/{sheet_part}"/>'
        '<Relationship Id="rId2" Target="worksheets/decoy.xml"/>'
        "</Relationships>"
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as bundle:
        bundle.writestr("xl/worksheets/decoy.xml", f'<worksheet xmlns="{_MAIN}"/>')
        bundle.writestr("xl/workbook.xml", workbook)
        bundle.writestr("xl/_rels/workbook.xml.rels", rels)
        bundle.writestr("xl/sharedStrings.xml", shared)
        bundle.writestr(f"xl/worksheets/{sheet_part}", sheet)
    return buffer.getvalue()


def _ages(first_column: list[object]) -> list[list[object]]:
    """A factor row per age 5 to 100, after ``first_column``: 1.0 at 5 km, 0.5 at 10 km."""
    return [[*first_column, float(age), 1.0, 0.5] for age in range(5, 101)]


def test_the_mens_layout_reads_into_one_row_per_distance_and_age():
    rows: list[list[object]] = [
        ["Male Road Running Age Standard factors 2025"],
        ["Age", "5 km", "10 km"],
        ["Distance", 5.0, 10.0],
        ["OC sec", 769.0, 3451.0000000000005],
        *_ages([]),
        ["Compiled by Alan Jones"],
    ]
    table = build_age_grades._table("male", _workbook(rows, sheet_part="sheet3.xml"))
    assert len(table) == 2 * 96
    five_k = table[(table["distance_m"] == 5000.0) & (table["age"] == 30)].iloc[0]
    assert (five_k["factor"], five_k["open_standard_s"]) == (1.0, 769.0)
    # Spreadsheet dust is rounded to the millisecond.
    assert set(table.loc[table["distance_m"] == 10000.0, "open_standard_s"]) == {3451.0}


def test_the_womens_layout_with_its_repeated_age_column_reads_the_same_way():
    rows: list[list[object]] = [
        ["Female Road Running Age Standard factors 2025", "Female Road Age Standard Factors 2025"],
        ["Age", "Age", "5 km", "10 km"],
        ["Distance", "Distance", 5.0, 10.0],
        ["OC sec", "OC sec", 834.0, 1726.0000000000002],
        *[[row[0], *row] for row in _ages([])],
    ]
    table = build_age_grades._table("female", _workbook(rows))
    assert sorted(set(table["distance_m"])) == [5000.0, 10000.0]
    assert table["age"].min() == 5 and table["age"].max() == 100
    assert set(table.loc[table["distance_m"] == 10000.0, "factor"]) == {0.5}


def test_a_missing_age_row_fails_the_build():
    rows: list[list[object]] = [
        ["Distance", 5.0],
        ["OC sec", 769.0],
        *[[float(age), 1.0] for age in range(5, 100)],
    ]
    with pytest.raises(SystemExit, match="expected 96"):
        build_age_grades._table("male", _workbook(rows))


def test_the_reader_reproduces_the_committed_table_from_the_pinned_sources():
    """Fetches both workbooks at the pinned commit, checks their SHA-256, and rebuilds.

    Skipped without a network, the one test here that needs one: the
    sources are not committed, and this is what ties the committed Parquet
    to them.
    """
    try:
        workbooks = {
            sex: build_age_grades._fetch(name, sha256)
            for sex, (name, sha256) in build_age_grades.WORKBOOKS.items()
        }
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        pytest.skip(f"the pinned sources cannot be fetched: {exc}")
    rebuilt = build_age_grades.build(workbooks)
    committed = pd.read_parquet(build_age_grades.OUTPUT)
    pd.testing.assert_frame_equal(rebuilt, committed, check_exact=True)
