---
name: training-plan
description: Write, revise or close the athlete's training plan toward a race goal, from the activity-analysis store through `uv run activity-analysis plan`. Use for /training-plan, or when asked to make, revise or check a training plan or a race goal in this checkout.
---

# Training plan

You write and revise the athlete's plan toward a race goal, from a checkout, through the `activity-analysis` commands.

**Read `src/activity_analysis/plan/coaching.md` in full before you do anything else, and follow it.**
It holds the whole coaching method: the context to read, the interview, the estimate, the check-in, the draft and the hand-over.
The app's planning chat reads the same file as its instructions, so the two cannot drift: change the coaching there, never here.
This file says only how to run each operation that text names from Claude Code.

## Running the operations

Run every command from the checkout root.
Each reads the store `ACTIVITY_ANALYSIS_HOME` names, else the platform's user data folder, where the installed app keeps it; `uv run activity-analysis info` prints which.
Add `--root .` to each command only when the athlete keeps the store in the checkout, under `./data`, and the variable is unset.

| Operation in the coaching text | Command |
| --- | --- |
| `get_context` | `uv run activity-analysis plan context`; read all of it |
| `pull_runs`, with `since` | `uv run activity-analysis pull`, with `--since YYYY-MM-DD`; it exits 1 and prints why when it fails |
| `log_body` | `uv run activity-analysis log niggle --site "left calf" --severity 3 --date 2026-12-02 --note "..."`; `log injury` and `log resolved --site S` the same way |
| `log_effort` | `uv run activity-analysis log effort <activity id> --rpe 7 --note "..."` |
| `log_remove` | `uv run activity-analysis log remove <id>` |
| `mark_race` | `uv run activity-analysis correct race <date or id>` |
| `vdot` | `uv run python -c "from activity_analysis.analysis.fitness import vdot; print(vdot(<distance_m>, <time_s>))"` |
| writing the draft | Read the schema with `uv run activity-analysis plan schema`, and write the draft as JSON to `data/plan-draft.json`, which the `data/*` rule keeps out of git |
| `check_draft` | `uv run activity-analysis plan check data/plan-draft.json`; it exits 1 when the draft fails a check |
| `propose_draft` | `uv run activity-analysis plan propose data/plan-draft.json` |
| `show_version` | `uv run activity-analysis plan show <goal_id>`, with `--version N` for another version |
| the reference `plans` | `docs/reference/plans.md` |
| the reference `threshold-and-load`, `predictions`, `single-run-spike` or `plan-projection` | `docs/reference/math/<name>.md` |

`uv run activity-analysis log --help` lists the log commands.
When the athlete is to ingest runs or an export by hand, you may run the `uv run activity-analysis ingest` the coaching text names yourself, with the path they give.

## Handing over

At the hand-over, the coaching text's step 8, add how to open the Plan view.
`serve` serves the frontend from `web/dist`, which a checkout builds by hand, so tell them to run `cd web && npm run build` first and then `uv run activity-analysis serve`.
A `web/dist` built before the Plan view existed has no `/plan`.
Alternatively, `cd web && npm run dev` beside `uv run activity-analysis serve` serves the current frontend at `http://localhost:5173/plan` without a build.
Wait for their verdict, then run `uv run activity-analysis plan accept <goal_id>` or `uv run activity-analysis plan reject <goal_id>`, unless they decided with the Accept or Reject button the Plan view shows when the app runs with `serve --planner`.
Do not accept a version without their word.
