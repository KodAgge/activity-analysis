"""Build the bundled age-grade table from the 2025 road running standards.

Committed for provenance, not because it runs often: the output
(`src/activity_analysis/data/age_grade_road_2025.parquet`) is committed too,
and this script exists so a reader can see exactly what that file is, where
it came from and how to rebuild it.

    uv run python scripts/build_age_grades.py           # rebuild the committed file
    uv run python scripts/build_age_grades.py --check   # compare a rebuild, exit 1 on a change

**Source.** Alan Jones's 2025 road running age-grade standards, built with
Tom Bernhard's single-age bests and approved by USA Track & Field's Masters
Long Distance Running Council on 2025-01-10, from
https://github.com/AlanLyttonJones/Age-Grade-Tables, directory `2025 Files`:
`MaleRoadStd2025.xlsx` (version 2025-07-27) and `FemaleRoadStd2025.xlsx`.
The repository is licensed CC0 1.0, so the table is bundled without
conditions; `docs/reference/math/age-grading.md` credits it where a reader
meets the numbers.

**Pinned.** Both files are fetched at commit `061cb85`, the last to touch
either as of 2025-07-27, and checked against the SHA-256 recorded here, so a
later change upstream fails the build instead of silently changing every
grade. To move to a newer table, change the commit and the hashes together
and bump `ANALYSIS_VERSION`.

**What is kept.** The first sheet of each workbook, "Age Factors" in the
men's and "Age Facctors", as spelled, in the women's: for each of 22
distances, 1 mile to 200 km, the open standard in seconds (the row labelled
`OC sec`) and an age factor for every whole age from 5 to 100. The rows and
columns are found by their labels, not by position, because the two
workbooks lay them out differently: the women's sheet repeats its `Age`
column. The other two sheets are the same standards as seconds and as
h:mm:ss, derived from these, and are not read.

**Read with the standard library.** An `.xlsx` is a zip of XML parts, and
only three are needed: the workbook, to find the first sheet; its
relationships, to find that sheet's part; and the shared strings, for the
row labels. `zipfile` and `xml.etree` read them in a few lines, so the build
adds no dependency, which the maintainer decided on 2026-11-28 over
`openpyxl`. Only cached values are read; no formula is evaluated, and every
cell this table needs holds its value.

Measured on 2026-11-28: 2 sexes, 22 distances, 96 ages, 4224 rows, 18 kB of
Parquet. The open standards carry floating-point dust from the spreadsheet's
formulas, 3451.0000000000005 s for the men's half marathon, so they are
rounded to the millisecond; the factors are four-decimal values stored as
binary doubles and are kept as read.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import re
import sys
import urllib.request
import zipfile
from collections.abc import Iterator
from pathlib import Path
from xml.etree import ElementTree

import pandas as pd

SOURCE_COMMIT = "061cb8598a536f10570e768dd028a25fbbdb69f6"
SOURCE_BASE = f"https://raw.githubusercontent.com/AlanLyttonJones/Age-Grade-Tables/{SOURCE_COMMIT}/2025%20Files"

#: Each sex's workbook and the SHA-256 it had at ``SOURCE_COMMIT``.
WORKBOOKS = {
    "male": (
        "MaleRoadStd2025.xlsx",
        "f9fc6cdc202194dccf730c352d49c025f7466e50049a54224535ece3b956099e",
    ),
    "female": (
        "FemaleRoadStd2025.xlsx",
        "3dd4fc6ccba593019066dece02ddda3a8b264c76f338476a6cf6c40917560c99",
    ),
}

#: The ages the tables publish a factor for.
AGES = range(5, 101)

OUTPUT = (
    Path(__file__).resolve().parent.parent
    / "src"
    / "activity_analysis"
    / "data"
    / "age_grade_road_2025.parquet"
)


def _fetch(name: str, sha256: str) -> bytes:
    url = f"{SOURCE_BASE}/{name}"
    with urllib.request.urlopen(url, timeout=120) as response:  # noqa: S310 - fixed https host
        body: bytes = response.read()
    digest = hashlib.sha256(body).hexdigest()
    if digest != sha256:
        raise SystemExit(f"{name}: SHA-256 {digest}, expected {sha256}; the source changed")
    return body


_MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
_PACKAGE_REL = "{http://schemas.openxmlformats.org/package/2006/relationships}"
_COLUMN = re.compile(r"[A-Z]+")


def _column_index(reference: str) -> int:
    """``C7`` to 2: the zero-based column of a cell reference."""
    match = _COLUMN.match(reference)
    if match is None:
        raise ValueError(f"not a cell reference: {reference!r}")
    index = 0
    for letter in match.group(0):
        index = index * 26 + ord(letter) - ord("A") + 1
    return index - 1


def _first_sheet_part(bundle: zipfile.ZipFile) -> str:
    """The zip member holding the workbook's first sheet, by the workbook's own order."""
    workbook = ElementTree.fromstring(bundle.read("xl/workbook.xml"))
    first = workbook.find(f"{_MAIN}sheets/{_MAIN}sheet")
    if first is None:
        raise ValueError("the workbook lists no sheet")
    relation = first.get(f"{_REL}id")
    relations = ElementTree.fromstring(bundle.read("xl/_rels/workbook.xml.rels"))
    for entry in relations.iter(f"{_PACKAGE_REL}Relationship"):
        if entry.get("Id") == relation:
            target = entry.get("Target", "")
            return target.lstrip("/") if target.startswith("/") else f"xl/{target}"
    raise ValueError(f"no part for the first sheet's relationship {relation!r}")


def _shared_strings(bundle: zipfile.ZipFile) -> list[str]:
    if "xl/sharedStrings.xml" not in bundle.namelist():
        return []
    root = ElementTree.fromstring(bundle.read("xl/sharedStrings.xml"))
    return [
        "".join(text.text or "" for text in item.iter(f"{_MAIN}t"))
        for item in root.iter(f"{_MAIN}si")
    ]


def _cell_value(cell: ElementTree.Element, strings: list[str]) -> object:
    """A cell's cached value: text for a string cell, a float for a number, else None."""
    kind = cell.get("t", "n")
    if kind == "inlineStr":
        return "".join(text.text or "" for text in cell.iter(f"{_MAIN}t"))
    raw = cell.findtext(f"{_MAIN}v")
    if raw is None:
        return None
    if kind == "s":
        return strings[int(raw)]
    if kind in ("str", "e"):
        return raw
    if kind == "b":
        return raw == "1"
    return float(raw)


def _first_sheet_rows(workbook: bytes) -> Iterator[list[object]]:
    """The first sheet's rows, each a list of its cells' values in column order.

    A column with no cell in a row holds None, so a value's index is its
    column in every row.
    """
    with zipfile.ZipFile(io.BytesIO(workbook)) as bundle:
        strings = _shared_strings(bundle)
        sheet = ElementTree.fromstring(bundle.read(_first_sheet_part(bundle)))
    for row in sheet.iter(f"{_MAIN}row"):
        values: list[object] = []
        for cell in row.iter(f"{_MAIN}c"):
            index = _column_index(cell.get("r", ""))
            values.extend([None] * (index + 1 - len(values)))
            values[index] = _cell_value(cell, strings)
        yield values


def _table(sex: str, workbook: bytes) -> pd.DataFrame:
    """One sex's standards as rows of distance, age, factor and open standard."""
    rows = list(_first_sheet_rows(workbook))

    def labelled(label: str) -> list[object]:
        for row in rows:
            if label in row:
                return row
        raise SystemExit(f"{sex}: no row labelled {label!r}")

    distances = labelled("Distance")
    open_standards = labelled("OC sec")
    columns = [
        (index, float(km) * 1000.0)
        for index, km in enumerate(distances)
        if isinstance(km, float | int) and not isinstance(km, bool)
    ]
    out: list[dict[str, object]] = []
    for row in rows:
        age = row[0] if row else None
        if not isinstance(age, float | int) or float(age) not in AGES:
            continue
        for index, distance_m in columns:
            out.append(
                {
                    "sex": sex,
                    "distance_m": distance_m,
                    "age": int(age),
                    "factor": float(row[index]),  # type: ignore[arg-type]
                    "open_standard_s": round(float(open_standards[index]), 3),  # type: ignore[arg-type]
                }
            )
    frame = pd.DataFrame(out)
    expected = len(columns) * len(AGES)
    if len(frame) != expected or frame["factor"].isna().any():
        raise SystemExit(f"{sex}: read {len(frame)} rows, expected {expected} with no gaps")
    return frame


def build(workbooks: dict[str, bytes]) -> pd.DataFrame:
    """The bundled table from each sex's workbook bytes."""
    frames = [_table(sex, workbook) for sex, workbook in workbooks.items()]
    table = pd.concat(frames, ignore_index=True)
    return table.astype({"sex": "string", "age": "int16"})


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument(
        "--check",
        action="store_true",
        help="rebuild in memory and compare with the committed file instead of writing it",
    )
    args = parser.parse_args(argv)
    table = build({sex: _fetch(name, sha256) for sex, (name, sha256) in WORKBOOKS.items()})
    if args.check:
        committed = pd.read_parquet(OUTPUT)
        try:
            pd.testing.assert_frame_equal(table, committed, check_exact=True)
        except AssertionError as exc:
            print(f"{OUTPUT} differs from a rebuild:\n{exc}")
            sys.exit(1)
        print(f"{OUTPUT} matches a rebuild - {len(table)} rows")
        return
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    table.to_parquet(OUTPUT, compression="zstd", index=False)
    print(f"wrote {OUTPUT} - {len(table)} rows, {OUTPUT.stat().st_size / 1e3:.0f} kB")


if __name__ == "__main__":
    main()
