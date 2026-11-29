"""The derived layer's generations: built aside, published whole, pruned.

See ``store/generations.py``. These pin the store layout and the publish rule;
``test_live_reload.py`` pins what a running server makes of them.
"""

from __future__ import annotations

import shutil
from dataclasses import replace
from pathlib import Path

import pytest

from activity_analysis.analysis import pipeline
from activity_analysis.analysis.pipeline import derived_is_behind, recompute
from activity_analysis.api import queries
from activity_analysis.config import (
    GENERATION_NAME,
    LEGACY_GENERATION,
    CorruptGenerationPointer,
    Paths,
)
from activity_analysis.ingest.pipeline import ingest
from activity_analysis.store.db import connect
from activity_analysis.store.generations import new_generation_name, publish


def _generations(paths: Paths) -> set[str]:
    return {
        entry.name
        for entry in paths.derived_root.iterdir()
        if entry.is_dir() and GENERATION_NAME.match(entry.name)
    }


def _flatten_to_legacy(paths: Paths) -> None:
    """Rewrite a store into the layout written before generations existed."""
    current = paths.derived
    for entry in current.iterdir():
        shutil.move(entry, paths.derived_root / entry.name)
    current.rmdir()
    paths.generation_pointer.unlink()


def test_recompute_publishes_a_generation_the_pointer_names(ingested_store: Paths) -> None:
    generation = ingested_store.current_generation()
    assert GENERATION_NAME.match(generation)
    assert ingested_store.derived == ingested_store.derived_root / generation
    assert (
        ingested_store.activity_metrics_parquet.parent == ingested_store.derived_root / generation
    )
    assert any(ingested_store.derived_streams_dir.glob("*.parquet"))
    # Nothing of the derived layer is written directly under data/derived.
    assert not list(ingested_store.derived_root.glob("*.parquet"))
    assert not (ingested_store.derived_root / "streams_1hz").exists()


def test_the_previous_generation_is_kept_and_older_ones_pruned(ingested_store: Paths) -> None:
    first = ingested_store.current_generation()
    recompute(ingested_store)
    second = ingested_store.current_generation()
    assert second != first
    assert _generations(ingested_store) == {first, second}

    recompute(ingested_store)
    third = ingested_store.current_generation()
    assert _generations(ingested_store) == {second, third}


def test_a_pinned_path_stays_on_its_generation_after_a_publish(ingested_store: Paths) -> None:
    pinned = ingested_store.pinned()
    before = pinned.activity_metrics_parquet
    recompute(ingested_store)
    assert pinned.activity_metrics_parquet == before
    assert before.is_file()
    assert ingested_store.activity_metrics_parquet != before


def test_a_rebuild_that_raises_publishes_nothing_and_leaves_nothing(
    ingested_store: Paths, monkeypatch: pytest.MonkeyPatch
) -> None:
    published = ingested_store.current_generation()
    real = pipeline._rebuild

    def half_then_fail(paths: Paths, progress: object) -> object:
        real(paths, progress)  # type: ignore[arg-type]
        raise KeyboardInterrupt

    monkeypatch.setattr(pipeline, "_rebuild", half_then_fail)
    with pytest.raises(KeyboardInterrupt):
        recompute(ingested_store)
    assert ingested_store.current_generation() == published
    assert _generations(ingested_store) == {published}


def test_a_store_written_before_generations_reads_as_the_legacy_one(
    ingested_store: Paths,
) -> None:
    _flatten_to_legacy(ingested_store)
    assert ingested_store.current_generation() == LEGACY_GENERATION
    assert ingested_store.activity_metrics_parquet == (
        ingested_store.derived_root / "activity_metrics.parquet"
    )
    assert ingested_store.activity_metrics_parquet.is_file()
    assert not derived_is_behind(ingested_store)

    # Its first recompute keeps it, as the previous generation...
    recompute(ingested_store)
    assert GENERATION_NAME.match(ingested_store.current_generation())
    assert (ingested_store.derived_root / "activity_metrics.parquet").is_file()
    assert (ingested_store.derived_root / "streams_1hz").is_dir()

    # ...and the next one prunes it.
    recompute(ingested_store)
    assert not list(ingested_store.derived_root.glob("*.parquet"))
    assert not (ingested_store.derived_root / "streams_1hz").exists()


def test_a_pointer_naming_no_generation_is_refused(tmp_path: Path) -> None:
    paths = Paths(root=tmp_path)
    paths.ensure()
    paths.generation_pointer.write_text("../../etc\n", encoding="ascii")
    with pytest.raises(CorruptGenerationPointer, match="recompute"):
        _ = paths.derived


def test_a_connection_holds_one_generation_while_a_recompute_publishes(
    ingested_store: Paths, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A one-off connection, such as ``plan context``'s, never mixes two rebuilds.

    Every read of the pointer is followed at once by publishing an empty
    generation, so a view resolved after the first read would be empty.
    """
    empty = new_generation_name()
    (ingested_store.generation_path(empty) / "streams_1hz").mkdir(parents=True)
    read = Paths.current_generation

    def read_then_publish(self: Paths) -> str:
        generation = read(self)
        publish(self, empty)
        return generation

    monkeypatch.setattr(Paths, "current_generation", read_then_publish)
    con = connect(ingested_store)
    monkeypatch.undo()

    assert ingested_store.current_generation() == empty
    counts = queries.store_counts(con.cursor())
    assert counts["activity_metrics"] == 5
    assert counts["best_efforts"] > 0
    assert counts["streams_1hz"] > 0


def test_a_corrupt_pointer_is_behind_and_a_recompute_replaces_it(
    ingested_store: Paths,
) -> None:
    """``ingest`` recomputes over a corrupt pointer, and the recompute replaces it."""
    ingested_store.generation_pointer.write_text("not-a-generation\n", encoding="ascii")
    assert derived_is_behind(ingested_store)
    recompute(ingested_store)
    assert _generations(ingested_store) == {ingested_store.current_generation()}
    assert not derived_is_behind(ingested_store)


def test_an_ingest_recompute_did_not_follow_is_behind(
    tmp_path: Path, all_fit_fixtures: list[Path]
) -> None:
    """The pointer's time is when the last recompute finished."""
    dump = tmp_path / "dump"
    dump.mkdir()
    shutil.copy(all_fit_fixtures[0], dump / all_fit_fixtures[0].name)
    paths = Paths(root=tmp_path / "store")
    ingest(paths, dump)
    assert derived_is_behind(paths)
    recompute(paths)
    assert not derived_is_behind(paths)

    shutil.copy(all_fit_fixtures[1], dump / all_fit_fixtures[1].name)
    ingest(paths, dump)
    assert derived_is_behind(paths)


def test_paths_pinned_to_a_generation_compose_under_it(tmp_path: Path) -> None:
    paths = replace(Paths(root=tmp_path), generation="20261117T120000Z-0123abcd")
    generation = tmp_path / "data" / "derived" / "20261117T120000Z-0123abcd"
    assert paths.derived == generation
    assert paths.derived_stream_path("abc") == generation / "streams_1hz" / "abc.parquet"
    assert paths.territory_parts_parquet == generation / "territory_parts.parquet"
