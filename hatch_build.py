"""Build the frontend into the package, so an installed wheel needs no Node.

Hatchling loads this as the project's custom build hook. In a checkout it runs
``npm ci`` and ``npm run build`` in ``web/``. The sdist carries the result in
``web/dist`` and none of the frontend's sources, so a wheel built from the
sdist, which is how ``uv build`` builds one, uses that build instead of
needing Node a second time. The wheel puts it at ``activity_analysis/web``,
where ``api/frontend.py`` looks first.

It also puts the reference documents the planning chat's ``read_reference``
tool serves at ``activity_analysis/reference``, where ``planner/tools.py``
looks first; the sdist carries them under ``docs/reference``.

An editable install, which is what ``uv sync`` makes of a checkout, is left
alone: it runs from the checkout, where ``serve`` finds ``web/dist`` and the
planner the reference documents itself.
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path
from typing import Any

from hatchling.builders.hooks.plugin.interface import BuildHookInterface

#: The reference documents the planner serves, relative to ``docs/reference``.
#: ``planner/tools.py``'s ``REFERENCES`` names the same files, and
#: ``test_the_wheel_and_sdist_ship_the_references_the_planner_serves`` in
#: ``tests/test_planner_prompt.py`` holds the two lists, and the sdist's, together.
REFERENCE_DOCUMENTS = (
    "plans.md",
    "math/threshold-and-load.md",
    "math/predictions.md",
    "math/single-run-spike.md",
    "math/plan-projection.md",
)


class FrontendBuildHook(BuildHookInterface):
    PLUGIN_NAME = "custom"

    def initialize(self, version: str, build_data: dict[str, Any]) -> None:
        if self.target_name == "wheel" and version == "editable":
            return
        web = Path(self.root) / "web"
        dist = web / "dist"
        if (web / "package.json").is_file():
            npm = shutil.which("npm")
            if npm is None:
                raise RuntimeError(
                    "building the package builds the frontend, which needs npm on PATH"
                )
            self.app.display_info("building the frontend in web/")
            subprocess.run([npm, "ci"], cwd=web, check=True)
            subprocess.run([npm, "run", "build"], cwd=web, check=True)
        if not (dist / "index.html").is_file():
            raise RuntimeError(f"no frontend build at {dist}, and no web/package.json to make one")
        # `plan snapshot` reads its template from the same build; a wheel
        # without it would install a command that can only fail.
        if not (dist / "plan-snapshot.html").is_file():
            raise RuntimeError(f"no plan-snapshot.html in {dist}; build it with 'npm run build'")
        target = "activity_analysis/web" if self.target_name == "wheel" else "web/dist"
        build_data["force_include"][str(dist)] = target
        if self.target_name == "wheel":
            reference = Path(self.root) / "docs" / "reference"
            for name in REFERENCE_DOCUMENTS:
                source = reference / name
                if not source.is_file():
                    raise RuntimeError(f"no reference document at {source} for the planner")
                build_data["force_include"][str(source)] = f"activity_analysis/reference/{name}"
