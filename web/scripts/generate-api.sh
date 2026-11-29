#!/usr/bin/env bash
# Regenerates web/src/api/schema.d.ts from the Python app's own OpenAPI dump.
#
# NOT a pure-Node script: it shells out to `uv run activity-analysis openapi`,
# so it needs the Python environment (uv, the project's venv) on PATH. That
# also holds for `npm run check:api` and `npm run check`, which call this.
#
# CI runs `npm run check` on every pull request. Independently of web/,
# tests/test_cli_openapi.py::test_generated_typescript_matches_the_live_schema
# stands between a renamed backend field and a stale committed client under
# `uv run pytest`.
set -euo pipefail

cd "$(dirname "$0")/.."  # web/

mkdir -p src/api
tmp="src/api/schema.d.ts.json"
cleanup() { rm -f "$tmp"; }
trap cleanup EXIT

(cd .. && uv run activity-analysis openapi) > "$tmp"
npx openapi-typescript "$tmp" -o src/api/schema.d.ts
