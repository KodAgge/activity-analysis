"""The planning chat: Claude writes and revises the training plan inside the app.

The backend runs the agent loop itself through the ``anthropic`` SDK, with
tools that wrap the ``plan`` and ``log`` code in process, and serves it to the
Plan view's chat panel. ``serve --planner`` mounts it; plain ``serve`` writes
nothing but run efforts. ``docs/reference/plans.md``, "The planning chat",
has the design.
"""
