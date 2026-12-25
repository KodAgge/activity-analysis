"""The planner's key, its prompt, and the one coaching text the skill and the chat share."""

from __future__ import annotations

import importlib.util
import json
import re
import sys
import tomllib
from pathlib import Path
from types import ModuleType, SimpleNamespace
from typing import Any

import pytest

from activity_analysis.plan.models import PlanDraft
from activity_analysis.planner import tools
from activity_analysis.planner.client import MODEL, request_params
from activity_analysis.planner.key import KEY_ENV, KeyUnavailable, key_file, read_key
from activity_analysis.planner.prompt import coaching_text, system_prompt

ROOT = Path(__file__).resolve().parents[1]


def test_key_comes_from_the_environment_first(tmp_path: Path) -> None:
    file = tmp_path / "key.txt"
    file.write_text("sk-from-file\n")
    assert read_key({KEY_ENV: " sk-from-env "}, file) == "sk-from-env"
    assert read_key({}, file) == "sk-from-file"


def test_no_key_says_where_one_goes(tmp_path: Path) -> None:
    missing = tmp_path / "nope" / "key.txt"
    with pytest.raises(KeyUnavailable) as raised:
        read_key({}, missing)
    assert KEY_ENV in str(raised.value)
    assert str(missing) in str(raised.value)


def test_a_malformed_key_is_refused_without_quoting_it(tmp_path: Path) -> None:
    with pytest.raises(KeyUnavailable) as raised:
        read_key({KEY_ENV: "sk-secret part"}, tmp_path / "key.txt")
    assert "sk-secret" not in str(raised.value)


def test_the_key_file_sits_outside_any_store() -> None:
    assert key_file() == Path.home() / "anthropic" / "key.txt"


def test_the_system_prompt_names_no_command_the_chat_cannot_run() -> None:
    """The chat runs every operation as a tool and cannot run a command or edit a file.

    A Claude Code mechanic in the prompt, a ``uv run`` command, the draft
    file, an ``--root`` flag or ``plan accept``, would have the model tell the
    athlete to run what the app does itself, or offer to accept a version,
    which only the Plan view's buttons do.
    """
    prompt = system_prompt()
    for mechanic in ("uv run", "plan-draft.json", "npm run", "plan accept", "--root"):
        assert mechanic not in prompt, mechanic


#: Every operation the coaching text names, which the chat must offer as a tool.
OPERATIONS = (
    "get_context",
    "pull_runs",
    "log_body",
    "log_effort",
    "log_remove",
    "mark_race",
    "vdot",
    "check_draft",
    "propose_draft",
    "show_version",
)


def test_every_operation_the_system_prompt_names_is_a_tool() -> None:
    names = {d["name"] for d in tools.tool_definitions()}
    prompt = system_prompt()
    for operation in OPERATIONS:
        assert f"`{operation}`" in prompt, operation
        assert operation in names, operation


def test_every_reference_the_system_prompt_names_is_served() -> None:
    named = set(re.findall(r"the reference `([a-z-]+)`", system_prompt(), flags=re.IGNORECASE))
    assert named == set(tools.REFERENCES)
    for name in named:
        assert tools.reference_path(name) is not None, name


def _build_hook(monkeypatch: pytest.MonkeyPatch) -> Any:
    """``hatch_build.py``'s hook class, over a stand-in for hatchling's base class."""

    class BuildHookInterface:
        def __init__(self, root: Path, target_name: str) -> None:
            self.root = str(root)
            self.target_name = target_name
            self.app = SimpleNamespace(display_info=lambda _message: None)

    interface = ModuleType("hatchling.builders.hooks.plugin.interface")
    interface.BuildHookInterface = BuildHookInterface  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, interface.__name__, interface)
    spec = importlib.util.spec_from_file_location("hatch_build", ROOT / "hatch_build.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.FrontendBuildHook


def test_the_wheel_and_sdist_ship_the_references_the_planner_serves(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The wheel's build hook puts each served reference where ``reference_path`` looks.

    The hook runs over a checkout holding a built frontend and no
    ``web/package.json``, so it builds nothing and only maps files.
    """
    dist = tmp_path / "web" / "dist"
    dist.mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html>")
    (dist / "plan-snapshot.html").write_text("<!doctype html>")
    (tmp_path / "docs").symlink_to(ROOT / "docs")
    build_data: dict[str, dict[str, str]] = {"force_include": {}}
    _build_hook(monkeypatch)(tmp_path, "wheel").initialize("standard", build_data)

    packaged = f"{tools.PACKAGED_REFERENCE.parent.name}/{tools.PACKAGED_REFERENCE.name}"
    reference = tmp_path / "docs" / "reference"
    shipped = {
        source: target
        for source, target in build_data["force_include"].items()
        if target.startswith(f"{packaged}/")
    }
    assert shipped == {
        str(reference / name): f"{packaged}/{name}" for name in tools.REFERENCES.values()
    }
    pyproject = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    sdist = set(pyproject["tool"]["hatch"]["build"]["targets"]["sdist"]["only-include"])
    assert {f"docs/reference/{name}" for name in tools.REFERENCES.values()} <= sdist


def test_the_system_prompt_holds_the_coaching_text_and_the_schema() -> None:
    prompt = system_prompt()
    assert coaching_text() in prompt
    schema = json.dumps(PlanDraft.model_json_schema(), separators=(",", ":"), sort_keys=True)
    assert schema in prompt
    assert "no tool that accepts or rejects" in prompt


def test_no_tool_accepts_or_rejects() -> None:
    names = {d["name"] for d in tools.tool_definitions()}
    assert not any("accept" in n or "reject" in n for n in names)


def test_request_uses_opus_with_adaptive_thinking_and_hour_long_caching() -> None:
    params = request_params(system="S", tools=[], messages=[])
    assert params["model"] == MODEL == "claude-opus-5-5"
    assert params["thinking"] == {"type": "adaptive"}
    assert params["system"][0]["cache_control"] == {"type": "ephemeral", "ttl": "1h"}
    assert params["cache_control"] == {"type": "ephemeral", "ttl": "1h"}
    assert "budget_tokens" not in json.dumps(params)


def test_tool_definitions_are_stable_and_stream_their_input() -> None:
    first, second = tools.tool_definitions(), tools.tool_definitions()
    assert json.dumps(first) == json.dumps(second)
    assert all(d["eager_input_streaming"] for d in first)
    assert all(d["input_schema"]["type"] == "object" for d in first)
