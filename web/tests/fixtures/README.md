# End-to-end fixtures

`basemap-z0.pmtiles` (68132 bytes) is the one zoom 0 tile of a Protomaps basemap archive.
`routeMap.spec.ts` serves it in place of a fetched area, and `scripts/e2e-api-server.mjs` installs it as the end-to-end store's one basemap area for `basemap.spec.ts`.
It was extracted from Protomaps build `20261016.pmtiles` on basemap schema 4.15.2 with pmtiles 1.31.2, over a box around the committed fixture runs:

```bash
pmtiles extract https://build.protomaps.com/20261016.pmtiles web/tests/fixtures/basemap-z0.pmtiles --bbox=14.05,57.70,14.30,57.85 --maxzoom=0
```

Its header carries that box as its bounds, and its one tile covers the whole world.
Its SHA-256 is `94fb3863a7f420b6e763a6b0fb6baf40d49cf95aee3978984d10a464621b4f62`.
Its map data is © OpenStreetMap contributors, available under the Open Database License (https://www.openstreetmap.org/copyright), as built by Protomaps.

`plan-draft.json` is a synthetic five kilometre plan of five weeks, one of them an outline, with a time trial and its checkpoint.
`scripts/e2e-api-server.mjs` proposes and accepts it as of 2026-08-29, and `plan.spec.ts` reads it.
Its weeks are built around the dates of the five fixture runs, and every value in it is made up.
Its verdict is `unlikely`, the one the training rules give against the fixture store, and it breaks five of them, each with a reason in `rule_exceptions`.
It names only rules every distance shares, since the server also proposes it as a 10 km plan.
Its four weeks not ended at that day carry zone minutes, an expected VDOT and an expected Garmin VO2max.
The expected VDOT starts at 32.4, within check 21's 1.9 units of the fixture store's best-efforts series at 2026-08-29, 32.2, and rises 0.3 a week.
The fixture runs carry a TRIMP but give no threshold estimate, so the accepted version has no zone boundaries and no TRIMP per minute, and the weekly load draws its runs beside no planned bar.
