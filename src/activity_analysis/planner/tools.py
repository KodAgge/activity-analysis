"""The planning tools: thin wrappers over the ``plan``, ``log`` and ``correct`` code.

Each tool is what one ``activity-analysis`` command does for the
``training-plan`` skill, called in process, except ``pull_runs`` and
``mark_race``, which rebuild the derived layer and so run their command as a
child process, as the skill runs them. None of them accepts or rejects a
version: those are the athlete's, through the Plan view's buttons.

The draft lives in the session, not in a file: ``write_draft`` sets it,
``patch_draft`` edits it with JSON Patch, and ``check_draft`` and
``propose_draft`` read it.
"""

from __future__ import annotations

import json
import subprocess
import sys
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from activity_analysis import athlete_log
from activity_analysis.analysis.fitness import vdot
from activity_analysis.athlete_log import AthleteLogError
from activity_analysis.cli_runs import describe_run, find_runs
from activity_analysis.config import Paths
from activity_analysis.plan.context import build_context
from activity_analysis.plan.models import PlanDraft, PlanVersion
from activity_analysis.plan.render import render_version
from activity_analysis.plan.store import PlanStore, PlanStoreError
from activity_analysis.planner import jsonpatch
from activity_analysis.store.db import connect

#: The reference documents ``read_reference`` serves, by the name the coaching text uses.
REFERENCES = {
    "plans": "plans.md",
    "threshold-and-load": "math/threshold-and-load.md",
    "predictions": "math/predictions.md",
    "single-run-spike": "math/single-run-spike.md",
    "plan-projection": "math/plan-projection.md",
}

#: Where the wheel's build hook puts the reference documents; see ``hatch_build.py``.
PACKAGED_REFERENCE = Path(__file__).resolve().parents[1] / "reference"

#: ``docs/reference`` in a source checkout, which an editable install runs from.
CHECKOUT_REFERENCE = Path(__file__).resolve().parents[3] / "docs" / "reference"

#: The longest a child command may run: a pull that downloads a season and recomputes.
COMMAND_TIMEOUT_S = 30 * 60

#: How much of a child command's output reaches the model: its tail, where the outcome is.
COMMAND_OUTPUT_CHARS = 6000

#: How much of a tool's output the chat panel shows under its chip.
UI_OUTPUT_CHARS = 6000


#: Held by every write of a plan's index in the planner's process: a proposal
#: from a chat turn's thread and the Plan view's Accept and Reject routes.
STORE_LOCK = threading.Lock()


class ToolFailure(Exception):
    """A tool that could not do what it was asked; the message goes back to the model."""


@dataclass(frozen=True)
class ToolResult:
    """What a tool returns to the model, and the line the chat panel shows for it."""

    content: str
    summary: str
    is_error: bool = False
    #: Set when the tool stored a proposed version: ``{"goal_id": ..., "number": ...}``.
    proposal: dict[str, Any] | None = None
    #: Whether the tool changed the store, so the web app refetches what it shows.
    wrote: bool = False


class _Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class GetContextInput(_Input):
    pointer: str = ""
    start: int | None = Field(default=None, ge=0)
    end: int | None = Field(default=None, ge=0)


class ReadReferenceInput(_Input):
    name: Literal[
        "plans", "threshold-and-load", "predictions", "single-run-spike", "plan-projection"
    ]
    section: str | None = None


class VdotInput(_Input):
    distance_m: float = Field(gt=0)
    time_s: float = Field(gt=0)


class PullRunsInput(_Input):
    since: date | None = None


class LogBodyInput(_Input):
    status: Literal["niggle", "injury", "resolved"]
    site: str = Field(min_length=1)
    severity: int = Field(ge=0, le=10)
    on: date | None = Field(default=None, alias="date")
    note: str | None = None


class LogEffortInput(_Input):
    activity_id: str = Field(min_length=1)
    rpe: int = Field(ge=1, le=10)
    note: str | None = None


class LogRemoveInput(_Input):
    entry_id: str = Field(min_length=1)


class MarkRaceInput(_Input):
    activity_id: str = Field(min_length=1)


class WriteDraftInput(_Input):
    draft: dict[str, Any]


class PatchDraftInput(_Input):
    operations: list[dict[str, Any]] = Field(min_length=1)


class ReadDraftInput(_Input):
    pointer: str = ""


class NoInput(_Input):
    pass


class ShowVersionInput(_Input):
    goal_id: str | None = None
    number: int | None = Field(default=None, ge=1)


def _schema(model: type[BaseModel]) -> dict[str, Any]:
    schema = model.model_json_schema()
    schema.pop("title", None)
    for prop in schema.get("properties", {}).values():
        prop.pop("title", None)
    return schema


@dataclass(frozen=True)
class _Spec:
    name: str
    description: str
    model: type[_Input]


_SPECS = [
    _Spec(
        "get_context",
        "The facts a plan is written from, as JSON, built fresh from the store: the whole "
        "context with no arguments, or the value at `pointer`, a JSON Pointer such as "
        "`/athlete_log` or `/recent_runs/40/laps`. For a list, `start` and `end` take a slice "
        "of it, as Python's `[start:end]`. Read the whole of it once at the start, and read "
        "only what changed after you log, pull or mark a race.",
        GetContextInput,
    ),
    _Spec(
        "read_reference",
        "One of the reference documents the coaching text names: `plans`, `threshold-and-load`, "
        "`predictions`, `single-run-spike` or `plan-projection`. With `section`, only the part "
        "under the first heading that contains it, such as `The lag`.",
        ReadReferenceInput,
    ),
    _Spec(
        "vdot",
        "The VDOT of a performance: `distance_m` covered in `time_s`, the same function the "
        "store's predictions use.",
        VdotInput,
    ),
    _Spec(
        "pull_runs",
        "Download the athlete's newer runs and VO2max from the Garmin Personal API and "
        "recompute, as `activity-analysis pull`; with `since`, from that day on. Slow: a "
        "minute or more. Returns the command's output; it fails with the reason when no key "
        "is set up or Garmin refused it.",
        PullRunsInput,
    ),
    _Spec(
        "log_body",
        "Log a niggle, an injury or a resolved site in the athlete log, on `date` (default "
        "today), with the athlete's words as `note`. Severity 0 none, 1-3 noticed but running "
        "unchanged, 4-6 changed or shortened a run, 7-10 cannot run; a resolved entry has "
        "severity 0. Reuse the site names already logged.",
        LogBodyInput,
    ),
    _Spec(
        "log_effort",
        "Log how hard a run felt, RPE 1 (very easy) to 10 (maximal), by its activity id from "
        "`recent_runs`. Logging a run again replaces its effort.",
        LogEffortInput,
    ),
    _Spec(
        "log_remove",
        "Delete a body entry logged by mistake, by its id. A change is a new entry, not an edit.",
        LogRemoveInput,
    ),
    _Spec(
        "mark_race",
        "Mark a run a race or a time trial, by its activity id, and recompute, as "
        "`activity-analysis correct race`. Slow: the recompute takes a while.",
        MarkRaceInput,
    ),
    _Spec(
        "write_draft",
        "Replace this session's draft with `draft`, a whole plan as the schema in your "
        "instructions defines it. Says whether it validates; check_draft says the rest.",
        WriteDraftInput,
    ),
    _Spec(
        "patch_draft",
        "Edit this session's draft with JSON Patch (RFC 6902) operations, such as "
        '`{"op": "replace", "path": "/weeks/2/sessions/1/planned_duration_s", "value": 2700}`. '
        "All or nothing: an operation that fails leaves the draft as it was. Prefer it to "
        "write_draft for any change smaller than the whole plan.",
        PatchDraftInput,
    ),
    _Spec(
        "read_draft",
        "This session's draft, or the value at `pointer` in it.",
        ReadDraftInput,
    ),
    _Spec(
        "check_draft",
        "Everything propose_draft does except store: validates the draft, builds the context, "
        "runs every check and prints the plan as propose_draft would, with the expected load and "
        "the verdict the training rules give, then lists every problem. Stores nothing.",
        NoInput,
    ),
    _Spec(
        "propose_draft",
        "Store this session's draft as its goal's next proposed version, which the Plan view "
        "then shows with Accept and Reject buttons. Refused, with every problem, when a check "
        "fails. Proposing again withdraws the version pending before.",
        NoInput,
    ),
    _Spec(
        "show_version",
        "A stored version of a goal as text: the pending one, else the newest accepted, else "
        "the newest; with `number`, that version. Without `goal_id`, the goal with a pending "
        "version, else the active one, else the newest.",
        ShowVersionInput,
    ),
]


def tool_definitions() -> list[dict[str, Any]]:
    """The tools as the Messages API takes them, in a fixed order so the prompt cache holds."""
    return [
        {
            "name": spec.name,
            "description": spec.description,
            "input_schema": _schema(spec.model),
            "eager_input_streaming": True,
        }
        for spec in _SPECS
    ]


def _compact(value: Any) -> str:
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False, default=str)


def _tail(text: str, limit: int) -> str:
    return (
        text
        if len(text) <= limit
        else f"[... {len(text) - limit} characters before]\n" + text[-limit:]
    )


def _validation_message(error: ValidationError, limit: int = 8000) -> str:
    text = str(error)
    return (
        text
        if len(text) <= limit
        else text[:limit] + f"\n[... {len(text) - limit} more characters]"
    )


def reference_path(name: str) -> Path | None:
    """The file a reference name reads, packaged first, else in the checkout."""
    relative = REFERENCES[name]
    for root in (PACKAGED_REFERENCE, CHECKOUT_REFERENCE):
        candidate = root / relative
        if candidate.is_file():
            return candidate
    return None


def _section(text: str, wanted: str) -> str | None:
    lines = text.splitlines()
    needle = wanted.strip().lower()
    for i, line in enumerate(lines):
        if not line.startswith("#"):
            continue
        level = len(line) - len(line.lstrip("#"))
        if needle not in line.lstrip("#").strip().lower():
            continue
        end = len(lines)
        for j in range(i + 1, len(lines)):
            other = lines[j]
            if other.startswith("#") and len(other) - len(other.lstrip("#")) <= level:
                end = j
                break
        return "\n".join(lines[i:end])
    return None


class PlannerTools:
    """The tools of one session, over the store at ``paths``.

    ``draft`` is the session's draft as plain JSON, or None before the first
    ``write_draft``. ``today`` is the date the context's windows are measured
    from, a callable so a test can stand on any day. ``run_command`` runs an
    ``activity-analysis`` command as a child process and returns its exit code
    and output; a test replaces it.
    """

    def __init__(
        self,
        paths: Paths,
        *,
        today: Callable[[], date],
        run_command: Callable[[list[str]], tuple[int, str]] | None = None,
    ) -> None:
        self._paths = paths
        self._today = today
        self._run_command = run_command or _run_command
        self.draft: dict[str, Any] | None = None

    def run(self, name: str, raw_input: object) -> ToolResult:
        """Run one tool call; every failure comes back as an error result.

        An unexpected exception is one too, by its type and message: the
        reply that called the tool is already in the conversation, and a call
        without a result makes the API refuse every later request.
        """
        spec = next((s for s in _SPECS if s.name == name), None)
        if spec is None:
            return ToolResult(f"there is no tool {name}", f"unknown tool {name}", is_error=True)
        try:
            parsed = spec.model.model_validate(raw_input)
        except ValidationError as error:
            return ToolResult(
                f"the input to {name} does not validate:\n{_validation_message(error)}",
                f"{name}: input refused",
                is_error=True,
            )
        method: Callable[[Any], ToolResult] = getattr(self, f"_{name}")
        try:
            return method(parsed)
        except (ToolFailure, PlanStoreError, AthleteLogError, jsonpatch.PatchError) as error:
            return ToolResult(str(error), f"{name} failed", is_error=True)
        except Exception as error:
            return ToolResult(f"{type(error).__name__}: {error}", f"{name} failed", is_error=True)

    # -- reading -----------------------------------------------------------

    def context(self) -> dict[str, Any]:
        with connect(self._paths) as con:
            return build_context(
                con,
                today=self._today(),
                store=PlanStore(self._paths),
                log=athlete_log.served(self._paths),
            )

    def _get_context(self, args: GetContextInput) -> ToolResult:
        built = self.context()
        try:
            value = jsonpatch.resolve(built, args.pointer)
        except jsonpatch.PatchError as error:
            raise ToolFailure(f"the context has nothing at {args.pointer}: {error}") from None
        if args.start is not None or args.end is not None:
            if not isinstance(value, list):
                raise ToolFailure(f"{args.pointer or 'the context'} is not a list to slice")
            value = value[args.start : args.end]
        where = args.pointer or "the whole context"
        if args.start is not None or args.end is not None:
            where += f" [{args.start or 0}:{'' if args.end is None else args.end}]"
        return ToolResult(_compact(value), f"read {where}")

    def _read_reference(self, args: ReadReferenceInput) -> ToolResult:
        path = reference_path(args.name)
        if path is None:
            raise ToolFailure(f"the reference {args.name} is not in this installation")
        text = path.read_text(encoding="utf-8")
        if args.section is not None:
            found = _section(text, args.section)
            if found is None:
                headings = [line for line in text.splitlines() if line.startswith("#")]
                raise ToolFailure(
                    f"no heading in {args.name} contains {args.section!r}; its headings:\n"
                    + "\n".join(headings)
                )
            text = found
        shown = args.name if args.section is None else f"{args.name}, {args.section}"
        return ToolResult(text, f"read the reference {shown}")

    def _vdot(self, args: VdotInput) -> ToolResult:
        value = vdot(args.distance_m, args.time_s)
        return ToolResult(f"{value:.4f}", f"VDOT {value:.1f}")

    def _show_version(self, args: ShowVersionInput) -> ToolResult:
        store = PlanStore(self._paths)
        goal_id = args.goal_id or _default_goal(store)
        index = store.index(goal_id)
        if args.number is not None:
            entry = next((e for e in index.versions if e.number == args.number), None)
            if entry is None:
                raise ToolFailure(f"goal {goal_id} has no version {args.number}")
        else:
            entry = next((e for e in index.versions if e.status == "proposed"), None) or next(
                (e for e in reversed(index.versions) if e.status == "accepted"),
                index.versions[-1],
            )
        version = store.version(goal_id, entry.number)
        return ToolResult(
            render_version(version, entry.status), f"read v{entry.number} of {goal_id}"
        )

    # -- the athlete log and the store -------------------------------------

    def _log_body(self, args: LogBodyInput) -> ToolResult:
        today = self._today()
        on = athlete_log.validate_date(args.on or today, today=today)
        severity = 0 if args.status == "resolved" else args.severity
        entry = athlete_log.update(
            self._paths,
            athlete_log.served_athlete(self._paths),
            lambda log: athlete_log.add_entry(
                log,
                on=on,
                site=args.site,
                status=args.status,
                severity=severity,
                note=args.note,
                now=_now(),
            ),
        )
        line = f"{entry.site}, {entry.status}, severity {entry.severity}"
        return ToolResult(f"logged {entry.id}: {line}", f"logged {line}", wrote=True)

    def _log_effort(self, args: LogEffortInput) -> ToolResult:
        athlete = athlete_log.served_athlete(self._paths)
        found = find_runs(self._paths, athlete, where="activity_id = ?", params=[args.activity_id])
        if not found:
            raise ToolFailure(f"no activity {args.activity_id} in the store")
        logged = athlete_log.log_effort(
            self._paths,
            athlete,
            activity_id=args.activity_id,
            rpe=args.rpe,
            note=args.note,
            now=_now(),
        )
        run = found[0]
        return ToolResult(
            f"logged RPE {logged.rpe} for {describe_run(run)}",
            f"logged RPE {logged.rpe} for the run of {run['local_date']}",
            wrote=True,
        )

    def _log_remove(self, args: LogRemoveInput) -> ToolResult:
        athlete_log.update(
            self._paths,
            athlete_log.served_athlete(self._paths),
            lambda log: (athlete_log.remove_entry(log, args.entry_id), None),
        )
        return ToolResult(f"removed {args.entry_id}", f"removed entry {args.entry_id}", wrote=True)

    def _command(self, arguments: list[str], summary: str) -> ToolResult:
        code, output = self._run_command([*arguments, "--root", str(self._paths.root)])
        text = _tail(output.strip(), COMMAND_OUTPUT_CHARS) or "(no output)"
        if code != 0:
            return ToolResult(
                f"exited {code}:\n{text}", f"{summary} failed", is_error=True, wrote=True
            )
        return ToolResult(text, summary, wrote=True)

    def _pull_runs(self, args: PullRunsInput) -> ToolResult:
        arguments = ["pull"]
        if args.since is not None:
            arguments += ["--since", args.since.isoformat()]
        return self._command(arguments, "pulled runs from Garmin")

    def _mark_race(self, args: MarkRaceInput) -> ToolResult:
        return self._command(["correct", "race", args.activity_id], "marked the run a race")

    # -- the draft ---------------------------------------------------------

    def _draft_state(self) -> str:
        assert self.draft is not None
        try:
            PlanDraft.model_validate(self.draft)
        except ValidationError as error:
            return (
                "The draft is stored but does not validate yet; fix it with patch_draft:\n"
                + _validation_message(error)
            )
        return "The draft is stored and validates against the schema; check_draft runs the checks."

    def _write_draft(self, args: WriteDraftInput) -> ToolResult:
        self.draft = args.draft
        return ToolResult(self._draft_state(), "wrote the draft")

    def _patch_draft(self, args: PatchDraftInput) -> ToolResult:
        if self.draft is None:
            raise ToolFailure("there is no draft yet; write one with write_draft first")
        patched = jsonpatch.apply(self.draft, args.operations)
        if not isinstance(patched, dict):
            raise ToolFailure("the patch would make the draft something other than an object")
        self.draft = patched
        count = len(args.operations)
        plural = "" if count == 1 else "s"
        return ToolResult(self._draft_state(), f"changed the draft in {count} place{plural}")

    def _read_draft(self, args: ReadDraftInput) -> ToolResult:
        if self.draft is None:
            raise ToolFailure("there is no draft yet")
        value = jsonpatch.resolve(self.draft, args.pointer)
        return ToolResult(
            _compact(value), f"read the draft{' at ' + args.pointer if args.pointer else ''}"
        )

    def _validated_draft(self) -> PlanDraft:
        if self.draft is None:
            raise ToolFailure("there is no draft yet; write one with write_draft first")
        try:
            return PlanDraft.model_validate(self.draft)
        except ValidationError as error:
            raise ToolFailure(
                "the draft does not validate:\n" + _validation_message(error)
            ) from None

    def _check_draft(self, args: NoInput) -> ToolResult:
        draft = self._validated_draft()
        store = PlanStore(self._paths)
        prepared = store.prepare(draft, self.context(), now=datetime.now(UTC))
        lines = [render_version(prepared.version, "proposed"), *prepared.remarks()]
        lines.append("")
        if prepared.problems:
            lines.append(prepared.refusal())
            count = len(prepared.problems)
            summary = f"checked the draft: {count} problem{'' if count == 1 else 's'}"
            return ToolResult("\n".join(lines), summary, is_error=True)
        lines.append("The draft passes and nothing was stored. Propose it with propose_draft.")
        return ToolResult("\n".join(lines), "checked the draft: it passes")

    def _propose_draft(self, args: NoInput) -> ToolResult:
        draft = self._validated_draft()
        store = PlanStore(self._paths)
        built = self.context()
        with STORE_LOCK:
            prepared = store.prepare(draft, built, now=datetime.now(UTC))
            version: PlanVersion = store.write(prepared, built)
        goal_id = version.goal.goal_id
        number = version.provenance.number
        lines = [render_version(version, "proposed"), *prepared.remarks()]
        lines += [
            "",
            f"Proposed v{number} of {goal_id}. The Plan view now shows it with Accept and "
            "Reject buttons; the athlete decides there.",
        ]
        return ToolResult(
            "\n".join(lines),
            f"proposed v{number} of {goal_id}",
            proposal={"goal_id": goal_id, "number": number},
            wrote=True,
        )


def ui_output(result: ToolResult) -> str:
    """The tool's output as the chat panel shows it under the chip, cut to a readable length."""
    text = result.content
    if len(text) <= UI_OUTPUT_CHARS:
        return text
    return text[:UI_OUTPUT_CHARS] + f"\n[... {len(text) - UI_OUTPUT_CHARS} more characters]"


def _now() -> datetime:
    return datetime.now(UTC).replace(microsecond=0)


def _default_goal(store: PlanStore) -> str:
    goals = store.goals()
    if not goals:
        raise ToolFailure("there are no goals yet")
    pending = [g for g in goals if store.pending(g.goal_id) is not None]
    if len(pending) == 1:
        return pending[0].goal_id
    active = next((g for g in goals if g.status == "active"), None)
    return (active or goals[0]).goal_id


def _run_command(arguments: list[str]) -> tuple[int, str]:
    """Run ``activity-analysis <arguments>`` with this interpreter; its exit code and output."""
    try:
        completed = subprocess.run(
            [sys.executable, "-m", "activity_analysis", *arguments],
            capture_output=True,
            text=True,
            timeout=COMMAND_TIMEOUT_S,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return 1, f"activity-analysis {arguments[0]} did not finish within {COMMAND_TIMEOUT_S} s"
    return completed.returncode, completed.stdout + completed.stderr
