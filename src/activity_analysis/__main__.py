"""``python -m activity_analysis``, the same commands as ``activity-analysis``.

The planner runs ``pull`` and ``correct race`` through it as child processes,
with the interpreter it runs under, so they need no script on ``PATH``.
"""

from activity_analysis.cli import app

app()
