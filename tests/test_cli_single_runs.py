"""``ingest`` on single runs downloaded on their own, end to end through the CLI.

Each kind of download Garmin Connect and Strava give for one activity is
built from the committed fixtures, the way the service hands it over:

- Garmin Connect's "Export Original": ``<activity id>.zip`` holding
  ``<activity id>_ACTIVITY.fit``.
- Strava's "Export Original": the uploaded file as it was, here a bare FIT
  under whatever name the upload had.
- Either service's GPX export, which the committed GPX fixture is.
- A ``.fit`` copied off the watch.

The duplicate tests then put the same run through every arrival order a
single download and the two exports can take, and check it is one activity,
one row of load, carrying the richest copy. The copies differ in bytes where
the order needs them to reach source priority at all: a copy byte for byte
like one ingested is skipped by the ledger before it is read.

Every single run is kept under the store's ``raw/single_runs/``, as an
export is kept under ``raw/``, so the store can re-read it after the
download is gone.
"""

import gzip
import shutil
import zipfile
from pathlib import Path

import pandas as pd
from typer.testing import CliRunner

from activity_analysis.cli import app
from activity_analysis.config import INGEST_VERSION, Paths
from activity_analysis.store.writer import read_activities, upsert_activities

runner = CliRunner()


def _ingest(store: Path, source: Path, extra: tuple[str, ...] = ()):
    return runner.invoke(app, ["ingest", str(source), "--root", str(store), *extra])


def _garmin_export_original(fit: Path, folder: Path, activity_id: str = "12345678901") -> Path:
    """Garmin Connect's per-activity "Export Original" download."""
    folder.mkdir(parents=True, exist_ok=True)
    zipped = folder / f"{activity_id}.zip"
    with zipfile.ZipFile(zipped, "w") as archive:
        archive.write(fit, f"{activity_id}_ACTIVITY.fit")
    return zipped


def _kept(store: Path) -> list[str]:
    """The names of the files the store keeps for single runs."""
    return sorted(path.name for path in Paths(store).single_runs.rglob("*") if path.is_file())


def _gzipped(fit: Path, target: Path) -> Path:
    """The same run in different bytes, so the ledger lets it through to priority."""
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(gzip.compress(fit.read_bytes()))
    return target


def _strava_export(fit: Path, root: Path) -> Path:
    """A Strava bulk export holding the run, gzipped as Strava ships it."""
    (root / "activities").mkdir(parents=True)
    (root / "activities.csv").write_text("Activity ID\n13698833278\n")
    _gzipped(fit, root / "activities" / "13698833278.fit.gz")
    return root


def _garmin_export(fit: Path, root: Path) -> Path:
    """A Garmin Connect bulk export holding the run's original file."""
    uploads = root / "DI_CONNECT" / "DI-Connect-Uploaded-Files" / "UploadedFiles_0-_Part1"
    uploads.mkdir(parents=True)
    shutil.copy(fit, uploads / "someone@example.com_12345678901.fit")
    return root


def _the_one_run(store: Path) -> str:
    """The source of the store's only activity, after checking it is counted once."""
    paths = Paths(store)
    activities = read_activities(paths)
    assert len(activities) == 1, activities[["activity_id", "source"]]
    activity_id = activities.iloc[0]["activity_id"]
    for table in (paths.activity_metrics_parquet, paths.run_load_parquet):
        derived = pd.read_parquet(table)
        assert list(derived["activity_id"]) == [activity_id], table.name
    return str(activities.iloc[0]["source"])


# --- each kind of single download ------------------------------------------


def test_a_bare_fit_file_ingests_without_naming_its_kind(tmp_path: Path, reference_fit: Path):
    """A FIT copied off the watch, or Strava's "Export Original" of a watch run."""
    store = tmp_path / "store"

    result = _ingest(store, reference_fit)

    assert result.exit_code == 0, result.output
    assert "as single runs: 1 file(s)" in result.stdout
    assert "ingested 1" in result.stdout
    assert "recomputing the derived layer" in result.stdout
    assert _the_one_run(store) == "fit"
    assert _kept(store) == [reference_fit.name]


def test_garmin_connects_export_original_zip_ingests_without_naming_its_kind(
    tmp_path: Path, reference_fit: Path
):
    zipped = _garmin_export_original(reference_fit, tmp_path / "downloads")
    store = tmp_path / "store"

    result = _ingest(store, zipped)

    assert result.exit_code == 0, result.output
    assert "ingested 1" in result.stdout
    assert _kept(store) == ["12345678901_ACTIVITY.fit"]
    assert _the_one_run(store) == "fit"


def test_a_file_is_recognised_by_its_bytes_not_its_name(tmp_path: Path, reference_fit: Path):
    """Strava's "Export Original" keeps the upload's name, which may say nothing."""
    renamed = tmp_path / "downloads" / "Morning Run"
    _gzipped(reference_fit, renamed)
    store = tmp_path / "store"

    result = _ingest(store, renamed)

    assert result.exit_code == 0, result.output
    assert "ingested 1" in result.stdout
    assert _the_one_run(store) == "fit"


def test_a_gpx_export_ingests_as_the_degraded_source_and_says_so(
    tmp_path: Path, reference_gpx: Path
):
    store = tmp_path / "store"

    result = _ingest(store, reference_gpx)

    assert result.exit_code == 0, result.output
    assert "ingested 1" in result.stdout
    assert "Export Original gives its FIT" in result.stdout
    assert _the_one_run(store) == "gpx"


def test_a_folder_of_single_downloads_ingests_each(
    tmp_path: Path, reference_fit: Path, all_fit_fixtures: list[Path]
):
    folder = tmp_path / "downloads"
    folder.mkdir()
    others = [fit for fit in all_fit_fixtures if fit != reference_fit][:2]
    for fit in others:
        shutil.copy(fit, folder / fit.name)
    store = tmp_path / "store"

    result = _ingest(store, folder)

    assert result.exit_code == 0, result.output
    assert "as single runs: 2 file(s)" in result.stdout
    assert list(read_activities(Paths(store))["source"]) == ["fit", "fit"]


def test_a_folder_of_downloads_is_read_by_their_bytes_and_its_zips_unpacked(
    tmp_path: Path, reference_fit: Path, all_fit_fixtures: list[Path]
):
    """Two Garmin "Export Original" zips and a renamed Strava download, among other files."""
    first, second, third = [fit for fit in all_fit_fixtures if fit != reference_fit][:3]
    folder = tmp_path / "downloads"
    _garmin_export_original(first, folder, "11111111111")
    _garmin_export_original(second, folder, "22222222222")
    _gzipped(third, folder / "Morning Run")
    (folder / "notes.txt").write_text("ran 5 km")
    with zipfile.ZipFile(folder / "photos.zip", "w") as archive:
        archive.writestr("photo.jpg", b"\xff\xd8\xff not a run")
    store = tmp_path / "store"

    result = _ingest(store, folder)

    assert result.exit_code == 0, result.output
    assert "as single runs: 3 file(s)" in result.stdout
    assert "ingested 3" in result.stdout
    assert list(read_activities(Paths(store))["source"]) == ["fit", "fit", "fit"]
    assert _kept(store) == ["11111111111_ACTIVITY.fit", "22222222222_ACTIVITY.fit", "Morning Run"]


def test_archive_kind_does_not_relabel_a_single_file(tmp_path: Path, reference_fit: Path):
    """A single run is ``fit`` whatever the flag says.

    Stored as ``garmin_fit``, it would outrank the ``fit`` that re-reading
    ``raw/single_runs`` after an upgrade gives it, and never be refreshed.
    """
    store = tmp_path / "store"

    result = _ingest(store, reference_fit, extra=("--archive-kind", "garmin"))

    assert result.exit_code == 0, result.output
    assert _the_one_run(store) == "fit"


def test_a_folder_reports_the_files_it_cannot_read(tmp_path: Path, reference_fit: Path):
    """A TCX beside the week's runs is named as left out, not dropped without a word."""
    folder = tmp_path / "downloads"
    folder.mkdir()
    shutil.copy(reference_fit, folder / "monday.fit")
    (folder / "tuesday.tcx").write_text("<TrainingCenterDatabase/>")
    store = tmp_path / "store"

    result = _ingest(store, folder)

    assert result.exit_code == 0, result.output
    assert "ingested 1" in result.stdout
    assert "1 activity file(s) in an unsupported format were left out" in result.stdout


def test_an_export_among_single_runs_is_named_and_not_read_as_single_runs(
    tmp_path: Path, reference_fit: Path, all_fit_fixtures: list[Path]
):
    """Read as single runs, an export's files would be stored as ``fit``, above ``strava_fit``."""
    other = next(fit for fit in all_fit_fixtures if fit != reference_fit)
    folder = tmp_path / "downloads"
    folder.mkdir()
    shutil.copy(reference_fit, folder / "run.fit")
    unpacked = _strava_export(other, folder / "strava")
    (unpacked / "activities" / "2.tcx.gz").write_bytes(gzip.compress(b"<TrainingCenterDatabase/>"))
    zipped = folder / "export_1.zip"
    with zipfile.ZipFile(zipped, "w") as archive:
        archive.writestr("activities.csv", "Activity ID\n1\n")
        archive.write(other, "activities/1.fit")
    store = tmp_path / "store"

    result = _ingest(store, folder)

    assert result.exit_code == 1
    assert "ingested 1" in result.stdout
    refusal = "an export, so not read as single runs: ingest it on its own"
    assert f"  error: {zipped}: {refusal}" in result.stdout.splitlines()
    assert f"  error: {unpacked}: {refusal}" in result.stdout.splitlines()
    assert _the_one_run(store) == "fit"
    assert _kept(store) == ["run.fit"]
    assert "unsupported format" not in result.stdout, "the export's TCX was not met as single runs"


def test_a_tcx_in_a_zip_beside_other_runs_is_reported_left_out(tmp_path: Path, reference_fit: Path):
    """Garmin Connect's Export Original of a run uploaded as TCX is a zip of that TCX."""
    folder = tmp_path / "downloads"
    folder.mkdir()
    shutil.copy(reference_fit, folder / "monday.fit")
    with zipfile.ZipFile(folder / "98765432101.zip", "w") as archive:
        archive.writestr("98765432101.tcx", "<TrainingCenterDatabase/>")
    store = tmp_path / "store"

    result = _ingest(store, folder)

    assert result.exit_code == 0, result.output
    assert "ingested 1" in result.stdout
    assert "1 activity file(s) in an unsupported format were left out" in result.stdout
    assert _kept(store) == ["monday.fit"]


def test_a_folder_holding_one_export_is_read_as_that_export(tmp_path: Path, reference_fit: Path):
    """What moving an unpacked export into a folder of its own produces."""
    wrapper = tmp_path / "wrapper"
    _strava_export(reference_fit, wrapper / "my_export")
    store = tmp_path / "store"

    result = _ingest(store, wrapper)

    assert result.exit_code == 0, result.output
    assert "as a strava export" in result.stdout
    assert _the_one_run(store) == "strava_fit"
    assert _kept(store) == []


# --- what is refused, in one line ------------------------------------------


def _refusal(source: Path) -> list[str]:
    return [
        f"No run to ingest in {source}: ingest takes an export as a .zip or a directory, "
        "or single runs as .fit or .gpx files, Export Original .zip files, or a folder of them"
    ]


def test_a_tcx_file_is_refused_in_one_line(tmp_path: Path):
    tcx = tmp_path / "activity_12345678901.tcx"
    tcx.write_text(
        '<?xml version="1.0"?>\n<TrainingCenterDatabase xmlns="x"></TrainingCenterDatabase>'
    )
    store = tmp_path / "store"

    result = _ingest(store, tcx)

    assert result.exit_code == 1
    assert result.stdout.splitlines() == _refusal(tcx)
    assert read_activities(Paths(store)).empty


def test_a_zip_holding_no_run_is_refused_in_one_line_and_not_kept(tmp_path: Path):
    zipped = tmp_path / "activity.zip"
    with zipfile.ZipFile(zipped, "w") as archive:
        archive.writestr("activity.tcx", "<TrainingCenterDatabase/>")
    store = tmp_path / "store"

    result = _ingest(store, zipped)

    assert result.exit_code == 1
    assert result.stdout.splitlines() == _refusal(zipped)
    assert _kept(store) == []


def test_a_file_that_is_no_activity_is_refused_in_one_line(tmp_path: Path):
    notes = tmp_path / "notes.txt"
    notes.write_text("ran 5 km")

    result = _ingest(tmp_path / "store", notes)

    assert result.exit_code == 1
    assert result.stdout.splitlines() == _refusal(notes)


def test_an_empty_folder_is_refused_in_one_line(tmp_path: Path):
    folder = tmp_path / "downloads"
    folder.mkdir()

    result = _ingest(tmp_path / "store", folder)

    assert result.exit_code == 1
    assert result.stdout.splitlines() == _refusal(folder)


# --- the kept copy ----------------------------------------------------------


def test_a_single_run_is_re_read_from_the_store_after_its_download_is_gone(
    tmp_path: Path, reference_fit: Path
):
    """What the stale banner asks for after an upgrade: ``ingest --force`` on the kept runs.

    A Strava export cannot refresh the row, since its copy ranks below ``fit``.
    """
    downloads = tmp_path / "downloads"
    downloads.mkdir()
    download = downloads / "run.fit"
    shutil.copy(reference_fit, download)
    store = tmp_path / "store"
    _ingest(store, download)
    shutil.rmtree(downloads)
    paths = Paths(store)
    older = read_activities(paths)
    older["ingest_version"] = INGEST_VERSION - 1
    upsert_activities(paths, older)

    result = _ingest(store, paths.single_runs, extra=("--force",))

    assert result.exit_code == 0, result.output
    assert "replaced 1" in result.stdout
    assert _the_one_run(store) == "fit"
    assert list(read_activities(paths)["ingest_version"]) == [INGEST_VERSION]
    assert _kept(store) == ["run.fit"]


def test_two_downloads_sharing_a_name_are_both_kept(
    tmp_path: Path, reference_fit: Path, all_fit_fixtures: list[Path]
):
    """Strava names a download after the activity, and its default names collide."""
    other = next(fit for fit in all_fit_fixtures if fit != reference_fit)
    store = tmp_path / "store"
    for folder, fit in (("monday", reference_fit), ("tuesday", other)):
        download = tmp_path / folder / "Morning Run.fit"
        download.parent.mkdir()
        shutil.copy(fit, download)
        assert _ingest(store, download).exit_code == 0

    assert _kept(store) == ["Morning Run.fit", "Morning Run.fit"]
    assert len(read_activities(Paths(store))) == 2


# --- the same run arriving twice -------------------------------------------


def test_the_same_download_twice_is_one_run(tmp_path: Path, reference_fit: Path):
    store = tmp_path / "store"
    _ingest(store, reference_fit)

    again = _ingest(store, reference_fit)

    assert again.exit_code == 0, again.output
    assert "ingested 0" in again.stdout
    assert "already processed 1" in again.stdout
    assert _the_one_run(store) == "fit"


def test_a_single_download_then_the_garmin_export_keeps_garmins_copy(
    tmp_path: Path, reference_fit: Path
):
    """Strava's single download is at best Garmin's file, so Garmin's export replaces it."""
    store = tmp_path / "store"
    _ingest(store, _gzipped(reference_fit, tmp_path / "downloads" / "run.fit.gz"))

    result = _ingest(store, _garmin_export(reference_fit, tmp_path / "garmin"))

    assert result.exit_code == 0, result.output
    assert "replaced 1" in result.stdout
    assert _the_one_run(store) == "garmin_fit"


def test_a_single_download_then_the_strava_export_keeps_the_single_download(
    tmp_path: Path, reference_fit: Path
):
    """Strava's export holds Strava's copy, which the single download is at least as rich as."""
    store = tmp_path / "store"
    _ingest(store, reference_fit)

    result = _ingest(store, _strava_export(reference_fit, tmp_path / "strava"))

    assert result.exit_code == 0, result.output
    assert "lower priority 1" in result.stdout
    assert _the_one_run(store) == "fit"


def test_the_strava_export_then_a_single_download_keeps_the_single_download(
    tmp_path: Path, reference_fit: Path
):
    store = tmp_path / "store"
    _ingest(store, _strava_export(reference_fit, tmp_path / "strava"))

    result = _ingest(store, _garmin_export_original(reference_fit, tmp_path / "downloads"))

    assert result.exit_code == 0, result.output
    assert "replaced 1" in result.stdout
    assert _the_one_run(store) == "fit"


def test_the_garmin_export_then_a_single_download_keeps_garmins_copy(
    tmp_path: Path, reference_fit: Path
):
    store = tmp_path / "store"
    _ingest(store, _garmin_export(reference_fit, tmp_path / "garmin"))

    result = _ingest(store, _gzipped(reference_fit, tmp_path / "downloads" / "run.fit.gz"))

    assert result.exit_code == 0, result.output
    assert "lower priority 1" in result.stdout
    assert _the_one_run(store) == "garmin_fit"


def test_a_gpx_download_then_the_fit_keeps_the_fit(
    tmp_path: Path, reference_fit: Path, reference_gpx: Path
):
    """Strava's "Export GPX" first, then the run's "Export Original"."""
    store = tmp_path / "store"
    _ingest(store, reference_gpx)

    result = _ingest(store, reference_fit)

    assert result.exit_code == 0, result.output
    assert "replaced 1" in result.stdout
    assert _the_one_run(store) == "fit"


def test_the_fit_then_a_gpx_download_keeps_the_fit(
    tmp_path: Path, reference_fit: Path, reference_gpx: Path
):
    store = tmp_path / "store"
    _ingest(store, reference_fit)

    result = _ingest(store, reference_gpx)

    assert result.exit_code == 0, result.output
    assert "lower priority 1" in result.stdout
    assert _the_one_run(store) == "fit"


def test_garmin_and_strava_single_downloads_of_one_run_are_one_run(
    tmp_path: Path, reference_fit: Path
):
    """Both services' "Export Original" of one run, in different bytes, in one folder."""
    store = tmp_path / "store"
    downloads = tmp_path / "downloads"
    _garmin_export_original(reference_fit, downloads)
    _gzipped(reference_fit, downloads / "run.fit.gz")

    result = _ingest(store, downloads)

    assert result.exit_code == 0, result.output
    assert "ingested 1" in result.stdout
    assert "lower priority 1" in result.stdout
    assert _the_one_run(store) == "fit"
