# activity-analysis web

The React and TypeScript frontend of activity-analysis, built with Vite.
`activity-analysis serve` serves its production build, `web/dist`, at `/`.

## Commands

```bash
npm ci                 # install
npm run dev            # dev server on :5173, proxying /api to the API on :8000
npm run build          # type-check, build web/dist, then the plan snapshot template
npm run check          # lint, types, API schema drift, unit tests
npm run test:e2e       # Playwright, on a store built from the sample activities
npm run generate:api   # regenerate src/api/schema.d.ts from the API's OpenAPI document
```

The dev server needs the API running beside it: `uv run activity-analysis serve` from the repository root.

`npm run generate:api` and `npm run check` call `uv run activity-analysis openapi`, so they need the Python environment as well as Node.

## Layout

- `src/api/` - the generated API types, the fetch layer and the query hooks.
- `src/views/` - one component per route.
- `src/charts/` - the charts, with their arithmetic in pure `*Math.ts` modules beside them.
- `src/components/` - shared components.
- `src/moment/` - the moment, the one index into a run's 1 Hz grid that the route map and the stream panels share.
- `src/format/` - units and number formatting, the one place SI values become display text.
- `src/theme/` - the design tokens, global styles and fonts.
- `src/snapshot/` - the plan snapshot, a second app `vite.snapshot.config.ts` builds into `dist/plan-snapshot.html`, one file that loads nothing, which `activity-analysis plan snapshot` fills with a plan's data.
- `tests/` - the Playwright end-to-end tests.

`docs/reference/frontend.md` at the repository root is the reference: the views, where the arithmetic lives, the token and type-generation contracts, and the traps.
