# The frontend

Vite, React and TypeScript, over the generated client for the HTTP API, which is read-only but for a run's perceived effort, a track run's lanes and, under `serve --planner`, the planning chat's routes.
Phase 3b.

Develop it with:

```bash
uv run activity-analysis serve --root .   # the API over this checkout's store: http://127.0.0.1:8000
cd web && npm run dev                     # the frontend: http://localhost:5173, proxying /api to the server above
```

`--root .` is what the checkout's `.envrc` sets anyway; without it, outside direnv, `serve` reads the platform's user data directory.
`npm run build` writes `web/dist`, which `serve` mounts at `/` on the API's own port (`api/frontend.py`), so a built checkout runs as one process; the wheel carries the same build at `activity_analysis/web`, put there by `hatch_build.py`.
It then builds the plan snapshot's template into the same directory, `web/dist/plan-snapshot.html`; "The plan snapshot" below has it.
Under the mount, a path with no file behind it and no suffix gets `index.html`, so a reload on `/activities/<id>` reaches the router; a missing `.js` stays a 404, and so does anything under `/api`.
The dev server never reaches the mount: it serves the source itself and proxies only `/api`.

`npm run check` from `web/` runs lint, `tsc -b`, the schema-drift check and the Vitest suite - see "Generated types and drift" and "Testing" below for what each of those actually catches.

This file is the frontend's reference: what the views are, where the arithmetic lives and why, the token and type-generation contracts, and what is easy to get wrong.

## The views

Eleven routes, `web/src/router.tsx`: `/` (`views/Overview.tsx`), `/activities` (`views/Activities.tsx`), `/activities/$activityId` (`views/ActivityDetail.tsx`), `/records` (`views/Records.tsx`), `/routes/$routeId` (`views/RouteDetail.tsx`), `/trends` (`views/Trends.tsx`), `/distributions` (`views/Distributions.tsx`), `/territory` (`views/Territory.tsx`), `/plan` and `/plan/$goalId` (both `views/Plan.tsx`), and `/plan/method` (`views/PlanMethod.tsx`).
`/progression`, a page of its own until 2026-12-23, redirects to `/records` with its distance open.
Trends reads `/api/trends`, `/api/fitness` and `/api/predictions`, and `/api/training-load` and `/api/athlete-log` for its Load tab, scoped to the period picker's dates.

**Overview** is three cards: what training has looked like lately, distance per week, and time in zone, the last two side by side from 60rem and all three under each other on a phone.
The maintainer chose this layout on 2026-12-23, from drawn alternatives, for a shorter page that says nothing twice.
The time in zone card is not drawn when no run has zone time.

`components/overview/LatelyCard.tsx` has no heading, since the page's title says what it is: this week's distance, the last four weeks' and the streak as one `StatGroup`, then the week's longest run; behind the streak's mark is how many of the last weeks held a run, a count out of a count and never a percentage.
Under Last 4 weeks stands its change from the four weeks before, `-18% vs previous 4 weeks`, the API's `last_four_weeks`: in kilometres when it carries no ratio, `No change` when it rounds to zero, in words when the earlier weeks hold no distance, and no line when the history does not reach back.
That both periods stop on the day of the latest activity is behind the figure's mark, `How the 4 weeks are compared`, drawn only with a change: in the line itself it wrapped to three lines on a phone.
Under Streak stands the longest, dated by the Sunday its last week ended on, `longest 14, to 1 Mar 2026`, though the API names that week by its Monday; it reads `your longest yet` while the running streak is the longest, and names no day.
The longest run is the API's `this_week_longest_run`: a link to the run, how much longer or shorter it is than the longest of the 30 days before it, and `RunSpike.SpikeTrack`, the activity page's scale; the mark `About the dashed line` after the sentence names the line's study and says it is not a rule.
It is absent while the week has no run, and has no scale when the 30 days before held no run or the longest of them is not known, which the sentence says.
The weeks line starts at the second week of history.

`components/overview/DistanceCard.tsx` holds two charts under `<h3>`s: `Last 16 weeks`, and under it every week on record with its 9-week average, drawn once there are more than 16.
The last 16 weeks are `charts/WeeklyDistance.tsx`, Strava's weekly chart, which replaced twelve bars on 2026-12-22 at the maintainer's request: a line through one ring per week over an area in a tint of `--accent`, the latest week a solid dot in a halo with a line down to the axis.
It is plain SVG at its panel's measured width, `--chart-normal` tall, and its geometry, labels and text are `charts/weeklyDistanceMath.ts`.
Its three rules are zero, half the highest week and the highest week itself, not a rounded top; 16 weeks without a distance have the zero rule alone.
The step between weeks is fixed at a full 16-week window's, so a shorter history ends at the right and starts partway across, and a single week is the latest week's dot alone.
Each month's name starts under the first week that starts in it; where the window's cut-off first month and the next would print into each other, the first is dropped.
A week reads out in a `ChartReadout` under the pointer, on a tap, and with the arrow keys, Home and End once the chart has focus; the week holding today reads `so far`, and `No runs yet` while it has none.
The SVG's accessible name states every week in the same words.

`components/overview/ZonesCard.tsx` draws `charts/ZoneArea.tsx`, time in each heart rate zone over time as a stacked area, zone 0 at the bottom and zone 5 on top, each band in the `--zone-*` token `charts/ZoneBar.tsx` draws the same zone in; both read `zoneBoundaries.zoneToken`.
It replaced a single `ZoneBar` of all-time totals on 2026-12-09, at the maintainer's request, and draws `GET /api/overview`'s `zone_periods`, which leaves out the band above the last configured boundary; see "GET /api/overview" in `docs/reference/api.md`.
`Week`, `Month` and `Year` buttons, a `components/Segmented.tsx`, choose the series, and the choice lives in the URL as `zones` (`api/overviewSearch.ts`), validated and redirected the way `/territory`'s `region` is.
They stand under the card's title, which grows with the choice, `Time in zone, share per month` or `Time in zone per week` (`components/overview/zonesTitle.ts`), and half a desktop has no room for both on one line.
Absent is `month`: over the real store's four years that is about 50 points, where weeks are over 200, too dense to read six bands in, and years are five.
`%` and `Time` buttons beside them choose what is stacked, kept as `zoneScale`; absent is `share`, the maintainer's choice on 2026-12-10.
As shares every period is scaled to its own total and reaches 100% (`zoneAreaMath.shareTops`), so the split of a light week reads as clearly as a heavy one's, and a period with no zone time is bridged by the area, since such a period has no split, rather than drawn as a period of nothing in every zone.
A lone period with zone time among empty ones is a stacked bar, as a series of one period is.
The share ladder is quarters to 100%; the time ladder is `VolumeBars`' three rules, solved in hours, or in minutes when the tallest stack is under two hours (`zoneAreaMath.zoneTimeScale`).
Every period is read on the zone boundaries configured today, so a change along the chart is a change in the running and never one of the settings; the legend under the plot names each zone with its bpm range under them, and the card's `About` says so.
A run's own page keeps the boundaries it was recorded with, so its zones can add up differently from its month's.
They can also differ slightly under unchanged boundaries, because the month's seconds are rounded to whole bpm before they are grouped and the run's are not.
The stack is drawn top band first, each band a line at the running total up to its zone filled opaque down to zero, so each lower band paints over its share of the one above; a series of one period, such as the year series of a store under a year old, has no line to draw and is a stacked bar instead.
The hover readout lists every zone's time and share of the period, top zone first, the total, the period's runs and how many of them had no zone time; the period holding today reads `so far`.
It sits beside the pointer rather than centred on it as `VolumeBars`' does (`zoneAreaMath.sideReadoutLeft`), so the stack it describes stays in view.
A label of the date axis that the plot's left edge would cut is left out (`ZoneArea`'s `estimateLabelWidthPx`).

The chart of every week carries a 9-week trailing average of weekly distance as a line, `VolumeBars`' `trend` prop, whose last point is the last finished week that is not after `last_activity_local_date`; the hover readout gives the average as its own row.
See "The weekly distance trend" in `docs/reference/math/consistency.md` for the window and why the line ends where it does.
It stands under the last 16 weeks and never alone: it is 149 weeks on 2026-09-13 and grows by one a week, which at phone width is about four pixels a bar and cannot answer the question the application opens with.
It is `charts/VolumeBars.tsx`, which takes a `bucket` saying which calendar period one bar covers.
That prop is required rather than defaulted because the hover readout names the period - "Week of 18 August 2026", or "August 2026" for a monthly bar - and nothing in the data says which series it is: `period_start` is a bare date for a week and for a month alike.
Headed with the bare date, twenty kilometres over four runs read as one calendar day's training.
The two headings are shaped differently because a week has no name and a month does: "Week of" plus the start date is the best available for a week, while "Month of 1 August 2026" would carry back the very bare day the heading exists to remove, so a month gets `format.calendarMonth` instead.
Its x-axis ticks read `Aug 2026`, through `format.shortCalendarMonth`: at 148 bars, day-and-month ticks would repeat the same twelve month names over three years without ever saying which year one of them is.

**Activities** is a filterable, sortable, paged feed on one card with a row per activity, date-led rather than name-led (the 307 real runs hold exactly two distinct names, `Run` on 172 and `Treadmill` on 51, with no name at all on the other 84, so the name is not on the row at all).
One row is the route thumbnail, then a headline - the sport's icon and the run's local day and time, which is what actually differs between two of this athlete's runs - with any badges after it, and under it one line of four figures: distance, moving time, pace, heart rate.
The figures carry their units and no drawn labels, since the sort pills above name the same four fields; each keeps its label for a screen reader.
From 60rem the rows stand in two columns.

**The route thumbnail is `components/TrackThumb.tsx`, a 60 px square at the left of the row: a basemap image under an SVG trace, both framed by `charts/trackThumbMath.ts`.**
A row's badges take the next line when they do not fit beside the date, and one wider than the row, as on a run that set records at many distances, wraps inside its pill.
The trace is the activity's stored, simplified track, the `track` field `GET /api/activities` serves on each row when `queries.activities` asks with `tracks=true`, which no other reader of the list does (`docs/reference/math/tracks.md`), drawn in Web Mercator with MapLibre's 512 px tile, so it lands on the image exactly; a track under 300 m across is framed at 300 m (`MIN_FRAME_M`), so a short one shows the streets around it rather than a zoom past them.
A row with no track says `No GPS` in the square instead, which is every treadmill run.
**The image is never a map per row.**
One hidden, non-interactive MapLibre map, `charts/mapThumbRenderer.ts`, is moved to each row's frame in turn, renders with every symbol layer dropped (`basemapStyle.buildThumbnailStyle`, so no glyph or sprite requests), and its canvas is kept as a blob URL.
`charts/mapThumbnails.ts`'s `ThumbQueue` sits in front of it and holds no MapLibre, so a page with no covered row never loads the chunk: one image at a time, the most recently requested first, cached by activity, area, flavour, frame, size and pixel ratio, 200 at most, so a track a re-ingest moved is drawn again.
A row asks only while `views/useNearViewport.ts`, one shared `IntersectionObserver` with a screen's margin above and below, says it is near the screen, and withdraws when it leaves, so a row a flick carries past is dropped before it is drawn, and a row that comes back while its image is being drawn waits on that draw rather than queueing a second; the trace is drawn the first time a row is near and stays.
A row asks only when `routeMath.coveringArea` finds a fetched area holding its whole track, the route hero's rule; abroad, on a store that never ran `tiles`, while `/api/basemap` is pending or failed, while the image is coming, and when the renderer fails, which a browser with no WebGL makes it do for every row, the row shows its trace alone and no error.
The picture has `pointer-events: none`, because it is positioned and so paints over the row's stretched link; a tap on it falls through to the link.
OpenStreetMap's credit sits once under the feed whenever a row on the page can have a map, through `components/MapAttribution.tsx`, which reads the links out of `/api/basemap`'s `attribution` rather than injecting its HTML.
Measured 2026-12-19 on the real store at 360 px, a production build in headless Chromium: the first image 0.7 to 1.0 s after navigation, and 1.2 to 1.4 s under 4x CPU throttling, over two runs each, and a slow scroll through 50 activities held 60 fps at the 95th percentile while the images were drawn; the square was 88 px then.
A run corrected to its course's official distance carries an `Official distance` badge whose title gives the distance the watch recorded, so its distance is never read as the watch's.
One corrected from the lanes it was run in carries `Corrected distance` instead.
The sport is a glyph in front of the date, with its word for a screen reader; the word is drawn too on every other sport, where it tells a ride from a walk.
There are two glyphs, a runner and a clock, not one per sport - 1637 of the 1944 real activities are not runs across eleven sports, and eleven hand-drawn glyphs would each have to be decoded rather than recognised, while the word says the sport wherever more than one can be listed.
Every filter, the sort and the page number live in the URL via the route's typed search params (`api/activitySearch.ts`), so the component holds none of that state itself.
While a filter, sort or page change loads, the previous page's rows stay on screen, dimmed and with `aria-busy` on the feed, through `placeholderData: keepPreviousData`.
Swapping them for "Loading activities…" shrank the page to the viewport, and the browser then moved the scroll to the top even though the navigation passed `resetScroll: false`.
One array, `FIELDS`, drives both the sort pills and the row's figures, so a field cannot be sortable without being shown or shown without being sortable.
See "The validator that drops a key silently loses it" below for the one way this almost did not work.
The filters the reader works continuously rather than picks - the name box and the two range sliders - do not write to the URL on every change: each keeps a local draft through one hook, `useTypedFilter`, which commits it after `QUERY_DEBOUNCE_MS` with `replace: true`.
A push per keystroke stacked one history entry and one cached `/api/activities` request per character, which buried the page the reader arrived from; the filter still ends up in the URL, so a filtered view stays shareable.
The name box had this first and the numeric bounds shipped without it, which is why there is one hook rather than several copies of the mechanism: a filter that bypasses it is the bug reintroduced.
The hook is generic in its draft's type for that reason - a name is a string and a range is a pair of bounds - and a drag is the case that makes it matter most, since a slider fires a change per step rather than per character.
Distance and moving time are `components/RangeFilter.tsx`, two handles on one track built from two native range inputs and a `<datalist>`, replacing four numeric boxes; see "The top stop means and above" in Traps.

**The whole row is the link into `/activities/$activityId`**, and that reverses the rule the table had - see the first trap below for what was traded and what was kept.

The nine filter fields sit behind one disclosure, and the `<form>` carries the `hidden` attribute while closed, so they are out of the accessibility tree and out of the tab order rather than merely scrolled past.
It is hidden rather than unmounted because `useTypedFilter` holds an uncommitted draft a reader who closes the sheet mid-word would otherwise lose.
`[hidden]` has to be restated in the stylesheet, because a `display` declaration on the class beats the user agent's own `[hidden] { display: none }` and the panel would stay laid out while claiming to be hidden.
Two things come with a sheet, because hiding a filter hides the fact that it is filtering: a count on the control (`Filters 2`), and a chevron, which is what says open-or-closed to everyone not using a screen reader.
The count skips the endpoint's own default sport, or every unfiltered landing would claim one filter, and skips `all`, which widens rather than narrows; everything else present and non-empty counts, **including a key the function has never heard of**, the same construction `isUnfilteredSearch` uses and for the same reason - the five filters added after that check was written were not added to it and it went quietly wrong.

The sort moved out of the table header into a full-bleed, horizontally scrollable row of `PillButton`s under the title.
The one thing a table's death took with it is `aria-sort`, which only a `columnheader` can carry.
Two things from one `sortState` call replace it, so they cannot disagree: a drawn caret, `aria-hidden` because a caret read aloud is either silence or the name of a shape, and a visually hidden `ascending`/`descending` word that lands in the pill's accessible name, with `aria-pressed` on the active pill.
The caret is the same path as the Filters chevron, rotated, rather than the text characters `▲`/`▼`: a filled triangle beside a stroked caret is two icon vocabularies on one row of controls, and the glyph's vertical placement would be the font's decision rather than the layout's.
The pace field's inversion survives all of it - the pill reads ascending under `order=desc`, because descending speed is ascending pace.
**An accessible name is the concatenation of its parts with no spaces inserted**: `Filters` + `<span>2</span>` computes as `Filters2` and `Pace` + caret + `ascending` as `Paceascending`, so both need an explicit `{' '}`, which costs the layout nothing because a whitespace-only text node in a flex container is not rendered.

A row that set a record carries a PR badge beside the treadmill one, both `components/Badge.tsx`, titled with the distances from `pr_distance_keys`, because one real run set a 1k, a 1mi and a 3k record at once and a bare "PR" would hide that.
A run whose `surface` is `track` carries a Track badge, plain text here because the whole row is a link; the activity page explains it.

**A record from a track run at the watch's own distance says `Track, watch distance`**, a mark on both ladders from `is_uncorrected_track`, and the `About` explains the mark while a row on screen carries it.
Such a distance usually reads long, so the time may be too fast.
The lane can be set on the run's page, and a saved lane counts after the next recompute, so the badge names the distance and not the lane: it stays true while a saved lane waits or cannot be used.

**Records** is the ladder and the chart behind each of its rows: the athlete's best time at every extracted distance, and, where a distance is open, every effort at it over time.
It was two pages, Records and Progression, until the maintainer chose one on 2026-12-23: the ladder says what the athlete can do at 5 km, the chart how they got there, and neither page answered both.
It is a view rather than a filter on the browser because `/activities?has_pr=true` answers "which runs set records", which is a fact about runs, while this answers "what am I capable of at 5 k", which is a fact about the athlete.

The open distance is `?distance=` (`api/recordsSearch.ts`), so a view of the 10 km is a shareable link; absent is `5k`, or the shortest distance where the ladder has no 5 km, and `none` is a reader who closed it.
A named distance, `5k` included, stays in the URL and stays open whether the ladder holds it or not, and picking a period writes the open distance there, so a year without a 5 km keeps the 5 km chart open.
`/progression?distance=10k` redirects to `/records?distance=10k#distance`, and the view scrolls that distance into sight once, when what stands above it is drawn.
Below 60rem a row opens in place under itself (`components/records/BestEfforts.tsx`), its arrow pointing down and turning when open, and the row keeps its place on the screen while the chart open above it closes.
From 60rem the chart has a card of its own beside the ladder, `5 km over time`, with the record's time, date and pace as its one line; a row far down the ladder brings that card into sight.
A URL naming a distance the ladder does not hold, never run or with no eligible effort, gets that card at both widths, since it has no row to open under, and renders the endpoint's 404 through `Absent`.
A phone shows the distances people race and folds the rest under a button that says how many and how far they reach; it opens by itself when the open distance is one of them.

A row is the distance and the time, with the pace under the time, since it is that time interpreted, and under the distance the date, the heart rate, the age grade and the track mark, each left out when the effort does not have it.
A graded record reads `Age grade 55.0%`, and the band's name once it has one, `Age grade 61.2%, local class` (`format.ageGradePercent` and `format.ageGradeBand`).
The rows are an `<ol>` of buttons with `aria-expanded`, because the order is data: this view must never re-sort by time, which is a different sequence whenever an effort spans a long pause.
The run that set a record is linked from the chart's line and from its dot, not from the row, which opens the chart.
The page states the eligibility rule in prose, after how many of the efforts count, were records and are not drawn, behind a mark named "What counts, and why" (`components/records/EffortRules.tsx`), by the open chart's title, after its run on a phone, or by the ladder's title while no distance is open: the record shown takes three times as long as the store's fastest 400 m effort, and a reader who discovers that deserves to know it is a flagged jump in the recorded distance rather than a bug.
The prose names the exception too, a jump the watch's measured speed confirms within 1%, because without it the half marathon record, a flagged effort since 2026-09-27, would contradict the sentence above it.

Above the ladder, a **Period** pill row picks the period the ladder is taken over: `All time`, the default, then each year `/api/records/seasons` holds a season best in, most recent first.
The row is `components/Pills.tsx` and scrolls sideways once the years outgrow a phone.
The choice is `?year=` in the URL (`api/recordsSearch.ts`), so the way back from a run a season best links to lands on the same year; an unknown key or a malformed year is redirected away, and a year with no season best renders `No season bests in <year>` through `Absent`.
A year's ladder is the card `Season bests <year>`, in the endpoint's order, with the same row as the all-time ladder and one more fragment before the age grade: the comparison with the year before's season best at the same distance, `1:00 faster than 2024` or `0:30 slower than 2022`, taken between the two times as `format.duration` prints them and absent when the year before holds no eligible effort there.
The row the endpoint marks `is_record` carries the activity list's accent `PR` badge beside its label.
The chart keeps the full history while a year is shown, since a season best is read against the years around it.
The `About` gains a paragraph saying what a season best is while a year is shown.
A failed `/api/records/seasons` is an alert above the all-time ladder, which still renders without the pill row, whatever `?year=` holds.

**Routes, best pace** (`components/records/BestRoutes.tsx`) lists every route from `/api/routes` in the endpoint's order, most runs first and then by name, five in sight and the rest behind a button that counts them; there is no card when the store has none.
A row is the route's name, with the record pace from `record_speed_mps` as its value and, under the name, the record's date in the record run's own wall clock (`record_utc_offset_s`) and the run count; the whole row links to `/routes/$routeId`.
A route whose every run is ineligible has no record, so its value is the no-value glyph and it has no date.
The card is drawn whether or not the ladder has rows, because a route record needs no best effort at a standard distance, and a failed `/api/routes` is an alert in its place rather than the page's own failure.

The last paragraph of the page's `About`, from `components/ageGradeCopy.ageGradeBasis` over `GET /api/athlete`, says what the grades were read against and where the sex and birth date came from, names the bands as a convention, or says which of the two is missing and gives the `activity-analysis athlete` command; `docs/reference/math/age-grading.md` has the arithmetic.

**Trends** is the reason the project exists: heart rate and cadence at three fixed reference paces per run over the period the reader picks, so a change in fitness is separable from how fast the athlete happened to run that day.
Every chart on it but the training load's and the population curves' is `charts/TrendChart.tsx`, a uPlot line chart on a shared calendar axis, and every plotted or headlined number on it is a stored column from `activity_efficiency`, `fitness_series`, Garmin's VO2max tables or the training load tables - the view converts units, dates each point and filters, and computes nothing it draws (see "The frontend never recomputes a metric" below).
One exception is the change under the heart rate headline, the difference of two stored values; see "Each headline stat is `latestWith`" below.
The other is the explanatory prose, whose figures describe the viewer's own history and are computed from the same two payloads by `charts/trendsFindings.ts`; see "The copy states the viewer's own figures" below.
**Its cards stand on three tabs, Fitness, Race times and Load**, the maintainer's choice of 2026-12 over one long page, and `views/Trends.tsx` is only the title, the period, the tabs and the open tab; the cards are in `components/trends/`.
The tab is in the address as `tab`, `race-times` or `load`, and Fitness is the bare `/trends`, so `/trends#decoupling` and every older `?period=` link still open what they did.
`TrendsTabs` is the Plan's tab bar: links in a `<nav>` named `Trends pages`, the current one `aria-current="page"`, with the period carried from tab to tab and the hash dropped, since it names a card of another tab.
`api/trendsSearch.ts`'s `TrendsRouteSearch` leaves `tab` out of the route's declared search, because the router merges every route's search into one type and the Plan's `tab` holds other names; the view reads it through `TrendsSearch`.
A tab asks only for what it draws, except `/api/trends` and `/api/fitness`, which the period picker reads its years from on all three.
The three reference paces are read from the payload's `references` block and formatted with `format.pace`, never pinned in the component: they are whole-history quantities that drift as history grows, and a label written here would go stale on the first recompute after a new run.
**A period picker beside the page title scopes every chart on the three tabs**, the same `components/PeriodPicker.tsx` `/distributions` uses: all time, the last or previous 12 months, one option per year holding a run, or a custom range.
Its default is the last 12 months, counted back from the viewer's own date by `api/period.ts`'s `periodRange`, so "Last 12 months" names the same days on both pages; all time is written out as `period=all`, and a bare `/trends` needs no redirect, so the activity page's `/trends#decoupling` link keeps its hash.
`api/trendsSearch.ts` validates the URL, and its route redirect carries the hash across when it does strip a malformed search.
The window is a viewport, not a filter on a mean's inputs: every smoothed value inside it is the stored trailing mean over the whole history, runs before the window included, and the window is one contiguous span, so the chord fault the effort filter has to avoid cannot arise and the window may scope the VO2max and decoupling charts too.
The headline stats, the race predictions and the copy's findings still read the whole history, because each is the latest stored value or a fact about the history; the one exception is the heart rate chart's late-start note, computed over the window because it explains where that chart's drawn line begins.
Garmin's line carries the value the watch held at the window's start, its last update before the window, as one point on the window's first day, so the line runs from the start of the window and a run before the first update inside it still reads Garmin's value.
A line marks its latest point only when the window reaches that line's own latest stored point, the one the headline stat names, so a window ending between the last run in the decoupling population and a later short run still marks the decoupling chart; an empty window names the period in its absent reason rather than the history.
`Trends.test.tsx` opens on `?period=all` and tests the default against a pinned clock, and `tests/phase4.spec.ts` and `tests/smoke.spec.ts` visit `/trends?period=all`, because the fixtures are dated and a default counted back from the day the suite runs would empty their charts a year after those dates.
**The three series are drawn as an envelope: the median as the subject, the outer two as the band around it.**
Three near-identical absolute series on one axis cannot be separated and it is not a drawing problem - measured on the store, the swing along them is 8.7 times the span between them (4.9 for cadence), so they braid at any honest scale.
What makes the envelope faithful rather than lossy is that **the three are ordered at essentially every instant** - slow at or below median at or below fast, 224 of 227 smoothed instants for heart rate and 227 of 227 for cadence on 2026-10-16 - so they never cross and the band contains the middle series by construction. A set of series that did cross may not use it; `TrendSeries.edge` says so.
It is a rendering of stored data and not a computed metric: the fill's two boundaries are the two stored columns, drawn by hand in a `drawAxes` hook for the reason given below.
**The edges are not stroked at all**: the band is the mark and its boundaries are where the fill stops.
Stroking them faintly as well was tried and was the worst of both - faint enough not to compete reads as an artefact, strong enough to read rebuilds the braid.
It also settles a prominence inversion by construction: the ramp runs light to dark slow to fast, so the darkest stroke used to be the *fast* edge while the headline quotes the median. The subject stays on `--pace-2`, its own step, and is now the only stroke on the plot.
Two mechanics are worth knowing before touching this. **uPlot needs both edges to build paths** - it clips the band against the lower series' own path, so `paths: () => null` silently draws no band at all; `width: 0` keeps the geometry and draws no stroke.
And **uPlot's own `bands` may not be used**, because it fills while drawing the *upper* edge, which lands after the middle series and paints over the one line the chart is about. The envelope is drawn by hand in a `drawAxes` hook, which fires after the grid and before the series - over the furniture because it is data, under the subject because it is that subject's context.
The three weights are ordered by measurement, as deviation from `--page`: gridline 176, band 227, subject 453. A declared data series fainter than the furniture crossing it was the fault this corrected, at 95.
`tests/phase4.spec.ts`'s one-width test reads every key on the Fitness tab, so the claim that weight never encodes an ordering is tested on every line there.
The heart rate and cadence charts share one key, `charts/TrendLegend.tsx`: the outer two as one band named by the two paces that bound it, the median as `42-day mean`, since the card's title names its pace, and the scatter as `Each run`.
**That one width is 1.8 CSS px, because the envelope leaves one stroked line per pace chart.**
It was cut to 1.2 while the three reference paces were three stroked lines, to buy clear air between them, and the envelope removed the problem that cut was solving, so the stroke went back to the weight that reads.
The measurement behind the cut is kept because it is why three stroked lines could not have worked at any width.
Adjacent reference-pace lines sit about a 67th of the raw scatter's whole spread apart while the heart rate chart's y scale has to cover that spread, because every mark must sit inside a labelled band, so the plot puts two neighbouring lines 7.8 device px apart at 412px.
At 1.8 px each line was 5.4 device px wide and ate nearly all of it: only 22.1% of the plot's columns showed three separate bands and 56.4% showed one fused band, which a blind critic read as a braided smear.
At 1.2 px it was 39.9% and 36.8%, and the cadence chart 62.9% and 5.0%.
Height was the obvious alternative and it was much weaker: eight extra rem of plot bought 31.1%/47.8%, less than six tenths of a millimetre off the stroke did, and cost it on every chart on the scroll.
1.0 px was the floor and was refused, because it is `RULE_WIDTH_PX` exactly and a data line may not be drawn at the weight of the grid it is read against.
So the best any stroke could do still left most of the heart rate plot showing fewer than three bands: the encoding was the fault, and the envelope replaced it.
Line weight was the old separator and it is gone - see "The reference-pace series carry their ordering in colour" in Traps.
An effort filter, one checkbox per tag the payload actually holds plus one for the untagged runs, scopes the *per-run points* on two charts - heart rate and cadence - because the heart rate fit includes `all_out` sessions that sit higher at the same speed by about 0.6 of the across-tag standard deviation and a reader must be able to see which points are which, and to take them out.
Per-run points means the raw scatter and nothing else.
It changes no plotted value on any chart on the page.
That is a statement about values rather than about pixels: the y scale is `axisScale` over every series including the scatter, so removing points can rescale the axis and redraw the same line at a different height.
The card's About keeps the two apart for that reason.
Every line on the page is a stored trailing mean - `hr_at_*_smoothed_bpm`, `cadence_at_*_smoothed_spm`, `decoupling_smoothed_pct`, `hr_vo2max_smoothed` and `vdot_smoothed` - which the analysis layer computes over the unfiltered history, so a filter applied to their inputs is not reflected in a smoothed value.
So `paceSeries` takes two item lists: the three smoothed lines are built from the unfiltered activities and only the scatter from the filtered ones.
The decoupling chart carries no per-run points at all and is built from the unfiltered items entirely.
The VO2max chart does carry one - `Heart rate based, per run`, the raw `hr_vo2max` its own lede advertises as drawn faintly beneath so the smoothing never hides its inputs - and is outside the filter's scope all the same, because its two plotted series are smoothed over a trailing calendar window and a filter applied to their inputs would not be reflected in a smoothed value.
Its points also come from `/api/fitness`, which carries no effort tag for the filter to key on.
**Do not write that the VO2max chart has no per-run points.** It has exactly the kind of scatter the filter was built for, and the exemption rests on the smoothing rather than on their absence.
Those points are also left out of the chart's y axis, through `TrendSeries.ignoredByScale`, at the maintainer's request of 2026-11-14: measured on the real store that day over the last 12 months, an axis covering them spanned 1.51 times the lines' own range, and 28 of the 102 points fall outside the lines' axis.
A point beyond the axis is not drawn, never clamped to the edge, where it would show a value it does not have; the hover readout still reads it, and the section's About copy says the axis is fitted to the lines.
**Filtering a trailing mean deletes samples of it rather than filtering it**, which is the rule behind all three.
`alignSeries` takes x from the union of the series it is handed, so a run the reader unticked leaves the axis and uPlot draws a straight chord over it: a stretch of consecutive unticked runs would be redrawn at values the analysis layer never computed, which is the claim the note makes and the one that has to hold.
**`alignSeries` then trims that axis to the first and last instant at which any series has a value**, and only the leading and trailing runs of all-null instants, never an interior one - an interior all-null instant is a run that produced no fit, and dropping it would join its neighbours with a straight segment through a value nobody measured.
So the trim can never remove a drawn value; by construction it only removes instants at which nothing is drawn.
It earns its keep on the heart rate chart when the oldest fitted runs have no heart rate fit, as about a quarter of them, which recorded no heart rate, had none on the history it was developed against: untrimmed, **35.0% of that plot's width held no ink of any kind and its first ink fell 30.1% of the way across**, under a `2024` tick naming a year the chart never reached. Trimmed it is 6.2% and 1.4%.
The cadence chart is the control that shows this is the data rather than the drawing: cadence was recorded on every one of those runs, and its plot measured 0.0% blank either way.
The split gives the lines and the scatter different x positions, which `alignSeries` supports - at an instant the scatter no longer carries, its y is undefined, its cursor dot stays pinned to that instant through `TrendChart`'s `cursor.dataIdx` override, and the hover readout shows `NO_VALUE` there rather than a neighbour's value - and the readout's effort tag comes from the lines, so it still names the run at that date whether or not its point is shown.
`Trends.test.tsx` asserts the three line series are identical across a tick while the scatter loses points, and that the decoupling series is identical too.
One consequence worth knowing: unticking every tag no longer empties a pace chart, because its lines are the whole history, so neither chart's absent reason may blame a selection.
The card's About says both halves of that, which points the boxes remove and that no line changes.
The Fitness tab's order is a decision, with `Trends.test.tsx` asserting it: heart rate and cadence at the same pace first, the maintainer's choice, then VO2max beside Garmin's number against others of the same age, then aerobic decoupling.
Race times holds the race predictions and then the scorecard that judges them, and Load the training load beside the heart-rate mix.
**Heart rate and cadence are one card, `SamePaceCard`**, because they are one fit read on its two channels: two figures, one key, two charts side by side on a desktop and under each other on a phone, and one row of check boxes.
The effort filter sits under the two charts it scopes, a `<fieldset>` whose name, `Efforts drawn as dots`, is for a screen reader only.
Each tag is a `components/Checkbox.tsx`, the app's one check box, because the group is pick-several: any number of tags may be on, all of them at rest.
The VO2max card draws both smoothed estimates with the raw per-run heart rate points faintly beneath, and says first behind its mark that the level is a model output - see "The VO2max chart's caveat" in Traps - and that VDOT averages easy runs in, so it is not a race estimate.
When `/api/fitness` carries a non-empty `device` list, the chart adds a line labelled `Garmin (watch)`, the readout row adds a third stat, `Garmin`, showing the latest day's whole number with the detail `as the watch shows it`, and the About gains a paragraph comparing both estimates with Garmin's, over the viewer's own runs.
The line's `paletteSlot` is set to 3 explicitly, because its position after the per-run scatter would otherwise default it to slot 4.
Each Garmin point sits at the start of its calendar day, through `format.calendarDayOfDate`, since a day carries no instant and no offset.
The series sets `holdsLastForReadout`, so hovering a run reads Garmin's value as of that day, its last update at or before it, beside the two estimates.
The two 42-day means set it too: Garmin's days rarely fall on a run's instant, so hovering one would otherwise read both estimates as missing while their lines run straight through it.
The raw per-run points do not, because each is one run's value rather than a level.
Its days almost never share an instant with a run, so `trendChartMath.alignSeries` leaves a series undefined at an instant it has no point at, which uPlot draws through, and keeps null only for a point of its own with no value, which breaks the line; with a null for every missing instant, the first render drew all three lines as dashes.
With an empty `device` there is no line and no third stat, and with neither estimate there is no card whatever `device` holds, because Garmin's line alone is not this project's VO2max.
Beside it, `components/trends/PopulationsCard.tsx` draws Garmin's VO2max against each population `/api/fitness` names, on a card titled by the question, `Garmin's 50 against others your age`; its About says the sex and age the reading was placed at.
There is no such card without a Garmin reading.
The maintainer asked for a chart in place of the list of three percentiles with long captions it replaced, on his standing rule that text a good graph can say is drawn.
`charts/PopulationCurves.tsx` is plain SVG: VO2max across, the percentile up, each population's band drawn as its cumulative curve, and Garmin's latest reading as one ink line, labelled with the whole number the watch shows, crossing all of them.
Where the line meets a curve is a dot in that population's colour labelled with the served percentile, `30th` or `over 90th`, so one reading being four percentiles is the picture rather than a sentence; a reading past a band's table is a hollow dot at the reported bound, off the end of the curve, labelled with the bound as the table holds it, `over 90th` or `over 97.5th` (`format.percentileBound`), since rounding NHANES' 97.5th would name a 98th it does not have.
The curves come from `/api/fitness/populations`' `bands` through `charts/populationCurvesMath.bandCurve`, which only draws: the dots and every printed percentile are the stored ones from `latest_device_percentiles` (`components/vo2maxPopulationsMath.latestPlacements`), and `docs/reference/math/vo2max-percentiles.md`, "Drawing the curves", has why a curve still passes through its dot.
The labels sit up and left of their dots, the side every rising curve leaves clear, and `spreadLabels` pushes crowded ones apart with a leader back to the dot.
The key above the chart names each population; hovering or focusing a key entry, or hovering a curve, mutes the others and raises a readout with who was tested, the band compared with and its size, placed by `readoutPlacement` in the plot's empty top left, else its top right, else under the plot on a phone, so it never covers a dot.
A visually hidden table, captioned `VO2max against published populations`, carries what the list used to say for a screen reader: each population, who was tested, the test, the band and `format.percentileLabel`.
A chart of the percentiles over time stood under it until 2026-12 and is gone, since it repeated the shape of Garmin's line in the VO2max chart.
Why the populations disagree is in the card's About: who was tested, how, and Garmin's own error.
It names no tier and no rating, because the populations disagree by more than a tier is wide; without a known sex or birth date it says how to give them, in text, with no chart, and at an age no population covers there is no card.
`docs/reference/math/vo2max-percentiles.md` derives the percentiles.
`TrendChart`'s `height` prop is a class on the container, whose measured height `options.height` takes, so the two move together, which they must - see the unbounded-growth trap below.
A trend chart is `--chart-tall` unless it says otherwise: `normal` for decoupling, `tall-on-desktop` for cadence, which stands beside heart rate on a desktop and under it on a phone, and `hero-on-desktop` for the predicted time beside its long table.
The decoupling card names its *population* first behind its mark - it is the only series on the page sampled on a population of its own, so a null there means "not defined" rather than "not recorded" - and then the reading of the level, the median over the population and over its runs of an hour or more; the headline stat gives the current value and says which side of the 5% line it is on.
The same paragraph counts the long easy or steady runs of the period that the mean leaves out for their hills, halves that differ by more than 15 m/km in slope (`trendsFindings.decouplingLeftOut`), and the text after it says why; it is absent when there are none.
The cadence slope has no card: it is the last part of the same-pace card's About, `What this measures, and the cadence slope`, which states its finding as a measurement over the viewer's own history, not a metric: the ordinary least squares trend over time in each run's shrunk slope, as a multiple of its own standard error, read at the one decimal the page prints as not distinguishable from zero under 2 and as rising or falling at or above it.
When every run carries the shared slope exactly, because `cadence_slope_tau` was floored at zero, the series is constant, no trend can be fitted, and the text says that every run takes the shared slope.
It is never labelled an improvement in either direction, because a lower slope describes running style rather than fitness.
**It has no chart, deliberately.**
A chart of a quantity that does not trend, in a unit as abstract as steps per minute per metre per second, is what the maintainer read as not making sense on 2026-09-12; the readable form is the cadence-at-reference-paces chart in the same card, whose level the explanation reads the same way, as the trend in each run's raw `cadence_at_median_spm` against its own standard error.
The two shared slopes, cadence's and heart rate's, are stated beside it.
`docs/reference/math/efficiency.md`'s "The cadence slope as its own metric" defines the test; the figures it records are the maintainer's store, and the view never quotes them.

**The copy states the viewer's own figures, or none.**
The page is read by any runner whose history it draws, so a figure measured on the maintainer's store is false for everyone else, and every figure in the prose is computed from `/api/trends` and `/api/fitness` by `charts/trendsFindings.ts`.
Each function there answers one sentence's question and returns null when the payload cannot carry the claim, and the view then drops the sentence or keeps only the part that holds on any history:

| Sentence | What it computes | Shown when |
| --- | --- | --- |
| Heart rate About, the late start | fitted runs with no raw `hr_at_*_bpm`, and how many precede the first that has one | at least one run without comes before the first with one; the sentence says they have too little heart rate that read right to fit, since a null does not tell a run that recorded none from one whose heart rate was mostly left out as wrong |
| Heart rate About, the raw step | median run-to-run step of `hr_at_median_bpm` over the median `hr_at_fast_bpm - hr_at_slow_bpm` | 10 runs with heart rate and a step larger than the gap at one decimal |
| VO2max About, the offset to VDOT | median of `hr_vo2max_smoothed / vdot_smoothed` and that ratio's sample standard deviation | 10 runs carrying both |
| VO2max About, against Garmin | each run paired with Garmin's value for its local day or the latest day before it; mean percentage offset of each smoothed estimate, and Pearson's r for the heart rate one | 10 pairs per estimate, 20 for r |
| Decoupling About, by session | median `decoupling_pct` of `all_out` and of `easy` runs, and how far apart | 10 runs per tag |
| Decoupling About, the level | median `decoupling_pct` over `is_aerobic_long_run` runs, and over those with `fit_seconds` of 3600 or more, each against the 5% line at one decimal | 10 runs per median |
| Cadence slope finding | OLS trend over time in `cadence_slope_shrunk_spm_per_mps`, as a multiple of its standard error | 20 runs, else a sentence naming the minimum; a sentence of its own when every run has the same slope |
| Cadence slope About, the level | the same trend in `cadence_at_median_spm` | 20 runs, not all at one value |

Each threshold is a named constant in the module with its one-line reason, and each verdict is decided on the figure as printed, so the number a sentence shows never contradicts its verdict.
Two claims the copy used to make are gone rather than computed: the 5 km time the heart rate estimate's level implies, which needs the VDOT tables the backend owns, and the seasonal swing in the gap to Garmin, which `vo2max.md` rests on one winter and leaves unexplained.
A trend is fitted on the raw per-run column rather than its smoothed twin, because a trailing mean's neighbours share most of their runs and its residuals are nothing like independent.
None of these is a metric the analysis layer owns: each is a summary of stored columns for one sentence, the line through stored values that `efficiency.md` assigns to the frontend, and none is plotted or headlined.
`Trends.test.tsx` asserts each sentence from synthetic payloads, and its absence when the payload is too thin.
Race predictions are a table, one row per distance from 1 km up, with the chosen distance's chart beside it on a desktop and under it on a phone, and there is no card when `items` is empty.
A desktop shows every row; a phone shows 5 km, 10 km, half marathon and marathon and folds the rest under a button that names them, open when the chosen distance is among them.
**A row is how a distance is chosen**: its name is a button with `aria-pressed`, whose target covers the row, so the page has no second list of the same distances.
Each row has two columns, `Race day` and `Ordinary runs`, both inverted to a time at the distance by the API.
Race day is `race_day`'s time, with its range where there is one and `no range yet` where there is not; the pace under the distance's name is the race-day time's.
**What the numbers rest on is first behind the card's mark** (`components/trends/RaceDayRules.tsx`): up to 10 km the best run of the last 90 days, with its date and a link, that above 10 km it is the best-efforts trend, how many past races fell within the range or, when there are too few, how many a range takes, and, for a track run at the watch's own distance, that its time may be too fast.
Under the table and chart, in the open, a line says when the last 90 days hold no best run (`raceDayShortfall`).
`components/RaceDayNote.tsx` says the same of one distance, behind the Plan trajectory's `What this measures`.
Behind the section's mark a definition list explains the race-day number and the two series, every claim in it sourced from that document: what each reads, how it is smoothed, and where it goes wrong.
Two names in a table with nothing saying why they disagree is what a review read as unexplained, and a figure or a claim in that list which the document does not carry is a defect rather than a simplification.
An empty `items` is the only absence: `insufficient_data` is set whenever either series has no value, so a store with best efforts but no heart-rate estimate still has every best-efforts prediction.
A partial insufficiency therefore renders the table with `reason` shown as a note under it rather than in place of it, and a column without a value renders the no-value glyph.
Treating the flag itself as an absence would have discarded predictions the analysis layer computed fine.
It is still a `<table>`, because it is one and because the row is the unit both the tests and a screen reader address it by; what went is the chrome - the border, the radius, the fill, the per-cell rules and the `min-width: 38rem` that made it scroll sideways at phone width.
Its values are sans at 700 in `--font-figures`, so a column of times lines up.
**A band may wrap and the break falls before the connector, never after it.** `format.RANGE_JOIN` makes the space after the `to` non-breaking, so a wrapped ordinary-runs band reads `h:mm:ss` over `to h:mm:ss` rather than dangling its conjunction at a line end. It is whitespace, so every whitespace-normalising matcher still sees `A to B`.
**No repository path is in the rendered copy.**
**The ordinary-runs time is set in the detail ink at medium weight**, `.secondaryValue`, with its band under it, not in the race-day column's bold ink, because it reads typical training and sits slower than race day after a breakthrough run; at the same weight it read as a second race prediction that contradicted the first.
The ordinary-runs band is its calibration's residual, which the response model refuses to leave out.

**Beside the table, the predicted time at the chosen distance over time**, from `GET /api/predictions/history`, asked for in metres.
The chosen distance is held in component state rather than the URL, defaulting to 5 km and falling back to the first listed distance when the table has no 5 km row.
It is `charts/TrendChart.tsx` with `invertY`, faster up as on Records, its ladder on whole and half minutes through `yScale`, which the view feeds from `planChartMath.timeLadder`, the trajectory's ladder.
Best efforts are the subject line in `--series-5` and ordinary runs a second line in `--series-2`, `progressionMath.PREDICTION_COLOR_VAR`, which every chart drawing the two models reads; `--series-1` would be the records' `--accent` red.
Each model's band is its served low and high times as the two edges of an envelope whose first edge names it with a `band`, filled at 16% of its line's colour under both lines and keyed once, `Best efforts range` and `Ordinary runs range`.
A `band` without a `colorVar` names an envelope that keeps the `--pace-band` fill: the reference paces' is keyed once by the two paces that bound it, `5:20 to 6:40/km`.
`TrendChart` pairs its edges in series order, the first two one envelope and the next two another, and draws none for an odd count; the view leaves a model's edges out when no point in the window carries both, as the best-efforts edges are null until a year of days has been scored around race-like efforts, runs that gave a threshold reading and races, so only the ordinary-runs band is drawn and keyed.
Each run is one point, on its own local day through its `utc_offset_s`, and the period picker scopes the chart like every other on the page.
A line breaks where its model has no value and where consecutive runs are more than 42 days apart, `progressionMath.breakAtGaps`, the smoothing window: past one window the straight line between two runs is not a value the series held day by day, so a segment across the gap would invent one.
The explanation says so.

**The prediction scorecard**, `components/trends/ScorecardCard.tsx`, is one row per race from `GET /api/predictions/races`, newest first: the race with its date linked, the time predicted the day before, the result, and how far off it was.
How far off is the difference of the two times as printed in percent of the prediction, with `slower` or `faster` under it (`raceScorecardMath.offByLabel`), since races differ in length.
A race above 10 km says `from the trend`, one with nothing before it `No prediction`, and one without a result says so across the row and asks for an official distance, or, where `has_much_faster_part`, says a part of the run is much faster than the whole and asks for an official distance if the whole run was the race; with no race marked the card says how to mark one.
A phone shows the newest four races and a desktop eight, in two tables side by side, and the rest fold under a line that counts them.

**Training load** heads the Load tab, beside the heart-rate mix, from `GET /api/training-load` over the period picker's dates.
The period's `to` is exclusive and the endpoint's is inclusive, so the view sends `period.inclusiveLastDay` of it; all time sends neither date.
It sends `runs=false` too, since it draws only the two series and the runs' histograms are most of the body.
Three figures head it, Fitness (CTL), Fatigue (ATL) and Form, the stored values of the period's last measured day (`trainingLoadMath.latestMeasuredDay`), each naming that day: a day after the last loaded session assumes no training, so its fatigue may be too low, and it never heads the card.
The figures are per day, the model's own unit, where the lines are weekly means times seven, and each figure's detail and the key, `Fitness (CTL) × 7`, say so.
The chart is `charts/TrainingLoadChart.tsx`, one uPlot instance with two panels on one date axis, so a pointer reads both.
The upper panel draws weekly `trimp` as bars in `--series-1` at half strength, so the lines crossing them stay legible, with `VolumeBars`' geometry and path (`charts/barPath.ts`).
A bar is the whole week's load: the runs' part stands under the other cardio's, `trimp` less `trimp_running`, in `--other-cardio`, the colour the calendar draws other sports in, with a gap between them, and the readout gives the week's TRIMP and how much of it is other cardio.
Over the bars run `ctl_mean` and `atl_mean` times seven in `--series-2` and `--series-3`, on the bars' own ladder: per day times seven, fitness reads as the weekly load the athlete is used to and fatigue as the weekly load of late.
A line of the last 7 days' distance crossed the plot until 2026-12 and is gone, with its ladder on the left: the Overview draws the weekly distance.
The lower panel is a short one for `form_mean` in `--series-5`, with a zero line in `--ink-dim`, since form goes negative and does not fit the bars' scale.
A week sits at its Thursday's middle, and the measured and decayed series share one x (`trainingLoadMath.loadPlot`).
The TRIMP ladder is `volumeScale`'s three rungs from zero, on the right as every chart has its scale (`trainingLoadMath.loadScales`).
The plot starts at the card's text edge, so a month whose centred label would be cut by that edge is left unlabelled (`trainingLoadMath.loadAxisSplits`); the heart-rate mix does the same.
The form ladder and the panel's caption are drawn by hand in the right column, since uPlot has one axis column a side.
The readout names the week under the pointer, `so far` for a short week that holds today and with its days for any other short week, the first, or the last session's when a series served without decay ends before today.
Over a day whose week is not served, as before a period's first Monday, it names the day and gives that day's stored figures.
The view passes today in, so a custom period that ends mid-week does not read its last week as in progress.

**The days after the last loaded session are drawn apart from the measured ones.**
The endpoint serves them `decayed`, the last stored day carried with no training through today, and a week holding one with `decayed_days`.
`trainingLoadMath.loadPlot` splits fitness, fatigue and form at the last measured week into a measured series and a decayed one that starts from that last measured point, so the two join; the bars are the loaded TRIMP either way and are not split.
The decayed series are dashed in their measured line's colour, drawn over a band in `--grid` from the day after `measured_through` to the plot's right edge (`trainingLoadMath.decayStart`), and the key adds `Nothing loaded, assumes no training`.
The readout over a decayed week adds `Assumes no training after <day>`.
Above the chart, whenever the payload's `decay_warning` is not null, a note in the open names the last loaded session's day and says that the shaded days assume no training, so fatigue is too low if a session is missing; the explanation behind the mark says how the decay is made.
When the period holds a load that is partly estimated, because the watch read the start of a run wrong, the card's mark opens on the estimated share of the period's TRIMP, from the weeks' `trimp_estimated` (`hrMisreadingMath.estimatedLoadShare`).
The Plan view asks with `decay=false`, since its fitness chart sets measured weeks against expected ones and a decayed week is not measured.
With no week or day carrying TRIMP the tab holds no card and one notice, which says `No run or other cardio has a heart rate and a resting and maximum heart rate to weigh it by yet.`, or `No run or other cardio in this period has a heart rate and a resting and maximum heart rate to weigh it by.` for a period, since sessions with heart rate but no rest or max to weigh by give no TRIMP either.

**The heart-rate mix is a card of its own**, from the same payload's `weeks[].zone_minutes`, so it costs no request and follows the period picker.
It is `charts/ZoneMixChart.tsx`, one uPlot panel of stacked weekly bars, zones 1-2, 3 and 4-5 bottom up in `--zone-1`, `--zone-3` and `--zone-5`, the grouping and colours of the Plan view's heart-rate mix, which `charts/zoneMixMath.zoneBands` shares with `planLoadMath.weeklyZoneMix`.
It stands on the load chart's date axis, `trainingLoadMath.loadXRange` with each week at its Thursday's middle, and leaves a label column as wide as the load chart's, so on a phone, where the cards stand in one column, a week's stack sits under its TRIMP bar.
The bars take the load chart's geometry, but never narrower than a CSS pixel or their slot, so the whole history still shows on a phone; the bands are parted by a 1 px gap and the top band is rounded.
Its ladder is `volumeScale`'s three rungs from zero, in bare numbers (`zoneMixMath.zoneMixScale`), and the key ends on their unit, `Minutes a week`.
A week whose `zone_minutes` is null, sessions without heart rate or before the first threshold estimate, draws no stack, and its readout says `No estimated zones: no heart rate, or before the first threshold estimate` rather than reading it as a rest week.
The readout gives a week's minutes and whole-percent share in each band, top band first, and its minutes in all; the chart's accessible name adds the period's minutes and the share in each band.
**It shows the mix and nothing else**: no target band, no polarisation ratio, no label calling a week too hard or too easy, since the training rules are checked when the plan is written, `docs/reference/plans.md`.
With no week carrying zone minutes there is no card.
The Training load card's `What this measures` gives fitness and fatigue their Swedish names, kondition and trötthet, says the weekly means remove the sawtooth three runs a week puts in the daily fatigue and form, and that TRIMP measures the heart and distance the legs.
It does not claim the weekly form holds one side of zero: on a real history it changes sign several times in a few months.

**The athlete's logged niggles and injuries are marked on the chart.**
Trends asks `GET /api/athlete-log` over the same dates as the load and hands the chart only the entries inside its x range (`athleteLogMarks.entriesWithin` over `trainingLoadMath.loadXRange`), since the all-time load starts at the first loaded session's day and an entry before it would get a key item and no mark.
The chart draws without them while they load or if the request fails; a failure is an alert under the chart.
Until both requests answer, the card holds the room of the marks' key entries, so it does not grow when they arrive; the room is given up when there is no entry.
Each day holding an entry gets a rule through both panels and a disc at the top, under the lines (`charts/athleteLogMarks.ts` places them).
Several entries on one day share one mark, which takes the most severe status among them: an injury is a solid disc in `--ink`, a niggle a ring in `--ink-dim`, a resolved site a ring in `--chart-rule`, the dimmest, since it closes an episode.
They are ink rather than a series colour, since a mark annotates the load rather than being another series, and fill and tone set them apart without colour.
The key adds `Injury logged`, `Niggle logged` and `Resolved logged` for the statuses the chart holds, most severe first, and the readout over a marked day lists each entry, `Left calf, injury 6/10`, with its note.
Whenever the chart holds an entry, the card's mark says that a few logged niggles are an anecdote, not a finding; the explanation also says the marks are the athlete's own and how they are logged.

**Each card answers one question**, by seven rules the maintainer settled in 2026-12: one question per card, about half a phone screen tall, at most three figures at its head, at most one sentence in sight with the rest behind the title's information mark, two cards to a row on a desktop, no card where there is nothing to show, and the same height while loading as loaded.
A card with nothing to show is left out unless its message tells the reader what to do to get the figures, such as tagging a race or giving a birth date and sex, and a tab left with no card says why once, in a notice on the page's ground.
The same holds for half of the same-pace card: a channel no run has a fit in has neither its figure nor its chart.
The notes that are only sometimes there stand last in their card and hold no room, so nothing above them moves when they come and no gap is left without them: under the predictions' table and chart, what is missing for race day and the reason for a missing column, both in full when both apply.
The same-pace card keeps the two lines of the 12-week comparison when there is none (`room.detail` in `components/Stat.tsx`), and on a phone two rows of effort check boxes however few efforts there are.
Other room is held only while loading and given up when the answer has nothing for it, since it would stand empty above or under the chart: the decay warning's lines over the training load chart, and in its key the `Nothing loaded, assumes no training` entry and the logged marks' entries.
A card whose answer leaves it only a message shrinks to the message, and the prediction scorecard, the last card on its tab, takes the height of the races it lists.
A warning is not counted against the sentence and is never hidden.
The mark is `components/About.tsx`, the one every view puts its explanations behind; "The shared primitives" below has it.
**What may not go behind the mark is anything about this athlete's data being missing, old or not loaded**: the decay warning, no best run for race day, and why a prediction is absent stay in the open.
The maintainer chose on 2026-12-25 to put behind the mark, on the Race times and Load tabs, what a race-day time rests on, how many past races a range takes, that a best run on a track may be too fast, the logged marks' caveat and the estimated share of the load.
What a number means, how far to trust it and which runs it covers go behind the mark, also where they are a caveat: the maintainer chose on 2026-12-25 to put the VO2max caveats and the decoupling population there.
**A caveat is one line at the subtitle's size and grey, on the card's text edge.**
It was a `--panel` card with a bold lead-in, which measured as heavy as the title and the table it qualified, and its padding made it the one block of text off the edge every other line starts at.
Where a caveat stays in the open, its claim stays and its evidence goes behind the mark.
Each headline stat is `latestWith`, the most recent stored row carrying that column, ordered by the UTC instant rather than by array position because nothing in the payload's contract promises an order.
That helper is selection, never arithmetic.
The change under the heart rate headline, `-3 bpm vs 12 weeks before, lower is fitter`, is subtracted beside it instead: the difference of two stored readings in the whole beats shown, picked by the Plan's `aerobicFitnessMath.aerobicFitness` so the two pages cannot disagree, and left out when there is no reading to compare with.
The same-pace card states each channel at the median reference alone, because the three series are too close to report as three numbers: the median gap between the fast and slow smoothed series on one run is a small fraction of the heart rate itself, which `docs/reference/math/efficiency.md` measures, and three near-identical numbers under three different labels read as noise rather than as three findings.
The other two paces are named in the chart's key, where they label lines rather than claim to be different readings.
Its stat groups are `StatGroup`'s larger size, `size="lg"`; a figure keeps the icon the rest of the app gives its quantity, heart rate's and cadence's.

`TrendChart` is registered exactly the way `charts/VolumeBars.tsx` registers the Overview's bars, so the two screens are one chart language: zero horizontal uPlot padding so the plot's left edge is the chart element's left edge is the card's text edge, the ladder on `side: 1` with `align: 2`, `alignTo: 2` and `gap: 0` so its labels' right edges stack on the card's right one, horizontal rules only in `--chart-rule`, and no tick marks, axis borders or axis titles anywhere.
The unit rides on every rung instead - `150 bpm`, the way the reference's own `40 km / 20 km / 0 km` does - which is what let the rotated `bpm` and `Date` titles go; `TrendChart.test.tsx` asserts the title is *absent* rather than merely unasserted.
A date label is centred on its tick, so a first tick near the plot's left edge would lose the front of its label; that label starts at the edge instead, drawn by a `drawAxes` hook while the axis returns null for it, and is left out when it would run into the second (`trendChartMath.firstDateLabelPlacement`).
**The y bounds are the y ticks**, solved together in `trendChartMath.axisScale`, and that is a bug fix rather than a tidy-up.
The version before it returned a *range* - the data's band padded a tenth either side - and left the ticks to uPlot, which places nice increments **inside** a range: covering a range and fitting inside one are different questions and the two answers diverged.
Measured on the heart rate chart, 159 device px of data sat below the lowest labelled rule with no rule and no label beneath it, while the topmost rule floated 20 px above the highest mark naming a value nothing reached.
`axisScale` floors the minimum to a whole increment and ceils the maximum to one, so every mark is inside a labelled band and a rule is drawn at both ends by construction; `axisRange` then adds a 6% overhang **to the scale only, never to the ticks**, so an extreme mark is not half-clipped by the canvas edge.
**The outermost labels therefore name values the data does not reach, and that is the trade rather than a fault** - two reviewers have now read it as one, so it is written at `axisScale` with the instruction not to "fix" it by cropping the ladder to the data. Containment and every-label-reached are mutually exclusive unless the data lands on round numbers, and containment is the more important property: a mark outside its own axis is a chart lying about its data, where a label one increment clear of the extreme is a chart being careful.
What *is* a fault, and a different one, is an increment so coarse that the outer labels sit far from the data rather than one step from it; the answer to that is more intervals, not a tighter crop.
`trendChartMath.test.ts` runs every case through a `covers()` helper so no case can forget the invariant, and `tests/smoke.spec.ts`'s "a trend chart labels a band that contains every mark it draws" is the end-to-end statement of it, read off the canvas rather than off the source that produced it.
The x axis has the matching problem and `paddedDayRange` the matching fix: the pad is solved from the plot's own width because the clearance is a pixel measurement, and a fraction that clears a 10 px mark on a 308 px phone plot leaves ten times the dead space on a 920 px desktop one.
**A chart whose raw inputs would set an axis far wider than its subject needs splits into two bands.**
A `faint` scatter is the per-run input to the line above it, and drawing both against one scale is what shows that the line is the mean of those points - so the split has to buy more than it costs, and `TrendChart` takes it only when the combined extent is at least twice the subject's own.
Measured on the real store over the whole history, that is the heart rate chart alone: its combined extent is 3.08 times the span of its three smoothed series, where cadence is 1.29x and VO2max 1.37x; over a shorter period cadence can split too.
Left unsplit, the heart rate chart gave its three named series **24.9% of the plot**, with adjacent series resolving to under a pixel of clear air; split it is 53.6% at 2.1 times the pixels per bpm, and the clear air between lines goes from 3 to 9 device px.
`trendChartMath.bandRange` is how a band is placed: uPlot maps a scale across the whole plot box, so confining a series to part of it means widening its scale past its data by exactly the right amount.
**The widening never reaches a label** - `splits` still returns the band's own ticks, so every rule drawn and every number written belongs to the band's own ladder, and every mark still sits inside a labelled band, now its own one.
The strip's ladder is drawn by hand in a `drawAxes` hook rather than `draw`, because `drawAxes` fires before the series and a rule painted after them would sit on top of the marks it exists to measure.
**The strip is a chart, not a decoration**: the two bands are fractions of the chart's own height (`SUBJECT_BAND` in `TrendChart.tsx`), so a chart that gains or loses its strip with the period keeps its height.
It carries its own caption - the name of the series in it, read off that series' own label so the two cannot drift - and its ladder is **ticks at the right edge rather than full-width rules**.
That is deliberate and it is the answer to "the main plot has no x axis": the two bands share one date axis at the foot of the stack, and a shared axis only reads as shared if the pair reads as one object.
The gap between them cannot be closed to achieve that - it has to stay wider than a subject rung or the two ladders merge - so what went instead is the strip's claim to be a plot in its own right. A full-width rule per rung is a grid, and a grid is what a separate chart has; a tick beside its own number is a scale on an annex, and the subject band now owns the only grid on the canvas.
Duplicating the dates under the main plot is the alternative and is rejected: four labels repeated 128 px apart is redundant ink, and hiding uPlot's axis to draw one *between* the bands puts a time axis in the middle of a stack.
The first attempt gave it 27 px and a two-rung ladder of 100 and 200 with every mark between the two, and a critic read it as "not a chart yet", correctly.
On the heart rate chart, narrowing the axis and letting the scatter fall outside it is not available and must not be tried; neither is dropping the scatter, because `Trends.test.tsx` pins it into the same chart call and the effort filter's only visible effect is scoping those points.
The VO2max chart's per-run points are the one series allowed outside the axis, by `ignoredByScale`, for the reason given under Trends; such a series takes no part in deciding the split either.
A series may opt into `markLatest`, which draws its most recent observation as a solid dot inside a translucent halo - the reference's own current-week mark - so the headline stat and the chart are one statement rather than two.
It is opt-in for the reason `VolumeBars` refuses the same mark: a component handed an arbitrary series cannot know its last point is *current* rather than merely last.
**The halo is a knockout before it is a tint.** At 22% over a `--chart-rule` at 1.83:1 the composite is 78% rule, and a rule ran through the one mark the headline names at 66 of 70 pixels of pure rule colour; filling the disc with the page's own colour first stops the rule at the marker's edge.
Measured after, on the one chart whose rule actually crosses its marker - the heart rate chart, marker centre 8.9 device px from the nearest rule against a 33 px knockout radius - 0 of the 67 pixels along that rule inside the marker's width are rule colour, against 26 of 67 on the same rule elsewhere, and 247 pace-line pixels survive on that rule row, so the grid sits behind the data rather than over it.

**The chart a distance opens** is `components/records/DistanceChart.tsx`: every effort at the distance over time, records marked and joined by the running-best staircase.
The record's line over it is read from the ladder's own row rather than from the chart's points, because picking the best effort out of the items would be the frontend deciding which effort is the best.
The drawing is `charts/ProgressionScatter.tsx`, plain SVG rather than uPlot, with the fastest at the top - both are Traps below.
It takes one of two kinds.
The distance form, `points` and `distanceM`, plots elapsed time per effort, and its `kind` is optional so the call here names none; `kind: 'route'` with `runs` plots pace per run, `format.paceSecondsPerKm` over `speed_mps`, on the same axis.
Both convert to one internal point at the top of the component, so layout, paint order, staircase and readout are one path for both; only the route form draws a reverse run as a diamond of the circle's area and renders a Forward/Reverse key over the panel.
**The distance form marks no effort more than 30 s/km slower than the distance's slowest record**, eligible or not (`progressionMath.withinRecordRange`, `SLOWEST_RECORD_MARGIN_S_PER_KM`), because a ladder stretched to hold every easy run bunched the records at the top of the panel.
Such an effort still sets the date span, so the predictions and the staircase reach the newest effort, but it gets no mark and does not stretch the ladder; at a distance with no record every effort is marked.
The counts under the key, `120 efforts, 100 count, 8 were records`, still cover every effort, and a sentence after them says how many are left out.
**From 1 km up the distance form draws the two prediction lines over the efforts**, from `GET /api/predictions/history` at the progression payload's `distance_m`: best efforts in `--series-5` and ordinary runs in `--series-2` (`progressionMath.PREDICTION_COLOR_VAR`), apart from the efforts' `--series-4` and the records' `--accent`, broken at nulls and at gaps over 42 days as on Trends, and a run its neighbours do not join is a dot, as on the Plan trajectory.
The best-efforts band is a polygon under the lines in a 16% tint of `--series-5` (`progressionMath.bandRuns`, `bandPolygon`, `PREDICTION_BAND_ALPHA`), broken where the line breaks.
They are drawn only inside the efforts' own date span, which they never widen, and they widen the time ladder only, so every line and the band sit inside a labelled band.
The key under the panel names them, `Best-efforts prediction, shaded range` and `Ordinary runs`, and has no entry for them under 1 km, where no prediction is made; the route form draws none.
While the history loads the key says so in their place, and after it failed an alert under the key does.
Each point is a link whose accessible name ends in `, record` or `, not eligible: <reason>` when it is either, after the time or the pace and, on a route, the direction, because the hover readout is `aria-hidden` and the link is all a keyboard reader has.
**Its `viewBox` is the panel's own measured size, so one coordinate unit is one CSS pixel**, and it is watched with a `ResizeObserver` guarded the way `charts/UPlot.tsx` guards its own, because jsdom has none.
A fixed `viewBox` scaled to fit made every size in the file a lie: at a 412 px viewport the panel is 364 px wide, so an 800-unit box drew an 11 px axis label at 5 px, a 1 px gridline at 0.45 px and a 4-unit point radius at 1.8 px, while the same file on a desktop column drew all three half again too large.
The fallback when nothing is measured is per dimension rather than for the pair, because jsdom reports zero for both and a test that stubs one of them must not have its stubbed value thrown away with the other.
Records are painted last (`inPaintOrder` in `charts/progressionMath.ts`), because in payload order an ordinary effort from the following week covered one and there are nine records against 225 efforts - **paint order only**: `is_record` and `is_eligible` stay the analysis layer's flags and nothing re-decides either.
That also means **DOM order is not chart order**, which is a trap for anything selecting a point by position; `tests/phase4.spec.ts` takes the chart's extremes by measured x for exactly this reason.
The direction is said by `Faster` over the ladder's top tick and `Slower` under its bottom one, right-aligned in its column, `Faster` at full ink and 700 and `Slower` dim at 400, and by the accent staircase, which climbs.
Eligibility and record status are the analysis layer's flags on each point; the view hands the items to the chart verbatim and never re-decides either.
An effort that does not count is always drawn, in a distinct hollow, dashed style: for 5 km they are 70 of 225 efforts, so hiding them would misrepresent training volume, and drawing them like the others would let a jump in the recorded distance look like a record.
The check box that hid them went with the page's join, and the route view keeps its own.
That wording is shared with the API's own `ineligible_reason`, deliberately - see "The flag names no cause, and neither does the copy" in Traps.
A graded effort adds an `Age grade` row to its readout and `, age grade 55.0%` to its link's name, and `ageGradeBands` draws the age-grade bands as dashed `--ink-dim` reference lines under the marks, each labelled on the line, `Age grade 60%, local class`, where it stands clearest of the marks and the other lines (`progressionMath.placeBandLabels`): every band the efforts' times cross, and the lowest band above the best grade, which may widen the ladder (`progressionMath.ageGradeBandLines`).
A band's time is each graded effort's `standard_s` over the band's grade, held across the efforts' span and stepping at the first graded effort after a birthday.
An eligible point whose `contains_jump` is true counts only because the measured speed confirmed its distance, and its readout and accessible name say `Counted: the recorded distance jumped, but the measured speed confirms it`, the sentence `components/recordNotes.ts` exports as `CONFIRMED_JUMP_NOTE` for the activity view too; the half marathon record is the case.

**Distributions** is a histogram of the runs over one variable at a time, chosen from fifteen in a drop-down, from `/api/distributions`.
The API serves every run's values in SI and the frontend buckets them, so switching variable, period or comparison is no round trip.
The controls stand on a card of their own above the chart's: two columns on a phone, with Variable and Compare on the first row, and three at desktop width.
Every select fills its column, and every select, date and joined button is `--control-height` tall.
The treadmill box follows the periods, since both say which runs count, and fills the cell beside Period.
Half a phone's card is narrower than the longest comparisons, whose names end in an ellipsis there; the caption or the charts name the groups whole.
Every control lives in the route's search params (`api/distributionSearch.ts`), validated and redirected the way `/activities` does it, and every change navigates with `replace`.
The two period selects are `components/PeriodPicker.tsx`, and what a period means - its half-open range of local dates, its label, a custom range's two inputs - is `api/period.ts`, both shared with `/trends`.
Two rules depend on the previous search and so cannot live in the validator: changing the variable clears `bucket`, and choosing `compare=periods` from all time sets `period=last_12_months`.
`applySearchChange` holds both, and also seeds a newly chosen custom range from the period it replaces, since the validator drops a bare `period=custom` back to all time and the select would refuse the choice.
A custom range's `to` stays exclusive in the URL, the `/api/activities` convention, while the "To" input here and on Activities and the label show the last day the range includes: `to=2026-02-01` reads as `1 January 2026 to 31 January 2026`.
Here and on `/trends`, moving one date past the other moves the other along (`customBoundChange`), since the validator drops a crossed range; a date picked from the calendar does so at once, and a typed one when the field is left, because 12 typed into a month reads as 1 first.
On Activities each date changes only its own bound, and a "From" after "To" lists nothing and says that no activities matched.
Every date input is `components/DateField.tsx`, which shows its own draft and commits a whole date with a year from 1000: Chromium drops the digits typed so far when a date input's value is written, so one bound straight to the address turned 12 into 2.
It tells a pick from typing by whether a key was pressed in the field before the change, not counting the keys that open the calendar.
Half a date left in the field gives way to the date the filter holds, and on Activities every date committed is a history entry of its own.
The buckets are built from **every served run**, never the filtered set, so a filter or a comparison changes what is counted and never where the bucket edges sit.
Comparing draws two groups as an overlay, bars in `--ink` and a stepped `--accent` outline, or each calendar year or surface as a compact small multiple on one shared `yMax`, and puts every y axis in share of its own group, because groups of 139 and 185 runs would otherwise compare their sizes rather than their shapes.
The chart's card is headed with the variable's name, so the caption opens with the unit, `In km.`, and not the name again.
The caption states each group's count as `7 of 10 runs, 3 left out`, never a percentage and never dropped when nothing is missing, and the median run's value; a year's or a surface's count heads its own multiple instead.
**`compare=surface` is road, track and treadmill**, from each run's `surface`, and always shows all three: a surface with no runs in the period says `Track: no runs` in place of a chart.
Three groups are small multiples because the overlay tells two apart, by fill against outline.
A run whose `surface` is null, on a store recomputed before the field existed or whose track pass failed, counts as treadmill when `is_indoor` says so and otherwise goes in a fourth group, `Surface not known`, drawn only when it holds a run.
How the three are told apart is behind the mark by the card's title.
Under `compare=periods` or `years`, average and maximum heart rate and average cadence carry a one-line caveat that part of a shift can come from pace, linking to the same channel at the reference pace.
The median reference pace in those labels is read from the payload's `references.median_mps`, for the reason given under Trends.
Selecting a bar writes `bucket` and lists that bucket's runs under the chart as one `RowList` group per compared group, each on a card with the list's band as its head, newest first, each row linking to its activity; selecting the same bar again clears it, and a `bucket` naming no bucket of the current axis selects nothing.
A list's heading names a category bucket through the variable's formatter, `All runs, 17:00` or `All runs, 7+ days`, and `histogramMath.bucketRowParts` keeps a row from saying one thing twice: under start hour, weekday and month, which the row's local start already names, the value is the run's distance, and under distance or pace the value leaves the meta.
Bars counting runs outside a comparison put the y axis's midpoint rule on a whole number, 3 rather than 2.5 runs, through `histogramMath.histogramScale`.
`charts/Histogram.tsx` rebuilds its uPlot instance whenever `buckets`, `series` or `formatValue` changes identity, so the view memoises the first two and takes the formatter from `histogramMath.barFormatter`, which returns one module-level function per choice; `Distributions.test.tsx` asserts all three keep their identity across a selection.
A selection repaints the same instance instead: the draw hook reads the selected bucket from a ref, and `Histogram` hands it to `UPlot` as `redrawKey`, which calls uPlot's `redraw`; `Histogram.test.tsx` asserts the instance survives a `selectedKey` change.
With two groups the chart carries a legend above it, a bar swatch in `--ink` and an outline swatch in `--accent`, each with its group's name, in the order of `series`.
A store with no runs, and a variable no run in the selection has a value for, render `Absent`, the second with the caption still above it.

**RouteDetail** is one route at `/routes/$routeId`, reached from the Records view's Routes section and from the route line on each of its runs.
It has the activity view's shape: the route's reference run as the hero through the shared `components/RouteHero.tsx`, with `BackControl` floating on it, then a title block, then the chart, with the desktop split of hero left and title block right; see "The route view composes its layout classes..." below.
The way back falls back to Records, where the Routes list is, and the tab bar marks Records current on any `/routes/` path, since the route view is reached from that tab.
The reference run is the medoid, the run closest to all the others, so its trace is the route's; the title block links to it as `Map from the run on <day>`, because the map is one specific run's.
Direction is measured against the route's earliest run instead, whose id is the route's, so the footnote says Forward and Reverse are relative to the first run on the route.
The title is the route's name, the byline its run count and the days of its first and last run, and the two stats are the record pace, with the record run's day under it, and the median distance.
The chart is `ProgressionScatter` with `kind: 'route'`, handed `RouteDetail.runs` verbatim.
The chart draws its own Forward/Reverse key, and each mark's link names its direction and whether it is a record or ineligible, with the reason, since the readout is hidden from a screen reader; the view adds only the record, eligible and ineligible key, composed from `charts/chartKey.module.css`, which Records' key shares, and the `Show ineligible runs` check box, and never a second direction key.
The ladder labels a route in bare `m:ss`, so the section's caption leads with `Pace per km, fastest at the top.` before the counts, which count the analysis layer's flags over the runs on the chart.
An unknown id is a 404 from `queries.route` and renders `No such route` with a link back to Records, since a recompute that regroups the runs can retire an id a link still holds; any other failure is an alert.
When the reference run's grid 404s or fails there is no hero, and the absence or the alert stands in a Route section under the title, with the way back above the title, as on the activity view.

**Another sport's page shows what means something for it.**
It names the sport in its meta line (`otherSportName`), and its stats are `Duration`, the elapsed time, since moving time is worked out for runs alone, and the average and maximum heart rate.
Distance, pace and cadence join them where `views/otherSport.ts`'s `meaningfulFigures` keeps them: no distance on a court, on a playing field or in a gym, where it is GPS drift or running about, no pace where most of the time is waiting, as in golf or alpine skiing, and cadence on foot only.
Other cardio, tennis, a ride or HIIT, adds `Training load`, the detail's `trimp`, which is null for the sports the load does not count.
Its heart rate is drawn from `GET /api/activities/{id}/heart-rate`, the readings as recorded, since it has no 1 Hz grid; `withGaps` breaks the line where nothing was read for over 120 s, and no average is stated on it, since the readings are not evenly spaced.

**ActivityDetail** is the deep view: the route trace as a full-bleed hero, then the title block, then on a run how it felt ("Perceived effort" below), then on a track run its average lanes ("Track lanes" below), then the stream panels (pace, heart rate, cadence, elevation), the splits, the zone distribution, the aerobic decoupling section, and the run against the longest run of its 30 days.
Time in zone, Aerobic decoupling and Against the last 30 days are drawn only when the run has a value for them, and nothing on the page says why one is missing: no zones or decoupling without heart rate, no decoupling on a run the fit leaves out, no comparison when the longest prior run is not known.
A channel the run recorded nothing of has no panel, and one line under the charts names it, `No heart rate or elevation recorded.`; when the 1 Hz grid is missing or failed, the reason stands once in place of all four.
Its title is the run's local calendar day, with the time and the place on a quiet byline under it - the place from the derived `locality` and `country`, saying `near` once `locality_distance_m` passes `NEAR_THRESHOLD_M`; the threshold and the tail it exists for are on the constant in `views/ActivityDetail.tsx`, and the resolution itself is `docs/reference/math/places.md`'s.
A run in a route carries one more line under the byline, `Route: Jönköping 7.5 km · 27 runs · 4th fastest`, the whole line a link to the route view.
The name and run count come from the detail's `route` block and the rank is spelled by `format.fastestRankLabel`: `fastest` for rank 1, and nothing at all for an ineligible run, whose `rank` is null.
A run in no route, `route: null`, has no line.
Under the automatic tags and before the record note below, `components/ReclassificationNote.tsx` says when a run is counted as a walk, from the detail's `reclassification` block with both speeds formatted as pace: `Recorded as a run, counted as a walk: its moving pace of m:ss/km is slower than 9:00/km.`, with the run's own pace in place of `m:ss`.
It renders nothing for every other activity.
Under it, `components/DistanceCorrectionNote.tsx` says when the athlete corrected the run to its course's official distance, from the summary's `recorded_distance_m`: `Distance corrected to the official course of 10.00 km: the watch recorded 9.68 km, 3.2% short, so every distance, pace and best effort of this run is scaled to the course.`, the percentage being how far the watch was off as a share of the course, `long` for a course it measured long.
The header's distance stat is labelled `Official distance` on such a run; on a run not corrected the note renders nothing and the stat reads `Distance`.
A track run corrected from its lanes, told by the summary's `rep_lane`, reads `Distance on the track corrected to lane 1.5 for the reps and 7.5 for the rest: the watch recorded 9.23 km for the run.`, and its stat `Corrected distance`.
Under the automatic tags, `components/RecordNote.tsx` says which of the run's best efforts do not count towards records and why, in the dim small type of a tag's reason: `Not counted towards records at 400 m, 1 km: a jump in the recorded distance that the measured speed does not confirm.`
It groups the efforts by the API's own `ineligible_reason`, drops the distance list when one reason covers every effort, as on a treadmill, and adds a line for efforts that count only because the measured speed confirmed a jump, so a fast run missing from the ladder, or an unexpected record, explains itself on the run.
Nothing there decides eligibility: `is_eligible` and `ineligible_reason` are the columns the progression chart reads for the same effort, and the sentences are composed in `components/recordNotes.ts`, kept apart from the component for Fast Refresh.
**The decoupling section shows the halves beside the number**, `components/Decoupling.tsx`, because the percentage rises when heart rate climbs and also when pace drops and cannot say which.
On a run in the population it reads the number against the 5% line and links to the Trends decoupling chart at `/trends#decoupling`, which the Trends view scrolls to once all its section queries settle, since the charts above it load after the router has tried the hash; on any other run with a value the API's `outside_population_reason` replaces that reading as visible text.
The 5% line is `components/decouplingMath.ts`'s `DURABILITY_REFERENCE_PCT`, which the Trends view imports too, and `durabilityReading` compares at the one decimal `formatDecoupling` displays, so `+5.0%` reads as on the line; it says "Above", "Below" or "On the 5% durability line", the words the Trends chart's key uses.
Its `What this measures` says where the comparison starts, the API's `compared_from_t_s`: `After the first 10:00`, or later after an early stop or a longer wrong start.

**A run whose watch read the start wrong says so under its title, with the evidence**, `components/HrMisreadingNote.tsx` from the API's `derived.hr_misreading`.
The first sentence says how long the heart rate was too low and that the part is left out, the second gives the step, `At 15:00 it rose 33 bpm in 10 seconds, from 125 to 158, while pace and cadence stayed the same`, with both readings of each, and the third the estimated share of the run's load.
When pace or cadence moved by more than `hrMisreadingMath`'s limits for "the same", the sentence states where each went instead.
A run left with too little heart rate for an average says that, and its stat reads as no value.
The heart rate panel draws the recorded values: the wrong stretch as a dim line over a shade, keyed `read too low, left out`, with the average line over the rest.
The zones carry a line saying which minutes they leave out, and a split or lap with under half of its recorded heart rate left shows none; a stop the watch fell silent through records none and does not count.
The decision and the wording's facts are the analysis layer's; `docs/reference/math/hr-misreadings.md` has the rule.
**The single-run spike is a fact with a published reference line beside it**, `components/RunSpike.tsx`, in the section "Against the last 30 days".
It states the run's distance against the longest run of the 30 days before it once, "14% longer than any run in the previous 30 days. The longest was 10.0 km.", and draws both on a bar scale with the longest run as a solid tick and a dashed line at 1.1 times it.
The line is Frandsen et al. (2025)'s, drawn at the maintainer's choice of 2026-11-16, and the caption naming the study, its cohort and finding, and calling it a published reference from an observational study rather than a rule, is behind the mark "About the dashed line" by the section's title, which also says what the solid tick is.
The Overview's card has the short form of it behind the same mark, after its longest run's sentence.
Nothing else turns on the line: the bar is one colour whichever side of it the run falls, and no word such as "over" or "risk" is printed.
A run whose 30 days held no run says it was the first in 30 days, with no scale.
The bar is `RunSpike.SpikeTrack`, which the Overview's longest run of the week draws too, and the 10% and the scale's geometry are `components/runSpikeMath.ts`'s `SPIKE_REFERENCE_RATIO` and `spikeScale`, so the two views cannot disagree about where the line is.
The scale spans zero to at least 1.25 times the longest run, so the line is drawn on it however short the run, and to 1.1 times the run beyond that, so a long bar never reaches the end.
`charts/Route.tsx` sets its own `aspect-ratio` inline, clamped between square and 1.8:1, rather than taking a fixed 3:2, and that is what makes a hero possible at all: the letterbox *is* the wasted space, so following the route's own shape removes most of it, while the clamp keeps an out-and-back along a straight path from rendering a panel thousands of pixels tall.
Do not pin the hero to a fixed ratio.
A full-width panel at a fixed 3:2 letterboxed the trace and left the rest empty - measured at 1024 px wide, the panel rendered 1024x600 with the trace occupying 440x517, so 584 px sat unused beside it - and that emptiness is exactly what the route and the zone table used to share a row to fill.
They no longer do, as of the 2026-09-13 Strava-look rebuild: the hero has no hole in it, so the zones are their own section again.
The trace fills 79% of the panel's width and 93% of its height on the reference activity, measured at 412 px, against 43% of the width under the fixed ratio.
A run with no trace gets no hero at all - the absence is stated where the route section would be, under the title, rather than in a hero-sized box, because a hero-sized box saying "no GPS route recorded" spends the most valuable block on the screen on the absence of its own subject.
There are two predicates and they answer at different times.
`canHaveRoute` reads the derived layer's own `has_gps` and `is_indoor`, because the decision has to be made before the streams arrive; once they have, `charts/routeMath.ts`'s `hasRoute` decides, and `Route` renders its own `Absent` from **exactly** that predicate, so the view and the chart can never disagree about which state the activity is in.
While the grid is still in flight the hero holds its space as a square placeholder, so nothing reflows under the reader when the trace lands.
`toRuns` and `hasRoute` live in `routeMath.ts` rather than beside the component for the repo's usual reason, and for React Fast Refresh's: a file mixing a component export with plain function exports cannot be refreshed.
**The scale bar is an overlay in the panel's coordinates, not a mark in the trace's.**
It was drawn in user units, which is fine on a small panel and wrong on a hero: the same annotation whose label read at a sensible size in a column rendered at about 21 CSS px once the panel filled the screen.
Its length is still the trace's own scale - `scaleBarWidthFraction` converts a round number of metres into a percentage of the panel - so what it measures is unchanged and only what decides its weight has moved.
Moving it is also what let the hero layer have one gutter: `--hero-inset` is 16 px, the back control reads it directly and the scale bar through `Route.module.css`'s `--route-inset`, where before the control sat at 8 px and the bar at whatever the letterbox happened to be - 48 px on the reference activity, and different on every other route.
**`Route.module.css` carries no `max-height` and must not regain one**, because `scaleBarWidthFraction` assumes the rendered height is the width over the clamped ratio; a cap that bound would leave the bar silently over-stating the distance it names.

**The hero draws `charts/RouteMap.tsx` over a self-hosted basemap for a covered route, and the bare `Route` trace for everything else.**
`components/RouteHero.tsx`, which the route view shares, asks `routeMath.coveringArea` for the one fetched `BasemapArea` from `queries.basemap()` whose box holds every non-null sample; there is no such area until `activity-analysis tiles` has been run at least once, so this is the bare trace for every activity on a store that has never fetched one.
`RouteMap` is a lazy chunk, `lazy(() => import('../charts/RouteMap'))`, because MapLibre is 294 kB gzipped, as much as the rest of the app's JavaScript - it should arrive with the first covered route shown, not with every view.
**MapLibre's worker URL is set by hand, once per page and before the first map**, from `import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'` passed to `setWorkerUrl` (`ensureMapGlobals` in `charts/maplibreGlobals.ts`, shared by `RouteMap` and `TerritoryMap` so the protocol and the worker are set once whichever map comes first).
Left to itself, MapLibre 6.11 loads `maplibre-gl-worker.mjs` from beside its own module's `import.meta.url`.
Under `npm run dev` that is Vite's deps cache, which holds no worker and answers 404, and a production build emits no worker, so until 2026-09-24 every map failed before `load` with "Worker failed to load" and every covered route showed the bare trace.
MapLibre starts the worker with `type: 'module'`, so `vite.config.ts` sets `worker.format` to `es` to match, although the default `iife` also loaded the map in dev and in a build when measured on 2026-09-24.
The build emits the worker as `assets/maplibre-gl-worker-<hash>.js`, 509 kB, beside MapLibre itself, 1092 kB, in the chunk `RouteMap`, `TerritoryMap` and `mapThumbRenderer` share, which Rollup names `maplibreGlobals-<hash>.js` after their first shared module, and `build.chunkSizeWarningLimit` is raised to 1200 kB for those two.
The bare trace is doing four jobs at once as a result, and draws identically for each: it is `Suspense`'s own fallback while the chunk loads, a small `RouteMapErrorBoundary`'s fallback if the chunk fails to load at all (a rejected dynamic import is an error thrown during render, which `Suspense` alone does not catch), what `basemap.data` being still pending or having failed falls back to before `RouteMap` is ever reached, and what `RouteMap` itself falls back to on a failed style, sprite or source before its first load, or on no WebGL at all - a single tile failing after that just leaves a hole in the map rather than reverting to the trace.
The Light/Grey switch, Dark/Grey in the dark theme, is a `radiogroup` named `Map style`, appearing only once the map has loaded, and the choice it remembers persists per browser under `localStorage`'s `activity-analysis:map-flavour` key (`charts/mapStylePreference.ts`), Light by default.
The stored value is `light` or `grayscale` in both themes: `basemapStyle.basemapFlavour` draws them as Protomaps' `light` and `grayscale` in light, `dark` and `black` in dark.
The scale bar reads from two unrelated sources depending on which panel is actually shown: the bare trace's own `scaleBarWidthFraction`, a fraction of the panel from the route's own projected box, and once the map has loaded, `routeMath.mapScaleBar`, a fraction from MapLibre's own metres-per-pixel at the panel's centre latitude and zoom - both feed the same shared `ScaleBar` component, so the two panels draw what looks like one annotation from two different pieces of arithmetic.

**On paper a route's hero is the bare trace with its scale bar, and the pace key under it**, in the light theme's colours, on the run's page and the route's.
A WebGL canvas prints blank, so `RouteMap.module.css` shows the `Route` under the map in every state of the map and drops the map with everything on it, the attribution included, since no map data is shown.
`RouteHero.module.css` drops the controls, the back button and the moment's label, and the whole hero while the 1 Hz grid is still loading.
`Route` keeps the full line in its SVG through a replay, hidden on screen, so a print taken mid-replay holds the whole route.
The drawing shares `theme/printFigure.module.css` with the territory's: the full width of its column, or less for a tall shape, centred and kept on one page.

**The moment** is an index into the run's 1 Hz grid, or none, and it is the one piece of state the map and all four stream panels share.
It lives in `useMoment`'s own external store rather than component state, read with `useSyncExternalStore`, so a pointer move re-renders only the five components that read it - the four stream panels and the route hero - and never the splits table or the zone bar beside them on the same page.
It takes from two sources: a stream panel's own pointer, on a hover or a horizontal drag, and the replay's animation frame; the pointer wins while it is set, a panel clears it when the pointer leaves, and the moment then falls back to the replay's head if there is one.
`MomentProvider` is keyed on the activity id, because `ActivityDetail` itself does not remount when that id changes underneath it - confirmed by reading `router.tsx`'s route definition and the component's own hooks, neither of which forces a remount - so an unkeyed provider would carry one run's moment into the next.

**The route is coloured by pace**, `charts/paceColour.ts`: each grid second's speed maps to a position on a five-anchor ramp scaled to that run's own 5th-to-95th percentile of moving speed (`paceScaleEnds`/`rampPosition`), and consecutive seconds landing on the same one of 24 ramp steps are merged into one drawn piece (`pacePieces`), each at most `MAX_PIECE_SAMPLES` - 10 s, about 30 m at running pace - so a replay's drawn line never trails its dot by more than one piece.
A paused, an outage, or a speedless second draws in a neutral `--pace-map-stopped` rather than on the ramp.
`RouteMap` and the bare `Route` both take the same pieces from `RouteHero`, so the map and the trace always agree on which piece is which colour; a legend on the map states the ramp and the run's own `v05`/`v95` ends as a pace.

**Replay** plays the run's own moments forward from a button on the hero, at a fixed 60x, 120x or 240x.
`charts/replayTimeline.ts`'s pure `buildTimeline`/`replayTimes`/`headAt` turn the grid's elapsed time into replay seconds: a moving second takes `1 / (120 * k)` s, and a whole paused-or-outage stretch collapses to a flat `STOP_REPLAY_S`, 0.5 s, however long it lasted, so the longest recorded stop in the store, 2620 s, holds the replay still for half a second instead of 22; `headAt` finds a frame's head sample by binary search on the result.
The growing line is drawn on a 2D canvas overlay above the static map (`charts/replayCanvas.ts`).
The coloured route itself is a static GeoJSON source, `route-pace`, one feature per pace piece painted with `['get', 'colour']`, which no frame and no pointer move touches.
The replay was first built on MapLibre's per-piece `feature-state`, toggling each piece's `line-opacity` as the head passed it, on the strength of the measurement below, which was taken over a blank style.
With the real basemap loaded, every feature-state change repainted the whole map: 8.6-15 fps p5 on a production build under SwiftShader, where one repaint of this basemap costs about 50 ms.
The overlay draws only the pieces newly passed each frame, from points projected once per fit; the map's own coloured line is hidden once when a replay starts and restored once when it ends, so the map itself repaints twice a replay rather than every frame.
The bare `Route` trace gets the same treatment for the same reason: its moving dot and its own replay subset render on layers separate from the memoised static SVG, so a frame or a pointer move never re-renders all of the reference run's 1466 polylines.
The budgets below hold with the map loaded and on the bare trace.

**The measurement that first chose `feature-state`**, taken before any of this was built, over four candidates for a growing MapLibre line - headless Chromium, software-rendered (SwiftShader), against the longest real run, over a blank background style, the production build's figures:

| mode | median fps | p5 fps | longest frame |
|---|---|---|---|
| `state` (feature-state) | 59.9 | 59.9 | 650.0 ms |
| `filter` (`setFilter` by index) | 12.0 | 8.6 | 1866.6 ms |
| `setdata` (a growing source via `setData`) | 8.6 | 6.7 | 2483.2 ms |
| `gradient` (`line-gradient` paint property) | 10.0 | 5.5 | 2449.9 ms |

Only `state` reached the 50 fps budget, pinned at the rAF/vsync ceiling at the median and the 5th percentile, though its longest frame still ran 650 ms in the build and 1216.6 ms in the dev server; the other three held 12 fps median or less.
Over the real basemap that ranking stopped mattering, since any per-frame change to the map's own style cost a full repaint, and the replay moved to the canvas overlay described above.

**The budgets**, measured by `web/scripts/measure-moment.mjs` (its header has the commands) against one real outdoor run on a production build under SwiftShader, on 2026-09-28, the pointer and scroll rows over three runs:

| budget | measured | target |
|---|---|---|
| replay over the loaded map | p5 59.9 fps, longest frame 16.8 ms | p5 >= 50 fps |
| replay over the bare trace (`/api/basemap` failed) | p5 59.9 fps, longest frame 33.3 ms | p5 >= 50 fps |
| (a) a pointer move's own work, dispatch to DOM update complete | p90 5.2-9.4 ms | p90 <= 16 ms |
| (b) a real pointer sweep across the pace chart, at display rate | p5 59.5-59.9 fps | p5 >= 50 fps |
| phone scroll, 60 wheel steps down to the splits at 390x844 | p5 59.5 fps, median 59.9 fps | p5 >= 50 fps |

The phone scroll held p5 59.5 fps and median 59.9 fps on a second real run too, over three runs measured the same way outside the script.
Every budget also holds at ultra length: on 2026-10-16 the demo store's 12 hour run, 42 678 samples (`docs/reference/demo-store.md`), measured replay p5 59.9 fps over the map and 59.5 over the bare trace, (a) p90 7.3-8.9 ms, (b) p5 59.5-59.7 fps and phone scroll p5 59.5-59.9 fps, the same script and build served by `activity-analysis serve` with `MEASURE_BASE_URL` and `MEASURE_RUN`.
The replay is pressed once the page has settled: once the map has loaded, the network is idle and 60 frames in a row have each come within 34 ms.
Pressed sooner, the replay's window catches the page's own load: the map's first style, tile and paint work, frames of 633-1683 ms either side of the press, and on the bare trace one frame about 1.0 s after navigation, with no replay pressed at all.
That frame is Chrome's compositor teardown waiting on a SwiftShader GPU flush, and it predates this view: a production-build A/B of eight loads each measured it at 450-2100 ms with the activity moment and 317-1167 ms on `b4369e2` before it, about 200 ms longer with it.
Earlier runs of this script, which pressed Replay as soon as its button appeared, recorded single frames of 983 and 1033 ms at the replay's start; a replay on a settled page has no frame over 40 ms.
A same-script comparison against `e154de7`, the commit before the compact layout, the tag popover and the pinned hero, found no regression - if anything the per-move work came in slightly cheaper (p90 5.8-11.0 ms there) once the panels were shallower.
A CDP mouse-move-to-next-frame measurement was tried first and read 34-50 ms, which is Chrome's own input-to-`requestAnimationFrame` alignment plus a paint frame, about two frames on any page regardless of its own work; it is kept as informational context rather than a budget, since it does not isolate what this application does per move.

**Hovering a stream panel** reads the pointer from native `pointermove`/`pointerleave` events on `chart.over`, not uPlot's own `setCursor` hook - see the trap below - and a phone's press-and-drag reads the same way from `pointerdown`/`pointermove`/`pointerup`, with `touch-action: pan-y` keeping a vertical swipe scrolling the page.
A drag sets the moment only once its sideways travel from `pointerdown` exceeds its vertical travel by `TOUCH_SIDEWAYS_SLOP_PX` (4 px), so a scroll swipe that starts on a chart neither sets the moment nor pauses a playing replay: the browser ends it with a `pointercancel`, which picks nothing.
A tap, a finger lifted within 4 px of where it landed, sets the moment to the second under it, as a tap reads out every other chart, and it stays until a press anywhere outside that chart; a drag's moment goes when its finger lifts.
The maintainer asked for the tap on 2026-12-19; until then a plain tap picked nothing.
Each panel's heading swaps its average for the value at the moment, `stopped` for an outage second or a stopped one the channel is not drawn across, and the no-value glyph for a null one outside a stop, all `aria-hidden` for the reason `VolumeBars`' own readout gives.
The heading row keeps one height whatever its legend holds, the average, a value or nothing (see `.legend` in `StreamPanel.module.css`): it stood 3.8 px taller showing the average, so a hover moved every chart below the hovered one, and a pointer near a plot's bottom edge crossed it and back on each move.
Every channel but heart rate breaks across a stop.
A stop the watch recorded keeps its heart rate, which the zones and the load count, so that line carries on through the shaded band (`streamPanelMath.ts`'s `undrawnStops`).
Both splits tabs give moving time and the pace over it, the metres the odometer advanced in the stopped seconds left out of the pace and kept in the distance shown.
The kilometres sum to the header's Moving time and the laps to within a few seconds of it, since a lap keeps the device's milliseconds.
A row holding a stop of 5 s or more names it under its time, `+1:18 stopped`; the narrow table shows neither, as it has no Time column.
**The time in zone section draws a row per zone the run spent time in**, `charts/ZoneBar.tsx`, and the mark by its title names the zones it spent none in, `Nothing in Z0, Z4 or Z5.` (`zoneBoundaries.zoneNote`).

**A panel's dashed line is the mean of the trace it is drawn over**, `streamPanelMath.ts`'s `traceMean` over the seconds `maskSeries` leaves, not the summary's average beside the header.
On the pace panel the two differ on almost every run: the header's Pace is the run's distance over its moving time and the trace is the watch's speed reading, which adds up to a median 2.0% less ground outdoors, so the line and the trace's own mean formatted to different paces on 240 of 242 outdoor runs, a median 7.5 s/km apart, with the line the faster on 235.
`paceLineNote` builds the sentence that reconciles them by naming both distances; it is behind the mark `About Pace` by the panel's name, which is there only when the two paces format differently.
A pointer arriving on a chart pauses a playing replay at its head; one already resting on a chart when Replay is pressed from the keyboard does not, until it leaves and comes back.
A drag across a chart does nothing more than a hover: uPlot's default drag zoom is off (`cursor.drag`), since it zoomed the one chart dragged across while the four share the bottom chart's time axis.

**Desktop layout, from 60rem wide:** the hero stands in a left column with the zones, the decoupling and the 30-day comparison under it, and the title block, how it felt, the lanes, the charts and the splits fill a right column.
The two columns are `.main` and `.rest` in `ActivityDetail.module.css`, wrappers that a phone dissolves with `display: contents`, so the document order, the phone's order, is title, charts, splits, the rest.
Nothing is pinned: the page is short enough that the map and the charts beside it share the first screen, and a pinned map would cover the sections under it.
A run with no hero has the title and the charts in the left column and the sections in the right one.
At both widths the four stream panels are one stack under one time axis, drawn by the last panel with a chart (`StreamPanel`'s `timeAxis` prop).
Every plot is 80 px (`streamPanelMath.STACK_PLOT_PX`), and a panel's height is its plot plus the furniture its axis needs (`chartFurniturePx`), so a panel with the axis is taller by 22 px and no plot is squeezed for it.
The axes carry no titles: a panel's heading names the channel and its average with the unit, and the elevation ticks carry `m`.
The time axis ticks in round steps (`streamPanelMath.TIME_AXIS_INCRS`: seconds, then 1, 2, 5, 10, 15, 30 and 60 minutes, then hours), in the 11 px app font every chart's canvas uses; uPlot's own steps are powers of ten, which marked 16:40 and 33:20.
On a phone the hero stays `position: sticky` at the top and collapses from its natural height to about a third of the viewport as the page scrolls, scaled with a CSS transform rather than resized, so the map's own layout size never changes and it is never refitted; the height the picture loses is given back as the hero box's own margin, so the page's geometry never moves under the reader's scroll and the map style switch, itself counter-scaled, keeps its size and place in the hero's corner throughout.
The collapse counts from the hero's resting top in the document, not from the top of the page, since a notice above the hero puts it 60 px down: counted from the top, the hero shrank for those 60 px before it stuck, and the gap under it grew by as much.
`useHeroCollapse.ts` measures that top from the hero's parent, because a sticky box's own rectangle and `offsetTop` report where it is stuck, and only when the picture, the window or the document changes size.
The page's `scroll-padding-top` is the collapsed hero's height, a third of `100dvh`, so a control focused or scrolled to while it sits under the sticky hero is brought out below it (WCAG 2.4.11).

**Every badge in the activity header sits on one wrapping row** (`components/Tag.tsx`): the effort tag, one `PR` badge, any other flag, then `Treadmill` or `Track`, all `components/Badge.tsx`.
The `PR` badge is the activity list's, accent and labelled from `pr_distance_keys`; its pop-up gives each distance's `pr` tag reason on its own line.
`Treadmill` carries no reason and so is not a button.
Each badge's reason is a `role="tooltip"` pop-up, read at rest through `aria-describedby`, and the badge is its button: it opens and closes as the information mark's does, by the same `usePopup`, "The shared primitives" below.
Measured on the reference activity, moving the reasoning off the visible page took the title block from 398 to 293 px on a phone and from 323 to 293 px on desktop.

**The hero reaches the top of the scroll when nothing is above it**, cancelling `AppShell`'s own `.main` top padding, and sits below the staleness strip when there is one - `main > *:first-child .detail > .hero:first-child` is that condition, since `AppShell` renders its notices and its content wrapper as siblings and only the wrapper contains a `.detail`.
The route view composes its layout classes from `ActivityDetail.module.css` rather than restating them, so its `.route` carries `.detail` and the rule, the hero's placement and the title block.
A blind critic reading this screen against the reference named the strip of page colour that used to sit above the hero as the one thing on it that read as a web page rather than an app.
The effort tag beneath the title carries no card, and the slot is where the reference draws one: its card is +27 of 255 off its own page and there are only 22 steps between `--page` and white, so in the light theme it measured a 3% fill delta - the same unseeable box the Overview's stat cards were deleted for.
The six stats are two rows of three thirds, which is the case `Stat`'s `share` prop was built for: no empty cell, and both rows gutter to gutter.
**A view does not get to re-lay out a shared primitive by accident**: `align-items: flex-start` on the header silently shrink-wrapped `StatGroup` and collapsed its six-track grid to the width of its own text, packing three stats into the left 45% of a desktop column, and it looked correct at phone width so it survived two rounds.
The header stretches now, and the two children that genuinely are their own size say so themselves.
The way back is `components/BackControl.tsx`, shared with the route view: a round icon control that floats over the hero, and the same control in the flow above the title when there is none.
Elevation is a panel rather than only a per-split column as of 2026-09-03, drawn as a filled area because what a reader wants off it is the shape of the ground.
Its axis is never zero-anchored - altitude is a position on a scale with an arbitrary origin, not a magnitude from zero, and the reference activity's 24.6 m band is a flat line on a sea-level axis.
**Nor is it ever narrower than `MIN_ELEVATION_BAND_M`**, which is a floor on the whole range rather than a special case for the run whose altitude never moves at all.
Guarding only the degenerate zero-width band left every merely-narrow one to round its own gridlines into the same number, because the elevation axis rounds each tick to a whole metre: three real activities have an altitude band under 3 m, and measured in Chromium at the 142 CSS px plot height the panel had then, one activity's 0.6 m band drew four labels of which three were the same whole number, while a 1.0 m band drew three labels of which two were.
Widening rather than formatting the ticks to more precision is the semantic choice as well as the cheaper one: a run whose altitude moved 0.6 m should *look* like a run whose altitude did not move, and spreading 0.6 m of barometric jitter over a full panel height would amplify noise into apparent terrain - the pace axis's zero-anchoring argument running the other way, crop to the data unless cropping misrepresents it.
The floor is taken as the wider of the padded band and itself, about the data's own midpoint, so nothing steps where the two meet: an 8.5 m band pads to 10.2 m and is returned untouched.

**A filled series states its own baseline, because uPlot's default one is the literal value 0 and no channel here measures from zero.**
`seriesFillTo` returns 0 for a linear scale with no band, so the elevation fill closed at the 0 m gridline rather than at the panel floor - and that is the same arbitrary-origin fact that keeps the axis from being zero-anchored, applied to the rendering instead of the range.
It is not an edge case: 122017 samples across 143 activities sit below sea level, one activity's whole range is below zero, and another's straddles it.
Measured in Chromium by sampling the painted column at 75% across the plot: under the default, the entirely-negative band painted 129 rows *above* the trace and none below - the sky filled instead of the ground, inverted terrain on a panel whose reason for existing is that a fill reads as terrain - and the straddling band painted 109 above.
With `fillTo` reading the y scale's own resolved minimum, both paint below the trace only.
A positive range was unaffected either way, which is why this went unseen: its baseline falls below the plot and is clipped to the floor, so the reference activity renders correctly by luck under both.
`fillTo` travels with the fill rather than being set for elevation by name, so the next channel to opt into one cannot inherit the default.
It is also the one panel with no average line: a mean altitude is not a quantity anybody trains against, so its heading gives the ascent instead.
The control is a `history.back()` named `Back` when `router.history.canGoBack()`, because that is the only affordance that restores the filtered list the reader came from, and a link named after its fallback otherwise: `Back to activities` here, `Back to Records` on the route view.
The history-back names no place because it goes wherever the reader came from, and an activity is also opened from Records and a route's chart.
The detail URL is plain and shareable, so on a fresh tab, a bookmark, a pasted link or a reload it is the first entry in the session and `back()` would either do nothing or leave the application.
`derived` and the 1 Hz grid are fetched independently and can each be absent on their own.
A non-running activity has no `derived` block at all, and a running one not yet recomputed has `derived` but 404s on `/streams`.
An absence the reader would look for is stated through `components/Absent.tsx` rather than left as a blank panel: a run with no route, no laps or no grid says so.
The activity page's last three sections are the exception, left out instead (**ActivityDetail** above).
`charts/Route.tsx` renders its own empty state through `Absent` too; `StreamPanel` and `ZoneBar` are handed only what they can draw.
Three states are deliberately outside `Absent`: `Activities.tsx`'s and `Overview.tsx`'s own "this store has no activities in it yet" landing states, and `Activities.tsx`'s "this page starts past the end of the results" state.
None is the absence of one panel's data - each speaks for the whole page - and each carries a call to action a generic `reason` string has no place for: the `ingest` command for the first two, a control back to page one for the third.

**Territory** is the ground every outdoor loop has claimed, at `/territory`, from `GET /api/territory`; the rules are `docs/reference/math/territory.md`'s and the view computes nothing but km² for display (`format.areaMeasure`).
On a desktop it is the activity view's two columns, on a phone the title and the place lead (below); the total is `components/TerritoryReadout.tsx`: an eyebrow over the value at `--text-display`, one sentence under it on how the total grew, and a `StatGroup` of three thirds for the claiming runs, the loops out of every outdoor run, and the places.
The sentence is what the last claim's local year added, the difference of two stored `cumulative_m2`, and the latest gain of at least 0.005 km², because the last real claim added a few square metres and would read `0.00 km²` (`charts/territoryGrowthMath.ts`).
On a desktop, `DESKTOP_LAYOUT_QUERY`, the map is the left three fifths, pinned as the page scrolls and as tall as the window less the Growth section under it, so at 1440x900 the map, the chart's date axis, the total and every place are on the first screen.
That section is the phone's own Growth `Section`, title, note and key alike, undivided because it sits in the map's column: the chart is titled one way at both widths, rather than under an eyebrow that repeated the total's.
The right column, first in the document, holds the title, the total with the "What counts, and why" rules behind a mark by its label, and a divided `Places` section: one radio row per region, largest first, with a bar of its ground against the largest's (the activity page's zone rows' track and fill) and its km², the chosen row in the navigation rail's accent tint with a second line of country, runs and the local days of its first and last claim.
A single region has no list; its section is titled with its name and notes its ground, runs and days.
On a phone the title comes first, as on every page, then the place's name with its runs and days, and its ground at `--text-stat-lg` beside them over the whole total (the place's km² over `of` and the total's km²), so the phone's first screen says how much there is.
The map follows, full bleed and as tall as the screen less the tab bar and the 7.5rem the head takes; one finger still scrolls the page over it, since its gestures are cooperative.
Then the total under a `Section` rule, with a spark of the growth in the room the number leaves, then a divided Growth section with the chart and the rules.
On a phone the places are `components/Pills.tsx` with `floating` and the `Place` legend visually hidden: they float over the map's top edge, raised on the float shadow like the map's switch; `--map-overlay-top`, 52px on the map's frame, is the band they cover, and the map keeps its fitted ground and its Light/Grey switch below it.
The row's block padding is room for that shadow: the row scrolls and so clips, and a tighter row cut the shadow in a line across the map.
The chosen region is `?region=` in the URL (`api/territorySearch.ts`), written with `replace`; it is optional because the default, the largest, is known only from the payload, and an id a recompute retired falls back to the largest.
`charts/TerritoryGrowth.tsx` steps the total after each claiming run over local time, zero-anchored on `VolumeBars`' three-rule ladder, ends on a dot at the total, and names the hovered run's day and place; the readout moves to the plot's foot for a total in the upper half of the scale, where a readout at the head would cover the line.
The chosen place's runs are ticks at the plot's foot (`markedRegionId`, repainted through `UPlot`'s `redrawKey` rather than a rebuilt chart), keyed `143 runs in Jönköping` right-aligned on the Growth heading's line (`Section`'s `aside`), as the activity view's Pace heading carries its average, so choosing a smaller place shows its 19 runs, 18 of them in three short stretches; clicking the plot chooses the hovered run's place (`onSelectRegion`), and the place list is the keyboard's way to the same choice.
The rules, `TerritoryRules`, state the closure and sliver widths from the payload's own `closure_max_m` and `sliver_radius_m`.

On paper the map is replaced by `charts/TerritoryOutline.tsx`, the chosen region's claimed ground and a scale bar in SVG with no basemap: a WebGL canvas prints blank, and a map restyled or rebuilt for the print is still loading when the page is taken.

`TerritoryMap` is a lazy chunk like `RouteMap`, and unlike it the reader can pan and zoom it, with cooperative gestures so a scrolling page is never caught by the map, and no rotation.
It opens on the region's core, `territoryLayers.claimCore`: the largest part's box, taking in every part within a quarter of the box's longer side that holds at least 5% of the ground already in it, growing as parts join, or the region's own box when the core holds under half the region's ground.
The 5% keeps the largest region's small outlying part, 1.9 km from the city part, from widening a 9 km box to 11 km.
A region's box runs to its farthest part: the largest region's is 19.9 by 13.4 km round a 9 by 8.4 km city part, and fitted whole the city drew under a 5 km scale bar on a phone, too small to tell a claimed street from an unclaimed one; its core opens under a 2 km bar.
Its control group is MapLibre's zoom buttons with a third under them that fits the whole of the chosen region, its outlying parts included, and every fit leaves that column clear on the right so a region's ground never lies under the buttons.
On a panel at least 1.25 times taller than wide, the phone's hero, a region is fitted by its width, so the fit clears the buttons and the attribution (148 px) below the ground and the switch (44 px) above it instead, with 3.5% of the width at the sides.
A region's box can span several fetched basemap areas, the largest region's spans two, so its style is `basemapStyle.buildAreasStyle`: one `pmtiles` source per area the box meets (`territoryMath.areasMeetingBox`), Protomaps' layers repeated per source and interleaved layer by layer, and `--panel` as the background wherever the map runs past every area.
With no area fetched the style is that background alone, and the ground still draws on it.
A fitted view runs past its areas' boxes, which left blocks of bare `--panel` in the largest region's frame, so `territoryLayers.withCoarseUnderlay` reads the same archives again as sources capped at zooms 0, 3, 6 and 9, land, water and main roads only, under every detailed layer: a low zoom tile is far larger than the box it was fetched for.
Those sources take the whole world as their bounds, because MapLibre 6 splits an overzoomed tile into tiles at the view's own zoom and checks each against the source's bounds, and an archive's own box would refuse every tile outside it.
A region needing other areas swaps the style with `diff: false`, as the Light/Grey switch does, and every `style.load` adds the territory again, placed by `territoryLayers.territoryAnchors`.
The map opens in the Light flavour, matching the route hero, and its flavour is remembered apart from the route hero's choice (`charts/territoryFlavour.ts`); Light as the default is decided (the maintainer, 2026-10-03).
In the dark theme the coloured flavour's switch reads Dark, and what follows of Light and Grey holds for Dark and Protomaps' black, but that names are drawn lighter than the flavours' own (`basemapStyle.coloursOnTint`), whose district grey came out at 1.2:1 on the claimed ground.
In Light, saturated water and woods compete with the pink fill and its edge, and in Grey the accent is the only colour on the map.
The claimed ground is `--accent` at 44% over a `--raised` knockout at 88%, so it is one pink whatever land cover it lies on, and buildings, roads and names are drawn over it; the tint alone mixed to grey-brown over the light flavour's forest green.
In Grey the knockout and the tint are over the last detailed water (`territoryAnchors`' `tintBefore`), so a lake in the ground is the ground's one tone: with the knockout under the water it was a deeper pink patch, which a critic read as ground claimed twice.
In Light both are under the first water (`groundBefore`), so a lake keeps Light's cyan.
The unclaimed ground is veiled in `--raised` at 50% to 40% by zoom in Grey and 34% to 26% in Light, a MultiPolygon of the world less the parts with every unclaimed hole put back (`territoryLayers.unclaimedGround`), and the edge is a 1.75 to 3 px `--accent` line on a `--raised` casing; the veil and the edge sit under the first label.
Zoomed out until a place's ground is under 36 px, each place becomes a marker, a raised pill with its name and ground that chooses it, and a marker whose name would overlap a larger place's shows its dot alone (`territoryLayers.placeMarks`).

**Plan** is the training plan Claude wrote toward a race, at `/plan` and `/plan/$goalId`, from `GET /api/plans` and `GET /api/plans/{goal_id}`; `docs/reference/plans.md` has how a plan is written, checked and stored.
`/plan` opens on `planMath.displayedGoal`: the active goal first, the plan being trained to, then a goal with a pending version, so a first plan is seen before it is accepted, then the newest.
The phone page holds the same goal: `plan/snapshot.py`'s `displayed_goal` is the same rule, and `components/plan/displayedGoalContract.json` holds both to the same cases, `planMath.test.ts` and `tests/test_plan_snapshot.py`.
Of that goal the page shows `planMath.shownVersion`: the version `?version=N` names (`api/planSearch.ts`), else the pending one, else the accepted one, else the newest; a number no version has falls back to that order rather than failing.
Where the server runs the planner, the page opens the planning chat from a Plan with Claude button at its top and a proposal carries Accept and Reject buttons, with what accepting does behind the mark `How accepting works` after them; "The planning chat" below has both.
Elsewhere, a plain `serve` and the plan snapshot, proposing, accepting and rejecting stay in `activity-analysis plan` and the `/training-plan` skill, and the page names the command where it asks for a decision.
Under either `serve`, the page also writes how hard each run felt ("Perceived effort" below).
With no plan at all it says how one comes to exist, and a goal id no plan has states the server's 404 with a link back to `/plan`.

**Every block of the page is a card on the page's ground**, drawn after Runna's training plan screens in the project's tokens, at phone and desktop widths.
It is `components/Card.tsx`, which began here and which the chart pages now share; "The shared primitives" below describes it.
The note says what the card covers, or on Progression names the measure under the question that titles the card, and the `about` holds what a glance does not need.
Its `about` holds how planned TRIMP is priced and what counts as quality on Training done, what the three figures are on fitness and fatigue, how the trajectory's two forecasts differ and what its shaded bands mean, and on the aerobic fitness card that lower is fitter, what decoupling is and what the dashed VO2max line is.
Cards side by side stack on paper, since a chart measured at the screen's width only shrinks.
Once its data has settled empty, a card with nothing to show is not drawn, unless its message tells the reader what to do to get the figures.
Of the shared primitives in the next section the page uses `Stat`, for every stat row, `Segmented`, `Tabs.module.css`, `Status` and `About`; its status pills and list rows are its own.

A row that opens in place, the description, the verdict, a goal's older versions, the weeks before the plan and the method page's topics, is `components/plan/Fold.module.css`: one text size, one chevron.

Two more primitives draw what the cards hold.
`ProgressDashes` (`components/plan/ProgressDashes.tsx`) is progress as a row of rounded dashes sharing the row's width, one per item: done in `--ink`, the current one in `--ink-dim` and the rest in a light rule, three steps of one ink told apart by lightness.
The dashes are hidden from a screen reader, which reads the caller's `label` instead, so the label states every count the dashes show; the plan's weeks and the feasibility scale are drawn with it.
`components/plan/sessionMarks.ts` gives each kind its slot class, which sets `--kind`, and `KIND_MARK` the three ways a kind is drawn: `bar`, a solid bar down an element's left edge; `swatch`, a square of the kind; and `tint`, a fill of the kind at 12% over `--raised` with `--ink` text.
Each slot also derives `--kind-tint-dim`, the secondary text on a tint, and `--kind-ink`, the kind as text, since the long-run slot itself is 3.38:1 on white; `sessionMarks.test.ts` reads the stylesheet and the tokens and holds every text colour on a tint, and `--kind-ink` on `--raised`, to 4.5:1.
`--kind-done` is a done session's fill, the same in the calendar, its legend and the dialog's tag: `--kind-ink` in the light theme, and in the dark one, where that ink is a light colour, the kind at 38% over `--raised`; the share, the ground and the text on it are the tokens `--done-share`, `--done-ground` and `--done-text`, so no component knows the theme.
**Every mark that is not a session kind is drawn in ink**: a goal line, a record, the stale data's age, a changed session's outline, a goal change's pill and the pending notice; `--accent` is the same red as `--series-1`, the intervals slot, and on this page a colour says a kind.
What the reader has picked, the current tab and what Training done shows, is in the accent all the same, as on every other page: a control is not a mark on a chart.

**The page is four tabs**, asked for by the maintainer on 2026-12-18 because the one long page had become hard to read on a phone.
Over the tabs, on every one: the goal line, with the Plan with Claude button at its end in the app only; when another version is shown while one is pending, a slim card with a `Proposed` tag linking to the pending one, and the proposal panel when the shown version is the pending one.
Each tab has its own order:

- Summary, as the maintainer chose on 2026-12-23: what to do today first, the next session, the runs to rate and this week, then whether the target is within reach, `Am I on track?`, and the plan as a whole, `The plan`. On a desktop the next session and this week are the left column, and the on-track card, the plan and the runs to rate the right one, the runs last so that the card moves no other when it arrives; `Plan.tsx` places it in script, so the reading order is the one on screen. The next week's sessions are here too, in the week PDF only.
- Progression, as four questions the maintainer chose on 2026-12-23 so the page is shorter and says nothing twice, each the title of the card that answers it, with the measure's name as the quiet line under it, so every tab's first card starts at one height: "Am I getting faster?" for the trajectory across the full width; "Is the base growing?" for aerobic fitness beside "Am I fresh enough?" for fitness and fatigue; "Am I doing the work?" for Training done; then the weeks before the plan on one line that opens.
- Schedule: the calendar; the session details, in the long PDF only; the key sessions.
- All plans, in the app only: one card with a row per goal and its versions.

The second is named Progression, at the maintainer's word.
`views/Plan.test.tsx`'s "splits the page into four tabs" asserts each tab's cards in order.
The maintainer moved the calendar up, shortened the assessment and asked for the overview charts on 2026-11-15, after reading a real plan.

The tab lives in the URL as `tab` (`api/planSearch.ts`): absent is Summary, so a bare `/plan` and every link written before the tabs open it, and `progression`, `schedule` and `plans` name the others; an unknown name, `summary` written out included, is redirected away as `/territory`'s region is, and `version`, `session` and the calendar's `week` stand beside it.
The bar, `components/plan/PlanTabs.tsx`, is a `<nav>` named `Plan pages` of links, not buttons, so reload, back and a shared link land on the tab; a tab's link keeps the version and drops any session and week, and pushes an entry, so back steps through the tabs, and resets the scroll, since a tab is read from its top.
The current tab carries `aria-current="page"`, and the router's own active match is set to `exact`, since by default it takes `?version=1` as matching `?version=1&tab=schedule` too.
It is one row of joined segments on a card's surface, drawn by `components/Tabs.module.css` as the Trends tabs are, each segment at least as wide as its word, so the four fit a 320 px phone with no sideways scroll; `plan.spec.ts` measures it at 320 and 360 px.
**The bar stays on screen while the page scrolls**, asked for by the maintainer on 2026-12-18 so a tab is one tap away anywhere down a long tab (`PlanTabs.module.css`, `placement`).
In the app it is sticky 8 px under the top of the screen, since the app's own tab bar holds the bottom; in the snapshot, which has no other bar and is read on a phone, it is fixed 12 px over the bottom, clear of the safe-area inset, at the maintainer's word that the bottom is the better place there.
Fixed rather than sticky at the bottom, since sticky pins an element only against what comes after it and the tabs come first in the reading order, so the Plan view pads its end by the bar's height (`Plan.module.css`'s `tabsBelow`) and the last card scrolls clear of it.
Its `z-index` of 10 puts it over the cards and under the app's tab bar and More sheet, 20 and 21; a session's dialog is a modal `<dialog>` in the top layer over all of them.
While the bar is on the page, the page's `scroll-padding` on its side is the bar and a step of air, so a control scrolled into view or a `scrollIntoView` stops clear of it rather than under it (WCAG 2.4.11).
`plan.spec.ts` and `planSnapshot.spec.ts` check at 360 px that the bar stays at its edge to the end of a tab, that a card scrolled into view or the last card ends clear of it, that it does not meet the app's bar, that a session's dialog covers it and that it does not print.
**Every tab stays mounted**, the ones not on screen `hidden`, so each request is made once, a switch draws at once, and the snapshot's request list does not depend on the tab; the goal line's `<h1>` is the page's only one and adds the tab's name for a screen reader on every tab but Summary, `10 km under 52:00: Schedule`.
`.panel[hidden]` restates `display: none`, which the UA's rule for `hidden` loses to any author `display`.
On paper every tab prints, one after the next, so a PDF holds the cards of all of them; "The view prints to A4" below has the modes.
A session opened from the calendar or the key sessions keeps `tab=schedule` under its `session`, so closing it leaves the reader on Schedule, and one opened from This week has no tab and leaves them on Summary; a session link without a tab opens its dialog over Summary, and closing that gives focus to the Summary tab, since the calendar's button for it is in the hidden Schedule panel, where `focus()` does nothing (`SessionDetail.tsx`'s `focusSessionButton`).

**The goal line**, `components/plan/GoalLine.tsx`, stands on the page's ground over the tabs: the goal as the `<h1>`, and under it the race's date with the countdown, `20 September · 22 days to go`.
**The countdown never goes below zero**: on race day it reads `Today`, and once the race date has passed an active goal asks for the result instead: `in Plan with Claude` where the server runs the planner (`usePlannerMounted`), `with /training-plan` under a plain `serve` and in the snapshot.
Once Claude records the result, the line states it where the countdown was, `Result 22:20 · Achieved` or `Missed`; Claude's note on it opens the on-track card.
The result is read from the shown version, else the goal's accepted one, so a closed goal states it on any of its versions.
An archived goal says `Archived` there, before its race or after, and asks for no result: it was given up for another goal.
A goal never accepted asks for no result either, since there is no plan to close.

**The aerobic fitness card**, `components/plan/AerobicFitness.tsx`, puts the trend the project exists for on the page, so the phone's snapshot carries it: asked for by the maintainer on 2026-12-05 from the app-gap scan, which found the page drew load, fitness and fatigue but not heart rate at reference pace or decoupling.
It reads `GET /api/trends`, the Trends view's own request, and computes nothing: `aerobicFitnessMath.aerobicFitness` only picks which run's stored value each figure is.
Its three figures are heart rate at the median reference pace, long-run decoupling and Garmin's VO2max; the first names the pace from `references.median_mps` and has the heart icon Trends gives the same figure.
The heart rate is the newest run's `hr_at_median_smoothed_bpm`, the 42-day mean; it is the newest run's rather than today's, since the series moves only when a run comes in.
Under it one line compares it, in the whole beats shown, with 4 and 12 weeks before that run's local day, `3 lower than 4 weeks ago, 2 higher than 12` (`aerobicFitnessMath.comparisonWords`), each read from the newest reading on or before the day, within `COMPARISON_WINDOW_DAYS`, 14.
A comparison with no reading says why on a line of its own: `12 weeks ago: no runs that far back` when the history starts after that day, `no run near then` when the nearest earlier reading is more than 14 days before it.
`Long-run decoupling` is the newest `decoupling_smoothed_pct`, the 90-day mean that only aerobic long runs carry, and which side of the 5% durability line it is on (`decouplingMath.durabilitySide`); without one it says `None yet` and what run would give one.
`Garmin VO2max` is the newest `vo2max_reported` of `GET /api/fitness`' `device`, whole as the watch shows it, over what the plan expects by the race, `50 expected in February`, from the last week's `expected_garmin_vo2max`; it is left out when there is neither, and says `could not be loaded` when the request failed.
A plan whose race has passed reads all three as of race day.
A figure whose value is older than its averaging window, 42 days for heart rate and VO2max and 90 for decoupling, says its day first in the line under it, `from 22 November` (`aerobicFitnessMath.staleWords`); a newer one carries no date.
With no run fitted the card says `No run has heart rate at reference pace yet.` and still gives and draws the VO2max; with no VO2max measured or expected either, it is not drawn.
It is a chart card, so it pairs with fitness and fatigue: the figures sit in the stat row, and the key and the plot on the rows of the other's.
**Under the figures the card draws heart rate and Garmin's VO2max to race day**, `charts/PlanAerobic.tsx`: the maintainer asked for the chart on 2026-12-18, and on 2026-12-23 for the VO2max with the plan's forecast in place of decoupling, whose graph is on Trends alone.
Two panels share fitness and fatigue's date axis (`planLoadMath.fitnessSeries`' `firstDay`), its race mark and its dashed `Expected`, each panel on its own ladder.
The upper is heart rate at the median reference pace, the 42-day mean, in `--pace-2`, the Trends view's colour for that pace; nothing is expected of it, so its line ends at the newest run and grows with the weeks.
The lower is Garmin's VO2max in ink, since Trends' hue for it is fatigue's in the card beside: solid, the `vo2max_reported` the figure reads, and dashed, the shown version's `expected_garmin_vo2max`, each week's on its Sunday and the race week's on race day (`aerobicFitnessMath.vo2maxForecast`), read out to its stored decimal.
Its ladder (`planChartMath.vo2maxLadder`) has rules five or more apart and spans at least ten, so a change of one is at most a tenth of the panel's height.
`aerobicFitnessMath.aerobicSeries` picks the measured values from the axis's first day to today, or to the race once it has passed, and breaks each series where two readings lie more than 42 days apart; a reading its neighbours do not join is a dot.
A version without a forecast draws the measured line alone and no key, and a panel with nothing to draw leaves its room to the other, so the plot is as tall in every case and while loading.
Without heart rate over these weeks the plot says why over the VO2max: `No run over these weeks has heart rate at reference pace.`, no run at all, or the failed request; with no VO2max to draw either, that sentence takes the chart's place.
It reads the same `GET /api/trends` and `GET /api/fitness` responses as the figures, so the snapshot draws it from what it already embeds.
`AerobicFitness.test.tsx` and `aerobicFitnessMath.test.ts` cover the figures, the chart's series and the empty states, and `plan.spec.ts` and `planSnapshot.spec.ts` check it at a phone's width in the app and the snapshot.

**Summary's cards hold to one question each**, and no figure stands on two of them: the kilometres run since the plan began are Training done's, and today's race prediction is the trajectory's.
A card with nothing to show is not drawn, and one that is loading or has no figure yet keeps its places, with a dash, so nothing under it moves.

**This week**, `components/plan/ThisWeek.tsx` from `thisWeekMath.thisWeek`, has a line per session of the week today is in: its day, its title, its distance, what was run once it is done, and whether it is done, missed or the one next.
A session of today or later has its calendar profile under it, run or not, so an easy run is a flat line beside an interval session's bars and the card keeps its height when the runs arrive.
**A row is one native `<button>`** that opens the session's dialog over Summary, the one the calendar opens; a chevron at its end says so, as `PlanRow`'s does, and neither it nor its room is printed.
The last row's press area reaches into the card's padding, so every row is at least `--touch-target` tall and the card no taller for it.
Where a session stands is `components/plan/SessionMark.tsx`, which the calendar's blocks draw too: a tick in a disc for one done, a word before the disc for any other verdict, and an outlined `Next`.
Its rows and the Key sessions card's share `sessionRow.module.css`: a bold title behind the kind's bar, a hairline over each row, and the whole row one press with a chevron at its end, which Key sessions leaves out up to 22rem, where it would break a title.
Every row stands on the list's own columns, a subgrid, so the lengths start at one place, and the counts end at the rows' edge.
On a card up to 24rem wide the length stands under the title, which leaves a three-word title one line.
A row the runs may change keeps the room of `88.8 km run` and `Missed ✗` from the start, so its title does not rewrap either.
**The mini profile takes its colour from around it**: `SessionProfile` at `size="mini"` sets no kind, since a done session in the calendar redraws it in light tones, so whatever draws one puts `kindSlotClass` around it; without it the bars fall back to SVG's black, which `plan.spec.ts` checks for.
The title's line counts the sessions done, `2 of 3 sessions`, by `planMath.isDone`, Claude's `partial` included, and every run's kilometres against the week's planned distance.
Before the plan begins the card is `The first week`, with the plan's figures alone; an outline week says that its sessions come with the next revision; after the plan's last week there is no card.

**Am I on track?**, `components/plan/OnTrack.tsx`, states where the trend stands, over the chance of the target and Claude's estimate.
**Two comparisons are made of the trend, and each has one name on every tab** since 2026-12-25, when the maintainer found being ahead of the plan and behind the target in the same words confusing: `components/plan/trendStanding.ts` makes the figures for this card and the trajectory's stat row alike.
They are `Trend now`; `Against plan`, `4 s behind` over `plan's trend 24:46`; and `Still to gain`, `50 s` over `target 24:00`, or `None` over `10 s to spare`.
Ahead and behind are said of the plan only, and a line under the figures says that a runner can be ahead of it with time still to gain.
Once the race date has passed the trend is `Trend by race day`, the newest up to the race.
`Still to gain` and that line go once `planProgressMath.raceAhead` is false: the race has passed, the goal is archived or its result is recorded, the same rule that turns the card's name to `Was I on track?`.
`Against plan` is `planProgressMath.planGap` in `gapAmount`; on the chart, where no label names the plan, it is `4 s behind plan` (`gapWords`).
The gap is read on the day of the newest run on the line, up to the race, rather than today: the series moves only when a run comes in, so a gap read on today would grow on every day without a run.
A version just written reads `On plan`: its expected line starts on the `data_through` run's day at that run's own value, and that run counts.
It is a dash over `no run yet` while no run is on the line, a dash over `no recent best run` when the newest there has no best-efforts value, and left out for a version without an expected line.
Claude's estimate is what the athlete could race on the day the version was written, not on race day, so the mark by it names that day: `If raced on 20 February, the day this version of the plan was written.`
The figures stand three to a line down to a 390 px phone, in columns of fixed shares, so nothing moves when they arrive; a gap longer than `9 s ahead` may wrap there, a narrower card sets two to a line, and on paper all five share one row.
A version with no estimate, `assessment.estimate_s` null, says `Set by the time trial on 27 February` in the estimate's place, else `Set by the race on 13 March` when the race falls within two weeks of the version's start (`planMath.raceSetsEstimate`, the window in which `plan propose` lets the race stand in for a trial), else `No estimate yet`.
The trial is `planMath.timeTrialDate`'s: of the checkpointed time trials dated after the version's `data_through`, the first dated today or later, else, once every one has passed without a revision setting the estimate, the latest.
A trial on or before `data_through` is left out, since the version was written knowing how it went and still kept no estimate.
**The card shows no ordinary-run prediction**: the plan's estimate rests on recent best efforts alone, decided by the maintainer on 2026-11-14; the ordinary-run model reads slow after a breakthrough effort (`docs/reference/math/predictions.md`, "Why it runs slow after a breakthrough effort").
The trajectory draws it, fainter, beside the best-efforts line: the athlete asked on 2026-11-16 for both prediction lines on every chart that draws one, which overrides the 2026-11-14 decision for the trajectory only.
Under the figures Claude's verdict is a three-step scale of `ProgressDashes` filled to its step, each step named under its dash and the verdict's own name in bold, so it reads without colour, and then the first point of the summary's `Verdict` block (`descriptionBlocks.splitVerdict`, `firstPoint`): without a block of that label, a summary of labelled blocks gives its first block, and one with no labels its first paragraph.
That the chance leaves out weather and course, and that it is rough while the race is more than `ROUGH_PAST_WEEKS` (8) away, is behind the mark by its label.
What stays in the open is why there is no chance, the server's `reason`, a request that failed, and a training rule the plan breaks on purpose.
The mark is there while the chance loads, so the figures do not move when it arrives; the reason holds no room, so the card grows by it in the one state that has it.
The rest is behind "Why this verdict", a native `<details>` closed by default: the verdict's further points, how the chance is counted, the rest of the summary, the reasoning behind the estimate, the labels of the figures it cites and the rules behind the verdict.
Once the race is over or the goal archived, the card is `Was I on track?`.

**The chance of the target** is `GET /api/plans/{goal_id}/odds`, asked for by the maintainer on 2026-12-23.
`goalOddsMath.chanceLabel` rounds to 5 points and prints `Under 5%` and `Over 95%` at the ends.
The label takes the last point's target, and the figure its date once that is not today, as on a race that is over.
From five past races on the fold says how many beat the trend, whichever way they fell.
`charts/GoalOddsChart.tsx` draws the history in the fold at `CHART_HEIGHT_PX.small` on a fixed 0 to 100%, from two weeks of it; before that a line says so.
Its line breaks where the target or the race date changed, at a dashed rule named with the new one, so a harder target does not read as lost fitness.
It reads out under the pointer and with the arrow keys, Home and End, `useChartKeys`, which the weekly distance chart shares, and its name gives a screen reader the ends and every change.

**The plan**, `components/plan/ThePlan.tsx`, holds the phase strip, the save menu and the version on the page, `Version 3, written 14 August from runs through 13 August.`, with its status when it is not the accepted one.
**The line says how old the data is when it is more than `STALE_AFTER_DAYS`, 7, before today**, in days and in bold ink; the age is measured from the version's `data_through`, so a store ingested since the version was written does not change it.
`Save or print`, `components/plan/SaveMenu.tsx`, opens a list of buttons in the page rather than an ARIA menu: `As shown` and `With every session` under `PDF`, and, when there is a next week, `PDF` and `Copy as text` under `Week of 31 Aug`.
It closes on Escape, which gives focus back to its button, on a tap outside it and once a PDF is chosen; it stays open after a copy, whose button says how it went.

The phase strip, `charts/PlanPhases.tsx`, opens the plan card: Runna's row of week dashes, one per plan week, in groups by phase, adjacent weeks with one phase merged (`planShapeMath.phaseBands`, compared through `format.phaseLabel`).
Every week is drawn one width and the phases stand a wider gap apart, which closes to the gap between weeks past 16 weeks (`DENSE_WEEKS`), where a phone draws each week as a dot.
A week is done once it has ended and current while today is in it, as `ProgressDashes` draws them.
**Once the runs are in, each detailed week's dash is split into one segment per running session** in date order (`planProgressMath.weekSessionMarks`), a 1 px gap apart and rounded only at the week's two ends, so a week still reads as one dash: done in ink, partial hatched in ink over the to-come grey, missed an outline in `--ink-dim`, and to come the dashes' todo grey; an outline week, or a week with no running session, stays one dash.
The text alternative adds each week with a session decided, `week 1, 2 of 3 sessions done, 1 partial`.
A phase is named once, over its first group, and the phase today is in over its own group, in bold; the race's own week is left unnamed, since the race's label says `Race`.
A name that fits neither reading rightward from its group's start nor leftward from its end, clear of the names already placed, is hidden (`placeNames`) and left to the text alternative.
A checkpoint's session is a hollow diamond on its day's dash, today is an ink tick through its week's dash, at the row's start before the plan begins, and the race is a filled diamond closing the row.
Each mark's label hangs under it: the race's in bold at the row's end, `Race 13 Mar`, then each checkpoint's in date order and today's, with their dates, a checkpoint labelled as the trajectory's row labels it, `3 km time trial 11:30`, its name cut short before its date only where it is wider than the whole strip, and whole in the text alternative; each reads rightward from its mark, else leftward, else on a line of its own, pushed in where it would leave the row (`placeLabels`), so no label is left out.
A checkpoint's label never stands on a line above the one before it, so with two close together the first line is the first one's.
The strip is HTML, one `role="img"` whose accessible name lists the phases with their weeks and dates, the checkpoints, the race and today; its names and labels are placed from their measured widths after layout, and again when the panel's width changes or the web font arrives.
The week PDF leaves the strip off, since it is about the one week.

The proposal panel, `ProposalPanel.tsx`, is titled `Proposed: version 2`, with the number of its changes, or `A first plan`, as its note.
It opens on the changes at a glance, each title in a numbered row with the goal change marked, and on `uv run activity-analysis plan accept <goal_id>`, the form a checkout runs, rather than a button; when accepting would archive another goal, `planMath.archivedByAccepting`, it names that goal.
Each change then follows in full, numbered in the same round badge, its title in bold over Claude's reason, a goal change first and marked with an outlined `Goal change` pill.
The glance repeats the titles for the eye and is hidden from a screen reader, which meets each title once, as its change's `<h3>`.
On a phone the glance, the command and the changes stack in that order; on a desktop the changes take the card's main column and the command over the glance a rail beside them, which stays in view while they scroll.

**In the long PDF a closed disclosure prints its body**, and every information mark its explanation, in its place on the page under the mark's name: Chromium hides a disclosure's through the `::details-content` slot, so the print stylesheet makes that slot visible, since styling the children cannot show them.
The short PDF prints the disclosure as the screen has it and neither the marks nor what is behind them, and a browser without `::details-content` prints the reasoning closed in both, as only the verdict.

The next session, `NextSession.tsx`, is the first session dated today or later that is not a rest day and is not done (`planMath.isDone`, below), so once today's session has a run the card moves on to the next one, and with no session left there is no card.
It is one card: the day, `Today` and `Tomorrow` said, the title over the distance, the time and the one target its work is run by, then the stop rule, the workout profile, the steps and the fold.
**Every session's profile is drawn, an easy run of one step included**, asked for by the maintainer on 2026-12-23: a flat green line for a steady run, red bars with rests between for intervals.
A session run by a heart rate ceiling alone has a fourth figure, `Estimated pace`, below.
The steps, `SessionDetail`'s own `StepTable`, are left off for a run of one step, whose length and target the figures give.
Its note then comes first behind `Read the description`, unless the description already says it.
**The stop rule is never folded**, `components/plan/StopRule.tsx`: `stop_rule` on the session, what to do about an injury or a niggle during this run, stands in a bordered line here, in the session's dialog and in both PDFs that write sessions out.
A session without one draws nothing, and nothing is read for it out of the description.
Claude's description and the rules behind the session are in one native `<details>`, `Read the description`, or `Why this session` without a description, closed by default; the dialog keeps the description open, and every print mode prints it open.

**The rules behind a plan** show where they shaped it, `components/plan/RuleReasons.tsx` over `planRules.ts`, asked for by the maintainer on 2026-12-22 so that a reader sees what the plan rests on.
A plan names rules by id, and `GET /api/plans/rules` has their words, grades and sources, so these components write none of a rule's own words.
Each week in the calendar has the mark `Why week 3 looks like this`, at the end of an open week's line or inside any other week's row; a session that names rules has `Why this session` by its title in the dialog and as a heading in the next session's fold.
Behind each is one item per rule: its title and text, its grade in everyday words (`GRADES`) and its sources as links.
**A rule the plan breaks on purpose is never folded**: `Exception to “Small steps in the longest run”:` and Claude's reason stand on the week, on the session that follows the rule, in the week PDF and, for an exception to the whole plan, on the on-track card, also when the rules cannot be loaded.
A version stored before the rules names none, so it draws none of this; the trajectory's `improvement` rule is asked for whatever the version.

**How your plan is made**, `views/PlanMethod.tsx` at `/plan/method`, linked from the plan card, explains the rules to a runner who has read no research: what every plan does beside how its sessions are chosen, the four distances, and the verdict beside what the plan cannot know, with the labels and the sources folded.
`How your sessions are chosen` takes distances, heart rate zones, paces, intervals and strides in turn, each a row with its name and one line in sight, which opens on the rest, a one-line made-up example and that topic's rules and sources; the maintainer asked for half the words of a first version on 2026-12-23.
The distances are a table where there is room and on paper, and one at a time under a `Segmented` on a phone.
The phone opens on the active plan's distance when it is one of the four, else on 5 km, and keeps what the reader picks.
The verdict's limits, how far ahead it can say likely and what is added to a marathon, fold under `Limits on the verdict`; the warning that the plan cannot feel pain stays in sight.
It says no more than `coaching.md` and the checks do, so a change to how sessions are planned needs these sentences read again.
`Sources` folds again by subject, each closed at first, since open in one piece it was about 17,500 px tall on a phone: the studies for every plan, for each distance and for the verdict, then coaching practice, then the rules no source was found for.
The subjects come from each rule's distances and its sources' kinds in the registry, apart from the verdict's three rules, which `PlanMethod.tsx` names.
A rule with both studies and coaching material stands under both.
Its numbers, grades and sources are read from the registry by rule id and value name, and only the sentences around them are written in the view, so a rule whose meaning changes needs its sentence read again; `PlanMethod.test.tsx` draws the page from `rules.json` itself, so a renamed rule or value fails there.

**Every planned session in the calendar opens its detail**, decided by the maintainer on 2026-11-14 so the instructions in a description reach every day and not only the next one.
A session is a native `<button>`, whose accessible name starts with the day and the title, `Tuesday 17 November, Intervals: 6 × 800 m`; Enter and Space open it as a click does.
The open session is `?session=<session id>` on `/plan` and `/plan/$goalId` (`api/planSearch.ts`, which drops a value `ID_PATTERN` would refuse), so the browser's back button closes it and a link to one workout can be shared; an id the shown version has no session for opens nothing.
Opening pushes a history entry; closing one opened on the page goes back to the entry it was opened from, so back does not reopen it, and closing one opened from a link replaces the URL with one without the param.
The detail, `components/plan/SessionDetail.tsx`'s `SessionDialog`, is a native modal `<dialog>`: the browser traps focus in it and closes it on Escape, a click on the backdrop closes it, and every close goes through the element's `close` event, after which focus goes back to the session's button.
Which button is not read from `document.activeElement`, which a StrictMode remount leaves on the dialog's own Close and which WebKit never moves to a clicked button: `Plan.tsx`'s `useSessionUrl` records where `open` was called from, `calendar`, `key` or `week`, and hands it to the dialog as `returnFocus`, which focuses the Key sessions card's row through its `data-key-session-id` for `key`, This week's through its `data-week-session-id` for `week`, and the calendar's button through its `data-session-id` otherwise, as for a session a shared link opened.
On a desktop, from `DESKTOP_LAYOUT_QUERY`'s width, it covers the whole content column beside the rail, which stays under `--scrim`, `--ink` at 65% in the light theme and black at 65% in the dark, so no card of the page shows cut beside it; on a phone it fills the screen.
Its ground is `--page`, with Close, a back arrow and the word, at its top left in a bar that stays in view as the sheet scrolls, and the session's parts on cards in the page's own column.
Close takes focus as the dialog opens and draws its focus ring only once a key has been pressed, since Chromium rings a focus a script moves when no pointer has been used and a session opened from a shared link drew a ring round Close on its first paint.

`SessionDetail` lays itself out by its own width, a container query, since the dialog's sheet changes width with the screen and the print appendices are laid out at the paper's.
Its head is the day, with `Today · ` before it on the day, the title and the kind as a tag in its tint, beside a bar of the kind; in the dialog, a done session's head adds a tag in the done fill, `--kind-done`, `✓ Done · Run at 18:46, 12.3 km`, `✓ Done · Run on Friday 12 February at 18:30, 9.4 km` for a run a day early or late, or Claude's verdict once judged, and a missed one a dashed tag, `✗ Missed · No run on this day`; then a stat row: `Distance` and `Time` where the session plans them, and `Phase`, with `Planned distance and time`, or whichever of the two it has, said once under the row.
The workout profile follows, then, in the dialog of a done session, how it went against the plan, then the steps and Claude's description, then Claude's verdict once it has judged the session, and the runs done that day.
In the dialog each part is a card of its own, the head and the profile sharing the first; inside a card, as the print appendices are, the parts are divided by whitespace, since a card never holds another.
The steps are one table, `StepTable`, whose heading row names the `Pace`, `Treadmill` and `Heart rate` columns once; each step is a row with its swatch, its role, repeats and length and its note, then its pace range per km, for a step with a speed the same range as a treadmill's km/h (`format.speedRangeAsKmh`, 3.6 x m/s to one decimal, slower first), and its heart rate range, each in its column.
Under 44rem of its own width, a phone's, the name runs across the row over the three columns, each column's header carries its unit and the cells keep it only for a screen reader, a target the step does not set leaves its cell blank, and a step that sets only a heart rate, a warm-up's or a cool-down's, puts it on the name line rather than alone on a line of blank cells.
From 44rem the name is the first of four columns, the head's three stats stand over the three target columns, and the cells carry their units and a dash where a step sets none.
**A step run by a heart rate ceiling alone shows the pace that is likely to keep under it**, `about 6:20/km`, asked for by the maintainer on 2026-12-25: `components/plan/ceilingPace.ts` over `GET /api/ceiling-paces`, for a `work` step of an easy or long session with a `high_bpm`, no `low_bpm` and no speed.
It stands in the Pace column here, on the Next session card and in the week copied as text, the same figure in each, and only for a session still to come.
The treadmill column stays a dash, since the runs behind it were outdoors.
It is an estimate and never a target: the workout profile, `planActualMath.ts` and the planned distance and time do not read it.
Where there is none, too few runs, none in the last 28 days, a ceiling outside what they cover, or for a session of over an hour too few runs that long, the card keeps a dash in its place, so nothing moves when it loads, and the mark `About the pace` (`CeilingPaceAbout.tsx`) says why.
The calendar and the This week rows do not show it: they do not show the ceiling either, and a pace alone would read as the target.
A note that only repeats the role, `Strides` under strides, is not said twice.
A step's swatch is the kind of effort it is, as the full profile colours it: the work in the session's kind, strides in the strides' kind and every other step in the easy kind, solid for hard running and the tint under a cap of the kind for easy running.
**The work is the table's hero**, Runna's lap card: its row is on the kind's tint, its role in `--kind-ink` and its targets at `--text-stat`, and every row's divider reaches as far past the columns as the tint does, so the dividers and the tint share one left and one right edge.
On paper a session is set as densely as before the redesign, the stats beside the title and each step on one or two lines, so the week PDF keeps its page count.
The verdict gives Claude's note and a link to each matched run, and every other run done that day follows under `Other runs on this day`, or `Runs on this day` when none is matched.
A run that did the session a day early or late, before Claude has judged it, is linked under its own day, `Run on Friday 12 February`.
A heart rate range is labelled with the zone of its top, `up to 150 bpm (Z2)` (`format.heartRateRange`, `format.zoneOf`), from the shown version's `provenance.zone_boundaries_bpm`, else `GET /api/threshold`'s current `boundaries_bpm` for a version stamped without them; with neither it has no zone.
The same zones label the full workout profile's readout and the week copied as text, so the dialog, the profile and the text print one label.
**A done session's dialog says how it went against the plan**, asked for by the maintainer on 2026-11-17: `components/plan/PlanVsActual.tsx` over `planActualMath.ts`, on a card of its own after the workout card, in the dialog only.
It compares the runs the session counts (`planMath.countedRuns`): those on its day, else the one run that did it a day early or late, or those Claude's verdict names.
First the session whole: distance and time against the planned ones with the difference, `planned 10 km · +2.3 km`, the planned distance being `planDistance.sessionDistance`, the one the calendar shows, the pace against the pace the two imply, and the average and peak heart rate, the runs summed and their heart rates weighed by time (`sessionTotals`).
The time is `session_time_s`, which counts a rest stood with the watch recording, since the planned time holds the rests too; it is labelled `Time`, because the run's own Moving time leaves them out.
Then the runs' load, `Load` over `61 TRIMP`, the summed `trimp` of those that have one from `GET /api/training-load`'s runs (`planLoadMath.sessionTrimp`), with the estimated share when the watch read a start wrong, and a line then says which minutes the heart rate and zones leave out; it is left out while the load is unknown and when no run had heart rate.
Then, when one run is compared and the session has a work or recovery step (`lapsRunId`), the run's laps from `GET /api/activities/{id}/laps` are lined up against the steps (`alignLaps`): each rep of a work step one lap within `LAP_TOLERANCE`, 20%, of its length, each rep of a recovery step one lap within `RECOVERY_TOLERANCE`, 50%, a warm-up, a cool-down or any other step a block of one lap or more, strides any number of laps, and a set's last recovery none or the laps a rep takes.
**A rep may span several laps**, asked for by the maintainer on 2026-12-06: the watch auto-laps every kilometre, so a rep longer than that, a 20 minute threshold run, is recorded as several laps however carefully it is lapped.
Several laps are one rep when every lap but the last was ended by the watch, they add up to within `MULTI_LAP_TOLERANCE`, 10%, of the rep's length, and both its ends are marked: the recording's start or end, a press of the lap button, or an auto-lap where the step changes by the plan's distances.
An auto-lap marks a step change when the steps before it add up to the laps before it and the steps after it to the laps after it, each within 10% of the rep's planned distance and under half the auto-lap, so a 13 km easy run then 3 km steady, never lapped, is judged from its first 13 auto-laps and the rest.
The half auto-lap keeps a long rep's change on one auto-lap: 10% of a 12 km rep is more than a kilometre, and would let the auto-laps either side of the change place it too.
A step with no planned distance, strides or one written as a duration, leaves no auto-lap on either side of it a step change, since the laps it took cannot be told.
A rep that starts on a press, the recording's start or the end of a rep before it that ended this way also ends on the auto-lap at its planned distance or duration from there, by the same nearness, since the press and the plan's length mark it: a runner who presses at each 2 km rep's start after strides and lets the watch's second auto-lap end it is judged rep by rep, and a 20 minute threshold run from the recording's start ends on the auto-lap that completes its 20 minutes.
A press or other mark that also ends the rep within 10% is taken instead when the rest of the run lines up after it, so a rep pressed 50 m after an auto-lap and followed by the cool-down ends on the press, while a 3 km rep followed by a 2 minute jog of under 300 m, pressed where the next rep starts, ends on the auto-lap and leaves the jog to the recovery.
When both ends line the run up, the end at the planned distance is taken if the recovery after the rep takes the laps up to the press, so the last 3 km rep of a set, its jog pressed where the cool-down starts, also ends on the auto-lap rather than read 276 m long and slow.
A lone auto-lap that reaches 99% of its rep's planned length (`AUTO_LAP_REACH`) is such an end whatever its start, so the last 1 km rep of a set, its 40 m standing rest pressed where the cool-down starts, stays on its kilometre and leaves the rest to the recovery.
A press starts a several-lap rep only when the step before the rep took the laps up to it, and strides, which could have been run on either side of a press, began at a press of their own or at the auto-lap where the warm-up's planned distance falls.
A warm-up pressed at its end, then strides with the press at the rep's start forgotten, is not judged, since the rep could have started at either end of the strides: `no lap was pressed between the planned steps` beats a verdict over laps that hold the strides.
A lone lap the auto-lap ended short of 99% of its rep's planned length (`AUTO_LAP_REACH`) is the watch splitting the rep, not the whole rep, unless the plan changes step there: a 1200 m rep is its auto-lapped kilometre and the 0.2 km pressed after it, although the kilometre alone is within 20% of it, and the 1% allows an auto-lap recorded a hair short of 1000 m, so a 1 km rep stays on its auto-lap.
The several-lap tolerance is tighter than a lone lap's because auto-laps are exact: at 20% a 2 km rep whose end press was forgotten until after a 300 m jog fits, and the jog is read as the rep run slow.
A recovery is the exception, held to 50% in one lap or several.
Only marks the runner or the plan set bound a rep, never the laps' pace, so a rep cannot be made to look on pace by choosing where it starts.
In a sweep of every quality session's steps against all 360 stored runs, the two interval sessions judged before this kept every lap they had, and the 20 minute threshold steps lined up with no run the one-lap rule did not, besides the run that did the session.
The final lap a watch writes when it is stopped, ended by `session_end` and lasting 60 s or less (`SESSION_END_TAIL_S`), joins the last step's laps when the run lines up no other way: a long run whose plan ends on its steady kilometres has no cool-down to take the few metres run before the watch was stopped.
A longer final lap is running, not the stop, and never ends a several-lap rep in a run that lines up, so a 300 m jog home after the steady 3 km is not judged as the steady run slow.
A run whose step change falls off every mark is still `no lap was pressed between the planned steps` when its last rep runs to the watch's stop: an easy run overrun to 13.5 km, then the steady to the end, is not judged for that reason.
The run lines up when the laps fit and every way they fit puts the reps on the same laps; among those, the blocks nearest their planned lengths win, so a 2.5 km warm-up takes the laps that add up to it and the lap after is the strides.
The tolerance is measured on the session that asked for this view, six 800 m reps on a track lapped by hand: the reps measured 1% to 5% long and the recoveries 3% short to 15% long, and 20% still tells an 800 m rep from a 1 km auto-lap.
Recoveries get the wider 50% because their length is often the runner's own call: five 1 km reps planned with 2:30 between were run with 2:00 between, 20% short, and one recovery 0.1 s past 20% left the whole run unlined.
The reps still hold to 20% and fix the alignment, so a recovery loose enough to let them sit elsewhere makes the run ambiguous, not lined up wrong.
A run that does not fit, or whose reps could sit on different laps, as a lone 1 km rep in a run auto-lapped every kilometre could, is said in a dashed well, `This run's 14 laps do not line up with the planned steps, so it is compared as a whole`, and the session figures stand alone; several runs on the day are compared whole and asked no laps.
An easy or a long run planned as one stretch, with or without strides, has no rep to lap: when its laps do not add up to it, it says what a session with nothing to line up says and never tells the runner to lap each rep.
A run that would fit were a step change it does not mark allowed to bound a rep within 20%, a change that falls inside an auto-lap or on one the plan's distances do not place, says so instead: `No lap was pressed between the planned steps, so this run's 17 laps cannot be lined up with them and it is compared as a whole` (`unmarked-change`).
A lined-up run is a table of three columns, which fit a phone: the stretch, `Rep 3`, with its measured length beside the planned one, `832 m of 800 m`, and its time; the pace over the step's range with a verdict, `In range`, `Fast by 3 s/km` or `Slow by 2 s/km`; and the peak heart rate over the step's target with a verdict, `In range`, `Above 196`, `Below 185`, or `Under 167` for a ceiling met.
In range is solid ink and outside it outlined, so the two read apart without colour; reps stand on the kind's tint as the steps table sets the work.
Over the figures a headline counts the reps, `Reps: 4 of 6 on pace, 2 slow by 1-2 s/km`, and `Heart rate in range in 5 of 6 reps.` under it (`repCounts`, `repsHeadline`).
**The pace is the watch's lap distance over the lap's time**, the maintainer's choice of 2026-11-17: on a track's outer lanes the watch's distance is the distance run, about 846 m per 800 m rep in lane 4, which the planned distance would read as every rep slow.
On a run corrected from its lanes or to an official distance, the laps' distances are the corrected ones, and the pace is read from those.
A step's pace is its laps' `moving_distance_m` over their `moving_time_s`, and the distance and time beside it are the whole laps', since a standing rest is planned by the clock.
**The heart rate is the peak, the highest lap maximum**, also the maintainer's choice: a plan writes heart rate as a level the reps reach and a ceiling not to pass, and it lags a minute behind a rep, so a rep's average reads low against a range its end reaches.
Both verdicts compare the figures as printed, whole seconds per kilometre and whole beats, so `4:20` is never slow against `4:15-4:20`.

**An easy or long session with a ceiling states how much of each matched run stayed under it**, `82% of the run at or under 150 bpm`, from the run's heart rate histogram on `GET /api/training-load` (`planLoadMath.ceilingShare`).
The ceiling is the loosest of the session's steps that have a `heart_rate` with no `low_bpm`, its highest `high_bpm`, and the share is over the whole run, warm-up and cool-down included, since the histogram is the run's and not a step's.
It compares against the bpm the version wrote, so a later change of the zones does not move it.

**Every session has a workout profile**, asked for by the maintainer on 2026-11-15 so a session reads as a picture before its text: `charts/SessionProfile.tsx` over `charts/sessionProfileMath.ts`, its stretches end to end in time, each as tall as it is fast.
The full size sits under the session's head in the detail, so in the sheet and the print appendices, and on the next session's card; the mini, an 18 px sparkline with no axis, labels or key, sits in every calendar session's button and under this week's sessions of today or later.
**The full size colours each stretch by the kind of effort it is**, `effortSlot`: the work in the session's kind, the strides in the strides' kind, and the warm-up, recoveries, cool-down and the walks between strides in the easy kind, so a colour on it means what the calendar's key says and an interval session's reps rise out of the easy colour, never a paler copy of their own.
It draws two tones, hard against easy: hard running is solid, and easy running is the kind's tint under a 2 px cap of the kind, so the pale fill holds its edge on white.
Hard running is the strides and any stretch drawn at `HARD_FACTOR`, 1.1, times the plan's easy speed or faster (`sessionProfileMath.isHard`), so an easy or long run's whole distance is easy running whatever role the plan gives it.
Strides are spikes at least 4 px wide with air between them, and the walks between them are drawn lower than the easy running, at a height of their own.
The plot ends at the session's tallest stretch on the plan's shared scale, never under 40 px, so a long run is a low band; the scale is 120 px tall on a phone and grows with the width to 176 px.
**The mini draws the work in the kind's own colour, strides as `--ink` spikes, recoveries in `--chart-rule`, and warm-up and cool-down in `--ink-dim` on every kind, never a tint of `--kind`**: at 35% of the kind's colour they read as faded work beside an interval session's crimson reps, a review finding of 2026-11-15.
`--ink-dim` holds 6.19:1 against `--raised` and 5.30:1 against `--page`, and recovery's lighter grey tells it apart by lightness; `SessionProfile.test.tsx` reads the stylesheet and the tokens to check both on the mini.
A work step followed by a recovery written with its repeats alternates with it, the last recovery dropped since the next step follows, and one written with a repeat fewer alternates with none dropped; strides alternate with a 45 s walk drawn as recovery, which the plan does not write as a step; any other repeated step repeats in place.
A step without a duration is drawn for the time its distance takes at the speed it is drawn at, `stepSpeed`: the middle of its speed range, else the speed its role implies, below.
The plan's easy speed is `planEasySpeed`, the mean middle speed of the `easy` sessions' work steps, else 2.7 m/s.
A step without a speed is drawn at a speed its role implies: warm-up, cool-down and an easy, long or strides session's work at easy speed, recovery at 0.85 of it, a quality session's work at 1.2 of it, and strides at 1.15 of the session's fastest work speed and never below 4.5 m/s, so a stride stays a spike in an easy run.
A walk between strides is drawn at 0.85 of easy speed too, or slower where the session's own paces are: never faster than its slowest recovery, nor than 0.85 of any other step but the strides.
These are drawing assumptions, never figures the plan states, and the readout says `No pace set` for such a step.
A running session with no steps is one stretch of its planned duration, else its planned distance at easy speed; a rest day, cross-training and a session with neither draw nothing.
**Every profile of a plan shares one height scale**, `planProfileScale`, from 0.3 m/s below the slowest stretch or a recovery to the plan's fastest stretch, so an easy run draws low and a session's reps tall wherever the two are seen together; `planMath.sessionEntries` carries it to the detail and the calendar computes it itself.
The full size labels each work set over it where the label fits with 24 px to spare, `6 × 800 m @ 4:15-4:20/km`, else its pace alone, and draws minutes under it on a whole-minute step that leaves 64 px between labels (`format.elapsedMinutesLabel`).
Its key has one entry per tone and kind it draws, the hard running first, each named by the roles it draws: `Work`, `Strides`, then `Warm-up, recovery, cool-down`, with a work step drawn easy named `Easy running`.
Its accessible name is the session in words, one phrase per set, `Workout profile: warm-up 15 min, 4 × 20 s strides, 6 × 800 m at 4:15-4:20/km with 400 m recoveries, cool-down 9 min.`; the mini is `aria-hidden`, since the button or row it is in names the session.
The pointer over the bars' band, or the arrow keys once the profile has focus, read a stretch out in the readout the app's charts share: the role and the rep's place, `Work 3 of 6`, one rep's length, its pace range, its heart rate range and its note.
A pointer over the labels, the axis or past the session's end reads nothing out.
The readout stands on the panel's foot beside the pointer or the focused segment and grows upward (`readoutBeside`): below the panel it covered what follows it, and hung over the top the sheet's own scroll edge would cut it off.
The print appendix's profiles are `display: none` on screen with the rest of the appendix, so they add no tab stops; `plan.spec.ts` checks none of them takes focus.
The kind's colour, its treatments and the verdict's glyph come from `components/plan/sessionMarks.ts`, which the calendar reads too, so the two cannot draw a kind differently.

**Claude's prose is set out as the blocks it is written in**, decided by the maintainer on 2026-11-14 after the next session read as a wall of text.
A session's description, the assessment's summary and reasoning, and a change's reason go through `components/plan/PlanProse.tsx` over `descriptionBlocks.ts`: a line ending in `:` on its own is a label, set in bold over the `- ` lines under it as a list named by the label, a blank line ends a block, and any other line is a paragraph.
A `- ` line stays an item even when it ends in `:`, such as `- 6 x 1 km, between each:`.
A description written before the format, one line, is one paragraph, so an older version still reads.
The text becomes React elements and never markup, so nothing in a plan file is parsed as HTML.
Step 6 of the coaching text, `src/activity_analysis/plan/coaching.md`, asks for the format.
A session's description is `PlanProse`'s `notes` variant, read as instructions: its items a step smaller and closer together, its blocks flowing into two columns once its own width reaches 40rem, none split between them.
On the assessment and a proposal's reasons, `proseMarks.module.css` sets each label as a small eyebrow in dim ink and hangs each item on a small round mark.

The calendar, `PlanCalendar.tsx`, is a list of weeks, each a list of its days: the day's planned session, every run no session counts as a link to the activity, every activity of another sport as a smaller card, and Claude's verdict once the session has an outcome.
**Only this week and the next stand open**, agreed by the maintainer on 2026-12-23 so the page is read rather than searched: the first two weeks whose Sunday is today or later, so a plan not begun opens its first two and a finished one none.
**The final week is in sight as its row, and the rest are behind one row each side of the open weeks**, asked for by the maintainer on 2026-12-25 because a long plan was a long list (`weekSections`): the weeks before this one, and those between the next and the final one, each as `Weeks 3 to 18` with their dates (`WeekGroup`).
A press shows those weeks' own rows, each still opening on its own; a single week keeps its own row instead, and a plan that is over shows its final week with every earlier one behind one row.
Every week but the open two, past or later, is one row that opens: a button in its heading, whose press area is the whole row, with a chevron at its end.
The row holds `Week 3` with its phase in a pill, its dates, `16-22 Nov`, and its distance, `6.2 of 26.0 km` once it has begun (`planProgressMath.runOfPlanned`, which This week shares), over its sessions by title, each behind a dash of its kind's colour, or over its focus while it is not written out; the titles go once the week is open, since its blocks say them.
**What is out of the ordinary is never folded.**
A closed row says beside a session's title `missed`, `partial`, `moved`, `replaced`, `run on 23 Nov` or `changed in this proposal`, lists a rest day only when it has such a word, and a training rule the week breaks on purpose stands under the row (`RuleExceptions`).
A closed `Weeks 3 to 18` counts its missed sessions, changed sessions and broken rules, and says nothing else: `2 missed` at the end of its dates' line, so nothing moves when the runs arrive, `1 changed in this proposal` and `1 rule broken on purpose`.
The rules a week is shaped by are behind `Why week 3 looks like this`: on an open week the mark at the end of its line, in any other week by those words inside the row; an outline week opened by hand shows them in the open, since it has little else.
A week with nothing inside, an outline week with no rules and nothing done in it, is a row without a button.
The week opened last is `?week=<its Monday>` in the URL, replaced rather than pushed, so back from a run returns to it open and never folds weeks one by one; a week the URL names opens, as does the week of the session it names, unless that session was opened from the Key sessions or the This week card.
A week or session named inside a closed `Weeks 3 to 18` opens that row too.
A date no week starts on opens nothing.
The snapshot folds its weeks as the app does, and on paper every week prints open and under no group's row: a folded week's body is in the page under `hidden`, which the print stylesheet lifts.
It is one DOM tree at every width: the days are a grid of as many 17rem columns as fit, one on a phone, three on a desktop and always three on paper, so the planning chat docked beside the page needs no rule of its own.
Each day is a narrow column, its weekday small over its date, beside the day's blocks; a day with nothing on it is not listed, today included.
The next session to run, the first on or after today that is neither judged nor done, says `Next` in its corner.
The distance is run against planned once the week has begun, as weekly distance has it, and the plan's alone before, or while the runs are loading or failed.
That sessions are written out when the week comes within three weeks is said once, above the first outline week.
Runs are filed by the athlete's local calendar day, `planMath.runsByLocalDay` over `start_time_utc + utc_offset_s`, so a run at 23:30 local is on that day, a day shows every run on it, and a run on a rest day shows on the rest day.
**A session's state is drawn in its block's form**, asked for by the maintainer on 2026-11-17 after a run done that day showed only as a chip under the session (`planMath.sessionStates`).
A running session, any kind but rest and cross-training, is done once a run is on its local day, until Claude records an outcome, whose verdict then stands: Claude judges a session only at the next revision, and a run done today would otherwise read as nothing done for up to a week.
**A session run a day early or late is done too**, asked for by the maintainer on 2026-11-28 after a threshold session run the day after its date read as missed.
A session with no run on its day takes a run on the day before or after it, when that day has no running session of its own, no outcome names the run, and the run is within 25% of the session's planned time, else of its planned distance (`planMath.MOVED_TOLERANCE`).
The run's time there is `session_time_s`, so an interval session's standing rests count on both sides.
A run after its session wins over one before it, so a session run late is not taken by the next session when the run fits both; then the nearest length, then the earlier session, then the earlier run, and one run does one session.
Measured on the real store on 2026-11-27: the five runs that did a session of the 5 km plan were 2% under to 11% over its planned time, the one run a day late among them, while its easy runs plan 34% to 42% less time than its long runs.
The match is by length alone, so an easy run of a threshold session's length beside it counts as that session until Claude judges it.
`countedRunsContract.json` holds `planMath` and the snapshot's `counted_runs` to the same answers, so the phone embeds the laps of the run the app compares.
A done session is filled in its kind's deep colour, `--kind-done`, with `--done-text` (5.70:1 or more both ways, the figure `sessionMarks.module.css` holds), a tick in a light disc in its corner, its mini profile in light tones of the same ground, and the run in place of its target, so the block keeps its height as the runs arrive, `Run 12.3 km · 1:13:43`, `Run 12 Feb 9.4 km · 56:40` for a run on another day, or `2 runs · 14.1 km`.
The time is `session_time_s`, the one the session's dialog shows as `Time`.
A missed session, whose day has ended with no run on it or moved to it and no outcome while a later day has a run, or Claude's `missed`, has no fill, a dashed edge in its kind with its bar faded, a struck title in `--ink-dim` and the word `Missed` beside its cross.
A session today or later with no run, a past one with no run on any later day either, and every session while the runs are loading or failed, keeps its tint: a plan drawn without its runs would otherwise read as every past session missed.
The later run is the evidence that the day's runs are in; the phone's snapshot keeps its runs as they were written while its today moves on, and without that rule a session run after the snapshot was written would read missed on the phone until the next ingest.
A run a done session counts is drawn inside its block and not again as a chip, on its own day either when the session is the day before or after it; any other run, one on a rest day for one, is a chip, `Run 8.4 km`, linking to its activity.
**Other sports are drawn as small cards**, asked for by the maintainer on 2026-11-28 so the gym, rides and tennis show beside the plan, and given a colour and figures the same day when the first plain cards read as too discreet.
Each sits under the day's sessions and runs, smaller than a session's block, tinted with a 3 px bar in one of two hues no session kind takes, `--other-strength` orange for the gym (`planMath.otherSportKind`: Garmin's `strength_training` sub-sport) and `--other-cardio` blue for everything else, golf and hiking too, keyed `Gym` and `Other sport` under the calendar only when one is drawn, and links to the activity.
It names the sub-sport where the device records one, `Strength training`, `Indoor cycling` or `Padel`, else the sport (`otherSportName`), over one or two figures (`otherSportFigures`): any sport but the gym its distance, else its time, since an indoor ride records a distance of 0, and its average heart rate; the gym its time and its average heart rate.
The time is the device's timer, else the elapsed time.
A gym session's sets, reps and weight are not shown because the store does not keep them: a Garmin strength FIT file carries them in `set` messages, which ingest does not read.
No session, not even a `cross_training` one, is done by them, and they count toward no distance, zone minutes or planned-against-run figure.
The TRIMP of the sports the load counts, `Other cardio` in the load charts, is drawn apart from the runs' there and is part of measured fitness, fatigue and form; `math/threshold-and-load.md`, "Load from other cardio", lists them, and a sport not listed adds nothing.
Walks are not drawn at all, a run `recompute` counted as a walk included, asked for by the maintainer on 2026-11-29; `splitRuns` drops them before either list.
A planned session is a block on its kind's tint with the kind's bar down its side: its title in bold, and under it its planned distance, `planDistance.sessionDistance`, and the pace of its first work step that has one, `10 km · 4:15-4:20`, else what `planMath.sessionTarget` picks for a session with no distance, with its mini profile beside them, or under them where the line is too short for both.
The mini profile takes its colour from the block around it, so a done block draws it in light tones; it set the kind's own colour until 2026-12-23, which drew an easy run's green line on dark green.
The view's own matching is by day, and by length a day either side; the matching that counts is Claude's, in the version's outcomes, which the calendar draws as a glyph in an ink disc in the block's corner that reads without colour, with the verdict's word before it unless it is `done`, whose word is a screen reader's alone, since the tick and the run's figures already say it.
Claude's note is not on the block: it is the block's `title`, for a pointer, and the session's detail, which the block opens, holds it.
That is the maintainer's call of 2026-12-18, after the note's disclosure made a done block tall on a phone.
The long PDF's session appendix prints the note whole.
A session's kind is drawn in a fixed palette slot, `KIND_SLOT`: intervals `--series-1`, tempo and threshold `--series-2`, time trial and race `--series-3`, long `--series-4`, easy and strides `--series-5`, and rest and cross-training, which are not running sessions, `--border-strong`.
The map is fixed rather than assigned in order of appearance, so a kind keeps its colour from one plan to the next.
A session the shown proposal changes, `planMath.changedSessionIds` against the accepted version, has a 1.5 px dashed outline in `--ink` on its three free sides, drawn as a border so the kind's bar stays its left edge: `--ink` reads without colour and never as a kind, which `--accent` would, since `--series-1`, the intervals slot, is the same colour.
A session whose `rules` alone differ is not marked, since its training is the same.
Today's date is set in an ink disc, and the word `Today` stands over it in place of the weekday, since the disc alone would say it by shape only.
Under the calendar a key names the colours, fills, glyphs and dashed outlines, each only when the calendar draws one, and `Paces per kilometre` when a session sets a pace.

The runs are the running activities of every activity in `planMath.planSpan`, the first week's Monday to the day after the last week's Sunday since `to` is exclusive, asked with `sport=all` and paged through `queries.everyActivity`, which requests pages at the endpoint's largest `limit` until `total` is reached; one page would silently drop the runs past it on a long plan.
`planMath.splitRuns` sets the other sports apart for the calendar's small cards, so nothing that reads the runs sees them.
`views/Plan.tsx` asks for them rather than the calendar, because the weekly distance chart reads the same runs.
It asks `GET /api/training-load` with `decay=false` over the same span, reaching back to the fitness chart's first day (`planLoadMath.fitnessFirstDay`: `FITNESS_LEAD_DAYS`, 42 days, before the plan, or the expected series' first week when that is earlier) for the fitness chart's weeks before the plan, for each run's TRIMP, estimated zone seconds and heart rate histogram, its `to` the last Sunday since that endpoint's `to` is inclusive, and `GET /api/threshold` and `GET /api/ceiling-paces` once each; the session detail, the load and the heart-rate mix read the first's runs, filed by plan week or day so the earlier runs fall out, and the fitness chart its `weeks` and `days`, and the aerobic fitness card asks `GET /api/fitness` itself and reads Garmin's own VO2max from its `device`.
While they load, the calendar says `Loading the runs` as a status on its title's line, so nothing under it moves, over sessions it already draws, and the weekly distance chart draws no run bars under the same note, since a week whose runs have not arrived would otherwise read as a week with nothing run.
When they fail, the calendar states the server's reason and the chart notes that only the plan is drawn.

**Aerobic fitness and fitness and fatigue stand side by side** where the content column holds two of 26rem, and one under the other below that (`.pair` in `Plan.module.css`).
Every chart card has one anatomy, after Runna's chart card: the title, the note where it has one, a stat row (`charts/PlanChartStats.tsx`, a `StatGroup` at the larger size in its `fit` layout, over a line of text where the plan as a whole has something to say), the key, and the plot under any status line.
**A chart waiting for an answer is as tall as it will be with it**, so the cards under it do not move when it arrives: `Loading ...` stands over the left of the plot as a status with no height of its own (`charts/PlotLoading.tsx`), a figure still to come shows `–` in its place in the stat row, and the key already names the lines to come.
A status that stays, a failure or what a version lacks, keeps its line over the plot; only the trajectory puts a failed history beside its key instead, where its lines' entries would stand.
A card still grows with its answer where it has nothing to draw before it: the load and the zones of a version that stamps nothing for them.
A card also changes height where the answer turns out to hold nothing: the zones gain `No threshold estimate yet.`, the load and the zones gain the line saying no run has heart rate, aerobic fitness gains the line saying no run has heart rate at reference pace, or gives its plot up for it with no VO2max either, a card left with nothing to show goes, and the trajectory's stat row loses the trend's two figures when the history has no trend.
The pair's two cards each take five rows of its grid as a subgrid, which seats the title, the note and the chart's parts on them (`charts/PlanChartCard.module.css`); so the two stat rows, the two keys and the two plots each start on one line; on paper the pair stacks and each card's rows are its own.
The bars of weekly distance, the weekly load, the heart-rate mix and the lead-in have rounded tops (`planChartMath.roundedTopBar`), and in the first three a bar without its partner stands centred on its week's label.
**Training done**, `components/plan/TrainingDone.tsx`, is one card for what were five until 2026-12-23: a switch picks what is measured, `Distance`, `Load`, `Zones` or `Kind`, and for distance and load, which add up, a second picks `Per week` or `Added up`.
The two are `Segmented`, so each is a named group and the arrow keys move within it, and their choice is in the URL as `?training=` and `?view=added` (`api/planSearch.ts`), absent for distance per week, kept on Progression only and replacing the entry, so back leaves the page.
**All six views are rendered and CSS hides the five not chosen**, so on paper they all print, one under the next under names of their own with the switches left off; the offline file has the switches, their choice in its fragment.
A weekly view leads with one figure, `6.4 of 39.4 km` for this week against its plan, by `planLoadMath.planMoment`: none before the plan, and what was run in all after it (`charts/planWeekStat.ts`).
**Planned and run cover the same days**, from the plan's first Monday through the Sunday of its last week (`planMath.planBounds`), in every total here and in the calendar's weeks.
A plan may hold easy runs after the race, so those days count on both sides, and `Per week` and `Added up` give the same `In all`.
What the plan holds is behind the figure's mark, `431.0 km planned, 53.0 km in the biggest week`, and stands in the open before the plan, when there is no figure to put it by.
The figure of a distance run has the shoe icon This week gives its kilometres.
Weekly distance, `charts/PlanVolume.tsx`, is per plan week a pale bar for the planned distance, `planDistance.weekDistance`, in the dashes' todo grey, beside an ink bar, the dashes' done, for the distance run; a week that has not begun has no run bar, since zero would read as a missed week.
Neither bar takes a kind's colour, since a colour means a session kind everywhere else on the page.
**Added up**, `charts/PlanAccumulated.tsx`, asked for by the maintainer on 2026-12-04, is planned against run, added up day by day from the plan's first Monday through its last week's Sunday, the planned line in the dashes' todo grey and the run line in ink, each a step line rising on the days the plan puts its amount and the runs were run, the run line ending today under a dotted `Today` rule.
Distance steps each running session's planned distance on its date, `planDistance.sessionDistance`, and an outline week's on its Sunday, against each run's distance on its local day (`planProgressMath.accumulatedDistance`).
Load steps TRIMP: the plan prices its load per week only, so each week's planned TRIMP is shared over its running sessions by their `planned_duration_s`, evenly where none states one, an outline week's on its Sunday (`planProgressMath.accumulatedLoad`); the view states over its plot how many weeks have no planned TRIMP and add none, and the assumption is in the card's `about`.
`docs/reference/plans.md`, "Planned load per session", has the rule.
The TRIMP run is the stored `trimp` of each run's `run_load` row on its `local_date`.
Other cardio's is a step line of its own in `--other-cardio`, from zero, named in the key and the readout and in none of the figures, since the plan holds none of it; tennis today does not make today's planned run count as due.
Its figure is the amount run so far against what was planned through yesterday, and through today once today has a run, so a session later in the day does not read as behind in the morning; once the plan's last week has passed the amount run in all; the line under it gives what is planned in all.
When no week has a planned load, the run line and its figure stand alone, measured against nothing, and with no run to draw either the reasons stand in place of the chart.
While the runs or their load are loading or failed, that view draws the planned line alone and says why.
When no run so far has heart rate it says so and draws no run line, and still draws the other cardio's.
**Load and zones per week** were added with heart-rate planning on 2026-11-15, each drawn from what the version stamps, so a version written before that says so in a sentence rather than drawing an empty frame.
The weekly load, `charts/PlanLoad.tsx`, draws TRIMP in weekly distance's grammar: a grey bar for the week's planned TRIMP beside an ink bar for the summed `trimp` of the runs done that week, with the week's other cardio standing on it in `--other-cardio`, filed by their `local_date` (`planLoadMath.weeklyLoad`), on a unitless ladder of three whole rules (`planChartMath.wholeLadder`).
Planned TRIMP is the week's `planned_zone_minutes` times the version's `provenance.trimp_per_minute`, zone by zone (`planLoadMath.plannedTrimp`, `planned_trimp` in Python), and is null when a zone with minutes has a null TRIMP per minute.
The chart reads the stamp and computes no metric: `trimp_per_minute` is the athlete's recent TRIMP per minute in each estimated zone, written by `plan propose`.
A run with no heart rate has a null `trimp` and adds nothing, and a begun week whose runs all lack heart rate has no run bar, as Python's `weekly_load` has it unknown rather than zero; a begun week without runs is 0.
Its figure is this week's running TRIMP against its plan, `280 of 320 TRIMP`, or alone where that week has no planned TRIMP, and is left out when its load is unknown once the runs are in, under `No run this week has heart rate, so no running load is drawn for it.` (`planWeekStat.unknownWeekText`); the heart-rate mix says the same of its zones.
The heart-rate mix, `charts/PlanZoneMix.tsx`, stacks the same weeks' minutes in zones 1-2, 3 and 4-5 (`planLoadMath.weeklyZoneMix`), planned beside run, other cardio left out: the plan in steps of grey further from the ground with each zone, and the run in the heart-rate zone ramp, `--zone-1`, `--zone-3` and `--zone-5`, each stack's top band rounded.
It never takes a workout kind's colour: a zone is not a kind, and green here would say an easy run, as it does in the lead-in and the intensity mix.
A run's minutes are the API's estimated zone seconds, from the threshold in force at that run, and are a different thing from the device zones on the activity page.
A begun week whose runs all lack heart rate has no run stack, and a begun week without runs a stack of zeros.
Its figure is this week's minutes against its plan, and its line the shares of the plan's minutes in zones 1-2 and in zones 4-5.
Both charts draw no run bars, and say why, while the runs' load is loading or failed, and when no run of the plan so far could be weighed: `No run so far has heart rate, so no running load is drawn.`, or `so no zones are drawn.` (`planLoadMath.unweighedText`).
Other cardio waits only for the load to answer, so its bars stand in the weekly load also when no run could be weighed.
Where the runs have heart rate but come from before the first threshold estimate, the mix says `No run so far has heart-rate zones` instead.
The heart-rate mix also draws none when `GET /api/threshold` has no `current` estimate, `No threshold estimate yet.`, since then no run has zones; a run's TRIMP needs no threshold, so the weekly load draws its runs regardless.
A week without zone minutes has no planned bar in either chart, and a version with none at all says `This version predates heart-rate planning.`, as an absence on its own when there is nothing run to draw either.
The weekly load says why it lacks planned bars in a sentence from `planLoadMath.plannedLoadNote`: a version with zone minutes but no `trimp_per_minute` stamp says `This version predates planned TRIMP, so no planned load is drawn.`, and one whose week plans minutes in a zone with a null TRIMP per minute says that week has no planned bar.
**Fitness and fatigue**, `charts/PlanFitness.tsx`, is a timeline from six weeks before the plan to the race.
It draws weekly means only, of fitness (CTL), fatigue (ATL) and form, measured from `GET /api/training-load`'s `weeks` and expected from the version's `provenance.expected_load.weeks`, each at the middle of the days its mean covers, counted from its Monday, so a full week sits at its Thursday and a race week ending early, or the week still running, sits earlier (`planLoadMath.fitnessSeries`); the measured race week is left out once the series runs past the race, since its mean then holds days after the race the expected race week does not; daily values are a sawtooth at a few runs a week, as `docs/reference/math/threshold-and-load.md` measures.
Fitness and fatigue share the upper panel on a ladder of three whole rules from zero (`planChartMath.wholeLadder`), and form has the lower, on rules a whole step either side of an ink zero rule (`planChartMath.signedLadder`).
The three series take the Trends view's slots, `--series-2`, `--series-3` and `--series-5`, so each keeps one colour across the app; measured is solid and expected dashed, and a series of one week is a dot.
A dotted ink rule marks the race.
The axis runs from 42 days before the plan's first Monday, or the expected series' first week when that is earlier, to the race.
Its stat row gives fitness, fatigue and form once, each named with its day, `Fitness, 13 Feb`: the newest measured day of `days` through the race, never one only decayed to (`planLoadMath.newestLoadDay`, over the `latestMeasuredDay` that Trends' load card reads, so both pages state the same three), a daily value where the lines are weekly means.
Under each stands what the stamp's `race_morning` expects of it, `43.1 expected on race morning`; with no measured day the race-morning figures stand alone.
A version without the stamp draws the measured weeks under `This version carries no expected fitness and fatigue: ...`, and a stamp that ran another goal's plan before this one says `Until 15 Mar the expected line runs the plan of five-k.`, from `bridged_from`.
While the load is loading the figures show `–` and the frame stands, even for a version that expects nothing; after it failed the chart says so and draws only what it has.

The trajectory, `charts/PlanTrajectory.tsx`, is the predicted time at the goal distance, the plan's and measured, against the target as an ink line, on an inverted time axis, faster up, on whole and half minutes (`planChartMath.timeLadder`); it replaced one point per version from each version's `provenance.snapshot` on 2026-11-16, since those snapshots were samples of the same quantity.
**Two forecasts are drawn, and the chart has to keep them apart**, since the maintainer read the trend as the race forecast on 2026-12-23 and asked why it was flat for months: the 42-day trend averages past runs, so it catches up with them and then holds level.
**The plan's race time** is what the athlete could race that day, the shown version's `expected_race_time` drawn as served: a heavier long-dashed line in `--series-4` over its range in the bands' tint, labelled at the race with its time that day, and begun with a dot, since it starts at the estimate and so often away from the trend.
Each label in the plot takes the first place that covers no line, no other label and neither date under the plot (`planChartMath.clearestBox`): the target's over its line or under it, the race time's on the side of its range away from the target's line, and nearer that line than its own only where the other side covers a label or a date, since it would read as said of the target, and the gap's over its two ends or under them, on the side away from the nearer edge first and on the other only where it fits inside the plot.
Where every place covers something, a label crosses a line rather than cover another label, and in the last days before the race the gap's may go a line under or over the labels at the race instead, the race time's before the target's.
The target's and the race time's labels keep clear of the gap's mark too: the race time's moves just past the mark on its first side, and where every place covers the mark or a label, both go short of the mark, or a line further out.
Without it the status line says why, by `missing`: no estimate, a new runner, or a version written on race day or later (`docs/reference/math/predictions.md`, "The expected race time").
`What this measures` says how the two comparisons and the three forecasts, `Could race today`, Claude's estimate and the plan's race time, differ, with the `improvement` rule and its studies (`RuleReasons`), so no figure of the rule is typed in the page.
Since 2026-12-23 it also says what `Could race today` rests on, with a link to the run (`RaceDayNote`), and of the trend (`planProgressMath.trendWords`) two rates of the best-efforts series in seconds a week: the rate the expected line moves from the newest run's day to the race (`expectedRate`), `The plan expects the trend to improve 8 s a week from here to the race.`, and the rate the series moved over the last four weeks (`bestEffortsRate`), `The trend improved 3 s a week over the last 4 weeks.`
The plan's rate is left off without an expected line, the measured one when too few runs give it (`docs/reference/math/predictions.md`, "The rate on the Plan view"), and both once the race has passed.
No rate needed to reach the target is given: the series is smoothed over 42 days and trails a breakthrough, and the expected line itself need not reach the target by race day.
`docs/reference/math/predictions.md`, "The rate on the Plan view", has the four-week fit.
The mark by `Against plan` says that the verdict goes by the trend, so this line can look more hopeful; it does only where both are.
Where the goal distance has no measured trend, and so no `Against plan`, the same sentence stands under the plot.
**The expected line**, keyed `Plan's trend`, is dashed in the best-efforts colour: the shown version's `expected_prediction` from `GET /api/plans/{goal_id}`, one time per week at its Sunday and the last at the race, started at `data_through` from the best-efforts series' value that day, else Claude's estimate for a version written before the series, else at its first week (`planMath.expectedLine`).
From that start it runs through the weeks ending after `data_through` only, because a revision keeps its ended weeks' `expected_vdot` and the line would otherwise run back from its start; a line of one point is a dot.
A version without `expected_vdot` draws no expected line and says `This version predates the plan's trend.`
**The measured lines** are `GET /api/predictions/history` at the goal distance, asked for only from 1 km to 100 km, the range the endpoint accepts: best efforts in `--series-5`, keyed `Trend`, and ordinary runs fainter in `--series-2`, named on their line rather than in the key, one point per run on its local day, broken at nulls and at gaps over 42 days as on Trends, and a run its neighbours do not join is a dot.
They start 42 days before the earlier of the plan's first week and `data_through` (`planMath.measuredFrom`), so a plan starting this week shows the line it starts from, and they reach further right as runs come in.
The best-efforts line sits in its measured band, a polygon in a 16% tint of its colour under the lines, keyed `Trend range`, which the time ladder holds; the mark by the trend's figure gives the newest band, `Two in three fall within 52:10 to 58:40.`, and `What this measures` says a move inside it is not yet progress.
The ordinary-runs line, drawn fainter, carries no band here.
While the history loads or after it failed, the chart says so and draws the two forecasts alone.
Nothing after the race is drawn, so a past goal's chart ends on its race, and its x axis runs from the first point or an earlier checkpoint to the race (`planChartMath.trajectoryDays`), its end dates carrying their years when the span crosses one (`spanEndLabels`).
**Checkpoints sit in a row of their own under the date labels**, keyed `Checkpoint` only where a narrow plot leaves out a label that does not fit, dated by their sessions and labelled with their session's title, as the calendar, This week and Key sessions name it, and the target, `3 km time trial 11:30` (`format.checkpointLabel`), a time trial or race whose title does not say its distance having it added, `All out in the park, 3 km 11:30`, a time trial's distance and a race's with steps being that of its work steps, one or several run on end, not the whole session's with its warm-up (`planMath.checkpointSessions`): a checkpoint's target is usually at another distance, so any height on the goal's time axis would claim a time it does not have, and a diamond drawn just under the slowest rule still read as a time slower than it (`planChartMath.trajectoryLayout`).
Its stat row gives the on-track card's figures (`trendStanding.ts`), the trend with its band or `No range yet.` behind its mark; and `Could race today`, the history's `race_day`, what the best recent run says could be raced now.
Behind its mark is its range, or how many past races one takes, and `Same as the trend above 10 km.` for a longer goal, whose prediction is the trend by rule; `no recent best run` stands under a `–` in the open where none stands behind it, so the row keeps its figures; one from a track run at the watch's own distance says under the chart that it may be too fast.
While the history loads each figure shows `–`, in the room of the longest it takes (`room` in `components/Stat.tsx`), so the row is as tall before the history is in as after.
After a failed load, or with no trend at the newest run, the trend's figures stay dashes; `Could race today` is left out after a failed load, and a goal whose history is never requested has no such row.
Once the history is in, a measured line or band that is not drawn keeps its entry's room in the key, hidden, so the key wraps as it did while loading; an empty history keeps none.
With three points or fewer at a phone's width, 440 px or less, and the history in, the chart is one height step down, since a few points and a target line need little height.
**The gap to the plan is marked on the day of the newest run up to the race**, the on-track card's figure: a rule from the expected line to the measured point, a hollow ink point on the expected line, and the gap in words, `4 s behind plan`; it is drawn only inside the chart's span and with an expected line.

**The key sessions**, `components/plan/KeySessions.tsx` over `keySessionMath.ts`, follow the calendar on one card, which took the place of the Target paces, Checkpoints and Quality reps cards on 2026-12-23: a table with a row for each interval, tempo and threshold session, time trial, race and checkpoint written out, in date order, and the race last while no session is written for it.
The goal's pace, which the paces are read against, is at the card's head behind a stopwatch (`components/Icon.tsx`), `Target pace 5:00/km`.
A row is the session's title, a button whose press area covers the row and opens its dialog, behind the bar of its kind, over its day and one word on where it stands, `3 Sep, in 5 days`; then `Pace /km`, each distinct range its work steps ask for on its own line in step order, or for a trial or the race one range from the slowest pacing step to the fastest, `Target`, and `Ran`, with a dash for none.
**A row decided is marked with the calendar's glyph**, `VerdictGlyph.tsx`, before its word: `✗ missed`, `½ partial`, `→ moved`, `⇄ replaced`, and a tick for one done, whose word is a screen reader's alone, as on the calendar.
**`Target` is a time**, a checkpoint's `target_time_s` or the goal's for the race; a time trial no checkpoint names has none.
**A checkpoint's `Ran` is Claude's `result_time_s`**, recorded at the revision after the checkpoint was run, with its margin beside the day, `5 s inside target` or `12 s outside target`, also when it was run in part, and the race's is the goal's result.
Until then a run checkpoint or race reads `run, no time`; the card's explanation says a revision, in Plan with Claude or with `/training-plan` by the same rule as the countdown's, records the time, which `propose` requires of a checkpoint judged `done` (check 26 in `plans.md`), and that one run only in part need not carry a time.
The card takes no time from the laps: a time read off the lap presses was built and dropped on 2026-12-05, since each review round found another lap pattern that gave a wrong time with no error.
**A quality session's `Ran` is how many reps ran inside their own step's pace range**, `4 of 5`, never a percentage.
A rep is judged exactly as the session dialog judges it, so the two never disagree: a session run in any form (`planMath.isDone`, Claude's `partial` included) compares the runs it counts (`countedRuns`), the one run's laps are lined up against its steps (`lapsRunId`, `alignLaps`), and each rep of a work step with a `speed` is in range when its pace lies inside the range as both are printed (`judgeStep`, `repCounts`).
A work step held by heart rate alone adds no rep.
**A session whose reps cannot be set against the laps is not judged, never missed**: `Ran` is a dash and the row says `reps not judged`, the dialog why.
The laps come from `GET /api/activities/{id}/laps` per run, `keyLapsIds`, the requests the dialogs make, so the offline snapshot already holds them.
What a row waits for is said in the row, `loading its run`, `its run could not be loaded`, `loading its laps` or `its laps could not be loaded`, so the card keeps its height and a past session never reads as not run while the runs are on their way.
The weekly intensity mix, `charts/PlanIntensity.tsx`, stacks each week's planned distance as easy, quality and race or trial, `planShapeMath.sessionMix`: the work steps of intervals, tempo and threshold are quality, those of a time trial or race are race, and everything else is easy, every step of an easy, long or strides session included.
Each step counts the metres `planDistance.stepDistances` gives it, the rule "Distances" in `plans.md` states, so a tempo held by heart rate alone still counts as quality and a session adds up to the distance the calendar and weekly distance give it.
A session with no steps is easy running: its `planned_distance_m`, else its `planned_duration_s` at the plan's easy speed, so a session written as 40 minutes easy still counts.
An outline week is one hatched bar of its planned distance, "Not yet detailed".
Its figure is this week's planned distance and what kind of running it is, `all easy` or the kilometres of each, and its line the kilometres of each over the detailed weeks.
Weekly distance, the weekly load, the heart-rate mix and the intensity mix label their weeks `W1` to `Wn`, `W1` and every `k`th week after it, `k` the smallest stride that keeps the widest label clear of the next (`planChartMath.weekStride`), so a long plan on a phone labels a scale rather than printing the numbers over each other.
The lead-in and the intensity mix colour by the calendar's own `KIND_SLOT`, through `sessionMarks.kindSlotClass`.
**The eight weeks before the plan**, `charts/PlanLeadIn.tsx`, asked for by the maintainer on 2026-11-15 for the context the plan starts from, stack the run distance of each Monday week before the plan's first week by the app's effort tags, filed by local calendar day: a run takes the first of `long_run` (`--series-4`), `all_out` (`--series-3`), `intervals` (`--series-1`), then `steady` or `easy` (`--series-5`), and a run with no effort tag is unclassified in `--border-strong` (`planShapeMath.runCategory`).
A week holding a run with `pr_distance_keys` has an ink marker labelled with that run's distance.
Each run's category is read from `summary.effort_tags` on the one `/api/activities` list `components/plan/LeadIn.tsx` asks for, so the chart draws as soon as that list arrives, with no request per run.
**It is folded under one line**, `components/plan/LeadIn.tsx`: `43.7 km and 4 runs a week, longest 24.3 km, 4 quality sessions`, averaged over all eight weeks, empty ones included, which opens to what the chart shows and the chart, and prints open.
It is titled "Your last 8 weeks" until the plan's first week begins and "The 8 weeks before the plan" after; while the runs load and after they failed, the line says so and there is nothing to open, and with no run in the weeks the card is not drawn.
Every chart on the page but the phase strip is plain SVG whose `viewBox` is the panel's measured width, as `ProgressionScatter` is, so one coordinate unit is one CSS pixel, and every one states each value it draws in its accessible name.

**The All plans tab lists every goal**, `components/plan/AllPlans.tsx`, which replaced the page's History card, one goal's versions, and its Other goals card, a link to each other goal, at the maintainer's ask on 2026-12-18.
It is one card with a row per goal, titled as its goal line is, `5 km under 25:00`, beside its status and over its race date, the active goal first and the rest in `GET /api/plans`' order, newest goal first; its versions come from `GET /api/plans/{goal_id}`, the request the page makes for the goal it shows, so that goal's row draws from the same cache entry, and a row whose request is on its way or failed says so.
`PlanHistory` lists one goal's versions, rejected and withdrawn ones included, each a link to `?version=N`: the version in force as one line, `Version 3, 14 August: the first change`, the accepted one, else the proposed one, else the newest with its status named; a proposal waiting beside an accepted version on a line of its own under it, `Version 4 (proposed), ...`; and the rest folded into a disclosure, open from the start when the version on screen is one of them.
The fold says `2 older versions`, or `2 other versions` when one of them is newer than the version in force, as a withdrawn one can be.
The folded rows, `PlanRow`, are laid out as Runna's estimated race times: the version's number in a round badge, filled in ink for the version on screen, `Version 2` and its date in bold over its first change, then its status as a word in a pill and a chevron.
Each status's pill is drawn its own way, so no two states read alike without colour: in force filled ink, awaiting a decision an ink outline, replaced or archived a quiet fill, and withdrawn or rejected a dashed outline.
On paper, in both PDFs, the fold prints open through the `::details-content` rule the verdict's reasoning uses, so the PDF lists every version.
The snapshot leaves the tab out, since it holds one goal.

The view prints to A4 through the browser's "Save as PDF", with a print stylesheet, in two lengths asked for by the maintainer on 2026-11-15: `As shown` and `With every session` in the plan card's menu, `components/plan/printPlan.ts`.
`As shown` prints the page as it is on screen, every tab one after the next in the bar's order, without the bar; `With every session` adds the session details below and prints the verdict's reasoning although it is closed.
The button sets `data-plan-print="full"` on `<html>` for the long one and the stylesheets that add its sections match that attribute; it is removed on `afterprint`, not when `print()` returns, since some mobile browsers return before the dialog closes.
A print from the browser's own menu sets no attribute and so prints the short one, the page as it looks.
For the one print the document's title, the PDF's default file name, is `Plan, 10 km under 50:00`, `Plan, 10 km under 50:00, every session` or `Plan, 10 km under 50:00, week of 31 Aug`, so the files do not overwrite each other.
After the calendar, a "Session details" section that is `display: none` on screen and in the short PDF gives every written-out session's detail in date order, `planMath.sessionEntries`, so the long PDF holds each session's instructions; an open detail does not print.
**A session flows across pages on paper**, in the long PDF and the week PDF alike: kept whole on a page, a session longer than what was left of the page before it opened on a fresh page and left the rest of that page blank, and the longest split anyway.
What reads as one is kept together instead: a chart card, a session's head with its profile, a step table, each part's name with what it names, a description's blocks, a version row, and the feasibility scale with its verdict, the reasoning's name with its text.
Holding a session's head to its steps as well moved the next session whole onto a new page and left half the page before it blank, so the two may part.

**The next week comes out on its own**, asked for by the maintainer on 2026-11-15 for the Sunday routine of ingesting, revising with `/training-plan` and taking the coming week along.
`planMath.nextWeek` picks the first week of the shown version whose Monday is after today, so on a Sunday the week starting the next day, and gives null when that week is an outline or no week starts after today.
With a week, the menu has a second pair under the plan's PDFs, `Week of 31 Aug`: `PDF` and `Copy as text`; without one it has none, since either would hold no sessions.
`PDF` prints `printPlan`'s `week` mode: `Plan.module.css` hides every tab but Summary, and every part but those marked `data-plan-week`, the goal line, the on-track and plan cards, set side by side so the week keeps to two pages, and the week section, and `WeekAppendix` in `SessionDetail.tsx`, `display: none` otherwise, shows the week's phase, focus and planned distance and each of its sessions through `SessionDetail`.
The week's card opens with `components/plan/WeekLoad.tsx`: a table of fitness (CTL), fatigue (ATL) and form at the week's start, the end of the Sunday before, and its expected end, the end of its Sunday or `Race morning` in the race week, read from the version's `expected_load.weeks[].start` and `.end` (`planLoadMath.weekLoad`); beside it `PlanFitness` in its `compact` form, without the stat row and with shorter panels, shading the week with its start and end marked as dots at the band's edges; and under both, across the full width, Claude's `load_note`.
The table sits at its own width and the chart takes the rest, from 40rem up and on paper, and the block is kept whole on the first page.
A version without the stamp, or with a stamp written before weeks carried their start and end, shows the note alone, and one with neither shows nothing.
`Copy as text` writes `weekText.weekText` to the clipboard: the goal and the week's dates, the phase line, the week's load line, `Fitness (CTL) 56.0 -> 57.6, fatigue (ATL) 68.8 -> 66.0, form -12.8 -> -8.4.`, and Claude's note when the version has them, then a block per session with its day, kind, title, planned distance and duration, Claude's description as written, and its steps through the formatters `SessionDetail`'s step rows use.
The button reads `Copied` or `Copy failed` for 3 s: `navigator.clipboard` is undefined outside a secure origin, such as the server reached by a LAN address over plain HTTP, and can refuse a write, and both say `Copy failed`.

**Perceived effort** is, with a track run's lanes, what the app writes: how hard a run felt, 1 to 10 with an optional note, stored in the athlete log by `PUT` and `DELETE /api/activities/{id}/effort` (`docs/reference/api.md`, "Run efforts"), the same log `activity-analysis log effort` writes and `plan context` reads.
Asked for by the maintainer on 2026-12-13, after a check-in at which answering a list of runs in a Claude Code chat was awkward enough that every run went unrated.
`components/EffortPicker.tsx` is the control: ten buttons, the logged one pressed, `Very easy` and `Maximal` under the ends, a note field and `Remove`.
One tap stores a value with the note as typed; the note alone is saved by `Save note` or Enter once the run has a value, and on the activity page by `Done` or Enter, which stores what is not stored yet, stays open while a write is on its way or has failed, and closes once it is stored; the tapped value shows pressed while the write is on its way and the buttons wait, so a second tap cannot race the first; `Saved` or `Removed` follows on a `role="status"` line, and a failed write states the server's reason.
Ten across where each value gets 44 px, two rows of five below a 30rem box (a container query), so every phone gets two rows; `tests/effort.spec.ts` checks the two rows, the 44 px and no sideways scroll at 360 px.
It draws in three places, each with the scale's explanation behind the mark `What the numbers mean` by its title (`components/RunEffort.tsx`'s `EFFORT_ABOUT`): a `How it felt` section under the activity page's header, on runs only, which says a rated run in one line, `6 of 10, moderate`, with its note and a `Change` button that opens the control, and shows the control at once on a run with none; a `How it felt` card in a done session's dialog, one control per run the session counts; and the Plan view's `How the runs felt` card (`components/plan/PlanEfforts.tsx`), on Summary, under the next session on a phone and last in the right column on a desktop.
That card lists each run with no effort after the goal's newest version's `data_through`, the check-in's "since the last revision" (`planEffortMath.lastRevision`), and each earlier run of the last 28 days (`UNRATED_DAYS`) with none, so a run an earlier check-in skipped stays on it until it is rated (`planEffortMath.runsToRate`).
Each is listed oldest first with the session planned that day and the effort it was planned at, read from its work step's note such as `7-8/10` (`planEffortMath.plannedEffort`), and the title's line counts them.
A run leaves the card once it has an effort, set there or on its own page, and returns if that effort is removed; a rating tapped wrongly is corrected on the run's page.
It draws nothing for a closed or archived goal or once no run is left to rate.
**A track run without a lane is asked for it there too**, and in the session's dialog beside the effort: `components/TrackLanes.tsx`'s `LanePrompt`, the run page's own form.
It asks only when a lane could be used, so not for a run with an official distance or a trace that measured no rep, and it can be left unanswered: on the card it stands above the effort, and a run rated without a lane leaves as any other does.
All three read `GET /api/efforts`, one query, which `api/efforts.ts` sets to the server's answer and invalidates after each write, so a value set in one place shows in the others without a reload under `staleTime: Infinity`.
`api/writes.ts`'s `WritesContext` says whether the page can write; the plan snapshot sets it false around the view, so it neither draws the controls nor asks for the efforts, and never carries the log, which is health data.
`EffortPicker.test.tsx`, `planEffortMath.test.ts`, the effort tests in `Plan.test.tsx`, `ActivityDetail.test.tsx` and `SnapshotApp.test.tsx`, and `tests/effort.spec.ts` cover it, the last setting an effort in a session's dialog, reading it on the run's page reached by its card, saving a note with `Done` across a reload and removing it.

**Track lanes** is the `Average lane` section on the activity page of a run whose `surface` is `track`: `components/TrackLanes.tsx`, over `GET`, `PUT` and `DELETE /api/activities/{id}/track-lanes` (`docs/reference/api.md`, "Track lanes").
Two `SelectField`s, `Reps` and `Rest`, offer lanes 1 to 8 in halves; `Reps` has none chosen until the athlete picks one, and `Rest` starts at 7.5.
`Save` stores both, and `Remove` stands in its place while the choice is the stored one.
**Before a save the form names the records it would touch**, from `GET /api/activities/{id}/track-lanes/records`: those the run holds, whose times change, and those it may set.
`Save` stays disabled until that answer is in, so a quick press cannot outrun the warning; when it cannot be read the form says so and lets the save through.
`Remove` says the same of removing.
Under them, in the open, the section says what the lanes do to the distance on the track and to the run, and any warning about an unlikely rep lane.
**A save changes no number on the page**, since the next `recompute` does, so the section says that the lanes are saved and not in the page's numbers yet, and how to get them there; a removal says the page still shows the corrected ones.
How a lane changes a distance, what counts as a rep and what follows from it are behind the mark `What the lanes change` by the section's title.
`TrackLanes.test.tsx`, the lane tests in `ActivityDetail.test.tsx` and `Activities.test.tsx`, and `tests/trackLanes.spec.ts` cover it, the last at 360 px.

**The plan snapshot** is the Plan view as one HTML file for the phone, which `activity-analysis plan snapshot` writes; `docs/reference/plans.md`, "The plan on the phone", has the command, the Google Drive delivery and the request list Python computes.
It is the app's own `views/Plan.tsx`, built a second time from `plan-snapshot.html` and `src/snapshot/main.tsx` by `vite.snapshot.config.ts`, so no Plan component knows it exists.
`src/snapshot/main.tsx` puts `snapshotMiddleware` (`snapshotData.ts`) on the one `openapi-fetch` client before rendering, and the middleware answers every request from the responses embedded in the page's `<script type="application/json" id="plan-snapshot-data">`, keyed by `requestKey`: the path and the query parameters sorted.
**The path is read below the root `/` resolves to in the request's own URL, not from its first slash**: the app asks for `/api/...`, the browser resolves it against the page's `file:` or `content:` URL, and the URL standard keeps a Windows drive letter there, so a snapshot double-clicked in a Windows Downloads folder asks for `file:///C:/api/plans`.
Keying from the first slash made that `/C:/api/plans` and every request a miss, until 2026-11-17.
Chromium on Linux drops the drive letter, so the Playwright suite cannot show this; `snapshotData.dom.test.ts` resolves the requests against Windows, Android file and Android `content:` page URLs instead.
A request the snapshot does not hold is answered 503, `this snapshot does not hold <key>`, which the Plan view states in place of what it would draw.
`snapshotRouter.tsx` routes with hash history, since a page opened from a file can change only its fragment, so a session's `?session=` and the tab's `?tab=` sit in the fragment and the phone's back button closes the one and steps back through the other.
The snapshot offers Summary, Progression and Schedule, its tab bar pinned to the bottom of the screen: `SnapshotPlan` draws `Plan` with `allPlans={false}` and `tabsAt="bottom"`, and `Plan` opens a `?tab=plans` on Summary, as it does any tab it does not offer, since that tab would ask for every goal.
The data names the version it holds requests for, `version`, the one `planMath.shownVersion` picks with no `?version=N`: a `?version=N` for another, or for a number no version has, is dropped from the fragment by the goal route's `beforeLoad`, so the page shows that version, as the app does for an unknown number.
`/` and `/plan` open the embedded goal, and `/plan/method` the app's own page from the embedded rules; every other route, a run chip's or another sport's activity or another goal, is `NotInSnapshot`, linking back.
`SnapshotShell` is the shell's content column without the tab bar, under a line of caption type, `Snapshot written 16 November 2026, 21:04 · runs through 15 November 2026`, read from the PC's wall clock in `generated_at` so the phone's zone does not move it.
That line ends in a `Theme` button (`ThemeMenu.tsx`), which opens the app's own `ThemeControl` over the page: floated and one line tall, it leaves the plan where it stood at 320 and 390 px, which `planSnapshot.spec.ts` checks, and it is left off paper.
**The template loads nothing**: a page opened from a file cannot load a second module, so the build is one chunk (`codeSplitting: false`), every asset is a data URL (`assetsInlineLimit: () => true`), and the config's `inlineIntoPage` plugin moves the script and stylesheet into the page and fails the build on any other file it would load.
In the inlined script `</script` and `<!--` are written with `\x3C` for the `<`, which reads the same in a string, a template or a regular expression; measured 2026-11-16, the template is 706 kB, about 300 kB gzipped, and no MapLibre.
`requestContract.json` and `planRequests.test.tsx` hold the view to the requests Python embeds, and `tests/planSnapshot.spec.ts` builds the template, writes the e2e store's plan and opens it from `file://` at a phone's size, asserting it asks nothing of the network.

The phone tab bar shows four tabs and More, which opens a sheet over the bar holding Distributions, Territory, Plan and the theme; the desktop rail shows all seven, with the theme at its foot, and scrolls in a window shorter than itself.
Seven labels do not fit a 360 px bar at a readable size: six already needed 8 px side padding, `--text-tab` at 10 px and two columns widened past their share (`components/TabBar.module.css`).
The three links are one set at both widths, `display: none` on a phone until More opens them and `display: contents` in the rail, so the DOM order is the reading order everywhere.

### The planning chat

`web/src/planner/` is the panel the Plan view opens to plan with Claude, under `serve --planner`; `docs/reference/plans.md`, "The planning chat", has the server side.

**Only the app offers it.**
`PlannerProvider`, in `main.tsx` around the router, holds the conversation and asks `GET /api/planner` whether the server runs the planner; `usePlanner()` returns null without it.
The plan snapshot and the view tests render `Plan` without the provider, so they draw no chat button, no buttons on a proposal, and make no planner request: the snapshot's request contract, `snapshot/requestContract.json`, is unchanged.
A server answering 404 is a plain `serve`, and the proposal then names the command; the panel says to start the server with `--planner`.
A server without a key leaves the buttons, which need none, and the panel says where the key goes.

**The conversation outlives the panel.**
It is held by the provider, so closing the panel or moving to another view loses nothing, and its id is kept in `sessionStorage`, so a reload restores it from `GET /api/planner/sessions/{id}`.
`chatLog.ts` turns the server's numbered events into the lines drawn, dropping an event it has applied, so a stream and a restore that overlap draw each line once.
A message is posted with `fetch` and its NDJSON response read line by line (`plannerApi.ts`); a stream cut before `turn_end` is followed from the last event through `GET .../events`.
A 404 from either means the server dropped the conversation, as a restart does: the panel clears it, says so, and the next message starts a new one.
When a running turn cannot be followed for another reason, the panel shows why and New conversation stays enabled.
A tool call that wrote and a decision by the buttons mark every cached response stale (`refreshStore`), the one place the app refetches what `staleTime: Infinity` keeps.

**Its layout** is a bottom sheet over the page on a phone, 85% of the screen tall at most, and from 64rem, the narrowest window that leaves the plan's four tabs their room, a 26rem column at the window's right edge, full height, for which `:root[data-planner-open]` pads the page's `main` so the plan stays beside it.
Docked in a window narrower than 86rem, the chat leaves the plan less than the desktop layouts need, so the cards take their phone layouts: each `@media (min-width: 60rem)` layout of a plan card also asks `@container plan-cards (min-width: 40rem)`, the boxes `Plan.module.css` marks, and `Plan.tsx`, placing the runs to rate, asks `DESKTOP_BESIDE_CHAT_QUERY` in place of `DESKTOP_LAYOUT_QUERY`.
A new desktop layout on a plan card needs both conditions.
`PlannerPanel` sets that attribute while it is mounted and removes it when it unmounts, so a view the panel is not drawn on, such as Trends after leaving `/plan` with the chat open, keeps its whole width.
What the chat is, which model and key it runs on, what it sends to Anthropic and how the cost is counted are behind the mark `About this chat` by the panel's title.
A tool step is one line, its result's summary, opening to the tool's output; while it runs, the line says what it is doing.
The running cost, `This session: about $X`, is under the reply box.
`tests/planner.spec.ts` drives a turn end to end against a stand-in for the Claude API that `scripts/e2e-api-server.mjs` serves locally.
It also checks that every tab opens with the button and the proposal in reach on a phone, that a switch of tab keeps the chat and a half-written reply, and the plan's layout beside the chat at 1024, 1280 and 1440 px.

## The shared primitives, and how a new screen uses them

Every screen uses at least one of the small components in `components/` described here, the Plan `Stat`, `Segmented` and `About`, and a new one should reach for these before writing markup of its own.
They exist because the same shape was being rebuilt per view: the badge had three copies before `Badge` and the stat block had one per screen before `Stat`.
Each of the first four and `About` has its own unit test, and none of the shared components formats anything - everything passed in has already been through `src/format`.

**`Stat` and `StatGroup` (`components/Stat.tsx`)** are a label over a value, and the row or grid they sit in, and the app's one build of that shape: Overview, Activities, the activity and route pages, Territory's counts, Trends and the Plan cards draw it.
**A row aligns on its numbers.**
The group sets `align-items: baseline` and the label has `contain: layout`, which leaves it without a baseline, so a stat's baseline is its number's: a label that wraps grows upwards, every label ends on one line, and the numbers stand on the next.
There are two sizes, `size="lg"` at 24 px for a figure that heads its section or card and 18 px otherwise, and one unit style, dim at `--text-small` beside either.
`layout` places the stats: `shares`, the default, is the six-track grid; `fit` puts as many on a line as their numbers leave room for; `columns` takes the caller's `--stat-columns`, for a row over a table's own columns.
Territory's claimed ground is not a stat and keeps its own style, since it stands alone at the head of its page rather than as a figure in a row; its unit is still `Stat`'s.
`StatGroup` is the `<dl>`; `Stat` is one `<dt>` plus one or more `<dd>`s inside a wrapping `<div>`, which is the only shape a `<dl>` group may take, and a `<dd>` plus a `<p>` is not that - some browsers reparent or drop it.
A `Stat` must be a child of a `StatGroup`.
`share` decides the cell - `third` by default, then `half` and `full`.
**Thirds and halves do not share their interior edges**, only a row's outer ones, so a group that mixes them lands the same component on a different column in each row and reads as two grids stacked.
`value` takes either a `Measure` from `src/format`, which keeps the unit apart so it gets its own element, or a bare string for a value with no unit to separate; to add a formatter that feeds it, return a `Measure` and make the existing string formatter `measureText` over it, the way `distance` is `measureText(distanceMeasure(...))`, which keeps one implementation per conversion.
`detail` is the optional quiet line under the number, or a list with one line each.
`icon` draws one of `components/Icon.tsx`'s line icons before the label, 16 px in the smaller size and 18 px in the larger.
That file is the app's one icon set beside the shell's own: inline SVG on a 24-unit grid, 1.75 wide, `currentColor` and `aria-hidden`, since the label names the figure.
A figure gets one where the icon is recognised without being learned: distance, pace, time, heart rate, cadence, ascent, the streaks and the plan's counts.
The Activities cards and a session's figures over their table carry none, and a plan chart card only its lone distance figure.
**A row on the Plan has an icon on every label or on none**, so a figure without one does not read as a lesser one.
`change` is the figure against an earlier one, an arrow, the signed amount in ink (`format.signedAmount`) and what it is against in words.
**It is neutral ink both ways**, never green or red: more distance is not better by itself, and where one way is, as for heart rate at a pace, the words say so.
`sentence` sets a value that is words in place of a number at body size.
A value wider than its column wraps, except in `fit`, where the figure takes the room its number needs.
**There is no card** - no fill, no border, no radius, no padding - and a screen that wants one changes this file rather than overriding it locally.
The value is set in `proportional-nums` on purpose: a stat value is a headline number rather than a column entry, and tabular figures buy alignment at the cost of fitting, which is the wrong trade when nothing is being aligned.
**Digits that stack in a column are set in `--font-figures`**, or the `.figures` class in `theme/global.css`, never `font-variant-numeric: tabular-nums`: Schibsted Grotesk's own tabular figures widen the period, comma, colon and percent sign to a digit's width too, which printed `1 : 23 : 45`.
`--font-figures` ranges the feature over the digits alone, `@font-face` with `unicode-range`, so times line up and read `1:23:45`; `tests/controls.spec.ts` measures both.
That covers the right-aligned columns of `RowList`, the predictions table and the territory list, chart ladders, the splits, zone and decoupling tables and the calendar's day numbers.
**A lone number is `proportional-nums`**, in a chart or outside one: a target's label, a session's stat row, a range filter's readout, a place's area on the map.
Nothing is in a typewriter font but a command or a file path, in `<code>` or `<pre>`.

**Capitals are for table heads and `RowList` bands**, all at `--tracking-caps`; every other label is in lower case.
A week's distance, run or planned, has one decimal, and a count, a minute total or a TRIMP total over 999 has its thousands marked, `format.wholeNumber`.
No line is held open for a caption a stat does not have: captions start under the shared line of numbers, so a row is as tall as its tallest stat, and rows stand 16 px apart.
**No screen overrides `Stat` locally**: a screen that needs something else gets a prop, not a rule reaching into its element structure.
Print is the exception, where `SessionDetail` narrows the tokens around its row to keep the week PDF's page count.

**`Card` (`components/Card.tsx`)** is the block of the Plan, Overview, Records, Trends and Distributions: a `<section>` on a `--raised` surface with a 16 px radius and a soft shadow of `--shadow` for its edge.
Its title is the `<h2>` the page's outline needs, with an optional dim `note` under it, an optional `aside` at the far end of the title's line, an optional `id` another page links to, `/trends#decoupling`, and an optional `about`, the card's explanation behind the information mark by its title.
`Card.module.css` records the measurements behind the padding, radius, shadow and type.
`CardSurface` is the same surface without a title, a `<div>`, for a block whose heading is not an `<h2>` or that has none.
`CardStack` is the page of cards and `CardStackHead` its `<h1>` with whatever stands beside it on the ground, the period on Trends and on Records.
On a phone the stack cancels the part of the shell's 24 px gutter beyond 16 px, so the cards stand 16 px from the screen's edges and their text, like the page's title, 32 px in; on paper there is no gutter to cancel.
`CardGrid` sets cards side by side, as many columns as fit at its `min` width, 20rem unless a block asks for another, and every card is full width unless a block puts it in one.
A card's padding is 16 px, and 24 px from 60rem; so is `--card-gap`, the page's one gap, between cards and between a grid's columns.
A card restates `--gutter` and `--bleed` as its own padding, so what bleeds on a flat page, a row of pills or a `RowList` band, reaches the card's edge and no further.
**A chart's label halo, hollow point or band hairline knocks out against `--surface`**: `--page` on the page, the card's `--raised` inside a card, and a calendar session's tint inside its block.
A canvas chart reads it from its own element while drawing, `cssVar('--surface', u.root)`, since the document's value is the page's.
**On paper a card is a section, not a box**, `Card` and `CardSurface` alike: a hairline rule over it and no padding box, radius, shadow or background, since a long card, the calendar or the session details, runs over a page break, and a frame cut open at the page's edge reads as broken; the tints inside the cards carry the colour.
The Activities feed is one card that takes the surface alone, `composes: surface`, with its own padding.
`tests/cards.spec.ts` holds the chart pages to the Plan's card and text edge on the production build, and every chart inside its card at 390, 1024 and 1440 px.

**`Section` (`components/Section.tsx`)** is the flat counterpart, for the views laid out around a map, Territory and Route: a `<section>`, the `<h2>` the view needs anyway, an optional caption-sized `note`, and the children.
`note` is a caption rather than a heading; an `<h3>` there would put a caption into the document outline.
An optional `aside` is a key to what the block draws, right-aligned on the title's line and wrapping under it when the line is too narrow, `StreamPanel`'s heading row; Territory's Growth section keys its run ticks there.
`divided` draws the full-bleed rule **above** the section, so set it on every section after the first: the rule belongs to the section under it, and adding or removing a section then never makes a neighbour wrong.
The rule is a `::before` positioned to `--bleed` on both sides, so it reaches past the shell's gutter without the section's children having to add the gutter back.
`views/ActivityDetail.tsx` cannot use the component, because every section there is a named region carrying `aria-labelledby`, so it does `composes: divided from '../components/Section.module.css'` instead - share the rule rather than restating it.

**`RowList` and `Row` (`components/RowList.tsx`)** are a grouped list: `RowList` renders the `<section>`, the full-bleed band in capitals as its `<h2>`, and the `<ol>`; `Row` renders one `<li>` with a required `label` and `value`, and optional `meta`, `detail` and `link`.
`link` is TanStack's own `LinkProps` spread onto a `<Link>`, and without it the row renders as a `<span>` and draws **no chevron** - the chevron means the row goes somewhere, and a row that goes nowhere must not have one.
`meta` is a `ReactNode[]` rather than a string, because the component interleaves the `aria-hidden` middots itself so no caller composes punctuation into a value.
It is positional: slot two is the same fact on every row of a list, and a row with nothing to say in one slot passes `null` there rather than dropping the entry and shifting every later fragment left, so the column grid keeps the empty cell and the columns stay aligned down the page.
An empty slot draws no fragment and no separator on either side of itself; **`NO_VALUE` is not an empty slot**, because "– bpm" says the heart rate is missing, which is a fact about the effort and keeps its middots.
Two rules for a caller: keep `meta` to the same number of fragments on every row of one list, or the desktop columns will not line up, and keep each fragment short enough not to wrap at the width it is drawn at.
From 60rem `meta` sits beside the label, and from 80rem `detail` sits beside the value rather than under it, but only the grid changes - the DOM order, the reading order and the accessible name are identical at every width, which is what anything selecting inside a row can rely on.
Each row is its own grid, so the value column has a stated minimum width from 60rem and the detail column one from 80rem; sized by their content, the meta columns started in a different place on every row.
Below 60rem `meta` is a wrapped run of text, and from 60rem it is aligned columns.
A wrapped line never starts with a middot: every fragment holds a slot for one, and the run is pulled left by that width and clipped, so the dot of whatever starts a line falls outside.
Records' rows, which are not `RowList`'s, do the same (`components/records/records.module.css`), and `tests/lists.spec.ts` checks them.

**`Badge` (`components/Badge.tsx`)** is a token-only pill in one of two tones, and it replaced three copies of the same thing.
The tones split on meaning rather than on variety: `accent` for something to notice - a record, an effort tag - and `quiet` for a caveat about the data, such as a treadmill run having no GPS and an uncalibrated distance.
The record badge is `--accent` rather than `--series-5`, because spending an entry of a fixed-order, CVD-validated categorical palette on interface chrome is how that order stops meaning anything.
It uppercases nothing: the list it replaced had to fight its own `text-transform` back off with a local `text-transform: none` so that `400m` did not render as `400M`.

**`RouteHero` (`components/RouteHero.tsx`)** is a route as a screen's hero: the region, named from a visually hidden `Route` heading, the picture, and a square placeholder while `trace` is `null`.
The picture is `RouteMap` over a covering basemap area and the bare `Route` otherwise, with the lazy chunk, `Suspense` and the error boundary that make the bare trace every fallback.
It owns the band's surface - `--raised`, `overflow: hidden` and `--hero-inset` - and takes the screen's placement through `className`: the bleed, the desktop grid cell and the top reclaim depend on what else is on the screen.
`children` float over the picture, which is where both views put their way back.
The activity view and the route view both render it, and it is tested through those two views' tests rather than its own.
Its pending text is `Loading the map…`, apart from the route view's page-level `Loading the route…`, so a reader can tell which of the two is still in flight.

**`BackControl` (`components/BackControl.tsx`)** is the deep views' way back: a history-back named `Back` when there is history behind the view, and otherwise a link to `fallbackTo` named `fallbackLabel`.
`floating` sets it on `RouteHero`'s `--hero-inset`, and without it the control stands in the flow above the title.
Like `RouteHero`, it is tested through the activity view's and the route view's tests.

**A control that picks one of a set has three shapes**: tabs, when the choice changes the view under it; joined buttons, for up to four options; pills, for a longer list that scrolls.
Each is drawn `--control-height`, 36 px, tall inside a `--touch-target`, 44 px, touch area, and marks the choice with the accent ink, an accent ring and an accent tint, none of which resizes it.
`tests/controls.spec.ts` measures both heights.
The exceptions are the switches that float on a map, the 1 to 10 effort scale and the app's own tab bar.

**`Pills` (`components/Pills.tsx`)** is a `<fieldset>` of radios in a full-bleed row that scrolls sideways and brings the chosen pill into view, once when the options arrive and again when the choice changes; `PillButtons` and `PillButton` are the same row and pill as buttons, for the Activities sort, where pressing the active one reverses it.

**`Tabs.module.css`** is the look of the Plan's and Trends' tabs, which are links; the splits' switch is a `Segmented`.

**`SelectField` and `InputField` (`components/Field.tsx`)** are a labelled select and input, and **`Checkbox` (`components/Checkbox.tsx`)** the one check box.

**`Status` (`components/Status.tsx`)** is the quiet line for a page or a block that is loading, or an alert with `failed`.
**Every page keeps its `<h1>` over it**: `Overview`, `Records`, `Activity`, `Route`, `Plan` and the rest, held by `views/pageStates.test.tsx`; an address no view has is `views/NotFound.tsx`, a title and a link to the Overview.

**`Segmented` (`components/Segmented.tsx`)** is one of a few options as joined radio segments, `--control-height` tall as the selects beside them are, in a `fieldset`, so the group has a name, the arrow keys move within it, and `disabled` on the fieldset disables every segment while keeping the checked one visible.
`legendHidden` keeps the legend for a screen reader only, where the group sits on a title's line that names it.
Distributions uses it for its bar measure and days, the Plan's Training done for its two switches, the Overview for its time in zone grouping and scale, the activity page for its splits, and How your plan is made for its race distances on a phone; it is tested through those views.

**`About` (`components/About.tsx`)** is the information mark, a small `i` in a ring by the title or the figure it explains, and the pop-up behind it.
**Every view puts its explanations behind it, and no view builds a pop-up of its own**, asked for by the maintainer on 2026-12-25 to clear the pages of standing text; until then an explanation was a disclosure at the foot of its card.
A `Card`, a `Section` and a `Stat` take an `about`, a string for one paragraph or any content, and an `aboutName`, `What this measures` unless the text answers something narrower, such as `What counts, and why`; a figure's is `About` and its label.
`AboutHeading` is a heading with a mark, `Marked` any other label with one, and `useAbout` gives the mark and the text apart, for a caller that prints the text elsewhere than by the mark.

**What goes behind it** is what a reader does not need at every look: what a number is and how it is computed, which runs it covers, its range and how far to trust it, a reading guide, and when it was made.
**What stays in the open** is:

- titles, headline numbers, axis labels, keys, units and controls;
- a verdict, a stop rule and a training rule the plan breaks on purpose;
- empty states and errors, and anything about this athlete's data being missing, wrong, old or not loaded, but for the two the maintainer put behind the mark, a best run on a track that may be too fast and the estimated share of the load, also where the same sentence is behind the mark in its ordinary state: the plan's version line comes into the open once it is over a week old, not yet accepted or written from no run.

**What folds in place instead**, in a native `<details>`, is the page's own content, a list to work through or anything holding controls: `Why this verdict`, `Read the description`, the weeks of the calendar, and the sections and sources of How your plan is made.

**One mark to a place.**
A title or figure with two things to explain has them in one pop-up, the one about today's figure first.
A sentence said by the same figure on two tabs has the same words on both.

**The pop-up (`components/usePopup.ts`)** is one mechanism for the mark and for the badges in a run's header.
A mouse or pen opens it by resting on the button for `HOVER_OPEN_DELAY_MS` (80 ms), the keyboard by moving onto it (`:focus-visible`) or by Enter or Space, and a finger by a tap; a second tap closes it.
It closes when the pointer or the focus has left both the button and the pop-up, on Escape, on a press anywhere else, and when another opens.
`HOVER_CLOSE_GRACE_MS` (200 ms) lets the pointer cross from the button onto it, so its text can be selected and its links followed, and Escape closes it without closing the dialog or the chat around it and without moving the focus (WCAG 1.4.13).
Hover and tap are told apart by `pointerType`, since a touch browser follows a tap with mouse events whose emulated mouse stays on the button.

It is shown in the browser's top layer, `popover="manual"`, so no card's or dialog's overflow and no sticky bar covers it, and it moves nothing on the page.
`popupMath.placePopup` sets it under the button for a mark by a title or a chart, and over it for a mark by a figure (`side: 'over'`), so the number under the label stays in sight.
Where it does not fit on that side it goes to the other, and to the roomier where it fits on neither; it stays inside the page's gutters and scrolls inside the height it is given.
At rest it is `hidden` where it stands in the page, so it works in the offline plan snapshot as in the app.

The mark is 16 px, drawn as an SVG so that its ring is even at every zoom, and a `::before` makes it 24 px to a pointer and 40 px to a finger without taking room in the line.
It is a button whose accessible name is the explanation's; the text keeps room for it after its last word, so it never wraps to a line of its own.
On paper there is no mark and no explanation, except in the Plan view's long PDF, `With every session`, which prints every explanation in its place under its name, and in the week PDF, which prints the plan card's version line, since that card has nothing else there.

## Where the arithmetic lives, and why it lives there

Every SI-to-human conversion - pace, duration, distance, local wall clock - is `src/format/index.ts`, pure and independently unit-tested, and it is the only place any of those conversions happens.
A component never formats a *value it displays* inline; a view or a table cell calls into `format/` the same way it calls into the generated API client, because both are conversions across a boundary the component itself should not own.
The one standing exception is `charts/zoneBoundaries.ts`'s `zoneEdgesLabel`, which composes a zone's boundary pair for `ZoneBar`'s bpm column and `ZoneArea`'s legend: it describes a *range*, not a single displayed value, and `format/` has no range form yet, so there is nothing to call into.
The unit moved to that table's own column header when the bar became rows, so the label is now a bare `145-166` rather than three repetitions of ` bpm` down a column.

The chart-specific math is kept out of the chart components for the same reason `queries.ts` is kept out of the views.
`charts/streamPanelMath.ts` (pace axis placement, the zero-anchor decision, pause-band geometry, the trace mean a panel's line is drawn at and the pace note's sentence), `charts/volumeBarsMath.ts` (the hover readout's period heading and its clamp, and the full history's trailing average and the week it ends on), `charts/trendChartMath.ts` (aligning several series onto one calendar axis, the never-zero y ladder whose bounds *are* its ticks, the x pad solved from the plot's own width, month, year and whole-day tick placement), `charts/progressionMath.ts` (the time axis, the staircase, where the age-grade labels stand, round time ticks, the hover readout's above-or-below flip, the paint order that puts records last, and the prediction lines' colours and breaks, `PREDICTION_COLOR_VAR`, `breakAtGaps` and `splitAtNulls`, which Trends and the Plan charts import too), `charts/routeMath.ts` (the runs a trace breaks into, whether there is a trace at all, and the scale bar's length as a fraction of the panel), `charts/distributionVariables.ts` (the fifteen Distributions variables: each one's reader from a run into bucket space, its bucket width and open edges, its labels, and the value formatter the caption and the bucket list use), `charts/histogramMath.ts` (buckets over every run, assignment with open edges, totals per bar measure, shares, medians and their tick positions, the captions, the bucket list's headings and rows, the whole-number y ladder for run counts, and the histogram's label thinning and outline geometry), `charts/weeklyDistanceMath.ts` (the Overview last 16 weeks chart's week positions, its rules, its month names and the chart in words), `charts/zoneAreaMath.ts` (the Overview time in zone chart's layers, running totals and their shares of each period, its quarters and hours-or-minutes y ladders, period headings and tick labels, and the readout's side placement), `charts/paceColour.ts` (a run's own 5th-to-95th percentile speed ends, a second's position on the ramp, and merging consecutive seconds of one ramp step into one drawn piece), `charts/replayTimeline.ts` (the replay clock: a moving second's real time at each speed, a stop compressed to a flat half second however long it lasted, and the head lookup by binary search), `charts/trendsFindings.ts` (the figures the Trends prose states about the viewer's history: medians, a ratio and its spread, the pairing with Garmin's days, and least squares trends with their standard errors, each with its minimum sample), `components/decouplingMath.ts` (the 5% durability line and a run's reading against it), `components/runSpikeMath.ts` (the 10% spike reference line, a run's ratio as a sentence and the spike scale's positions) and `components/splitsMath.ts` (per-kilometre splits from the grid, lap role classification from `rep_pattern`, pace-bar scaling) are plain, pure modules a chart component imports rather than inlines.
`api/distributionSearch.ts` is not one of them: it is URL state, like `api/activitySearch.ts`, `api/recordsSearch.ts` and `api/trendsSearch.ts`, and the router and `views/Distributions.tsx` import it for the validator, the compared groups, and the rules `applySearchChange` applies on top of the validator.
The periods themselves, as half-open ranges of local dates, are `api/period.ts`, which both views' search modules build on.
`components/plan/planMath.ts` (the goal and the version the Plan view opens on, the sessions a proposal changes, runs filed by local calendar day, each session done, missed or to come, the calendar's weeks, weekly distance planned against run, the next session, the trajectory's expected line, where its measured lines start and the newest best-efforts time, checkpoints dated by their sessions, the data's age and the span of runs to ask for), `charts/planChartMath.ts` (the Plan charts' boxes and the trajectory's layout, the whole-kilometre and whole-half-minute ladders, the week slots and which week labels to draw, the trajectory's date domain, rounded bar tops, placing point and checkpoint labels clear of the line and of each other, and the days a date-axis readout snaps to with each series' value on one), `components/plan/planLoadMath.ts` (planned TRIMP from zone minutes and the stamped TRIMP per minute, why a version lacks it, the weekly TRIMP and zone mix planned against run, a run's share under a ceiling, the fitness chart's series, and a week's stamped start and end for the week PDF), `components/plan/planDistance.ts` (each step's, a session's and a week's planned distance, by the rule "Distances" in `plans.md`) and `charts/planShapeMath.ts` (the phase bands and the plan's day span, a session's and a week's distance by intensity, the goal pace, and the eight weeks before the plan with each run's category and their summary) are five more of the pure modules above.
`planMath.ts` compares a session's date with a run through the day numbers `format.localCalendarDay` and `format.calendarDayOfDate` produce, never through a `Date` in the machine's timezone, since session dates are the athlete's local calendar dates.
`api/planSearch.ts` is URL state too: the optional `?version=N`, read as a number or a numeric string, the optional `?session=` id, the optional `?week=` date, the tab, Training done's `?training=` and `?view=`, which any tab but Progression drops, and the redirect target that strips an unknown key, a malformed number or date, or a value no session id could be.
`components/plan/planProgressMath.ts` (the trend's gap to the expected line, the trajectory's two rates in words, the strip's per-session marks, the added up charts' two step series with the per-session load split, and a checkpoint's margin in words) is one more, tested on synthetic data.
`components/plan/trendStanding.ts` (where the trend stands against the plan and the target, and the figures that say so on Summary and Progression) is one more.
`components/plan/thisWeekMath.ts` (the week today is in, else the plan's first, with each session's state and the kilometres of the runs that did it) is one more, tested on synthetic data.
`components/plan/planActualMath.ts` (a run's laps lined up against a session's steps, a stretch's pace and peak heart rate judged against its step, the compared runs' totals, the planned pace, the reps counted by verdict and the headline, and which run's laps to ask for) is one more, tested on synthetic laps.
`components/plan/keySessionMath.ts` (the Key sessions card's rows, each quality session's reps judged through `planActualMath` or why they are not, and the runs whose laps the card asks for) is one more, tested on synthetic laps.
`charts/sessionProfileMath.ts` (a session's steps expanded into the stretches it is run as, each one's duration and drawn speed, the layout as fractions of the session's time and the height scale, the plan's easy speed and shared scale, the profile in words, a stretch's readout, the time axis's ticks and whether a stretch is hard running) is one more, tested on synthetic sessions.
`components/plan/descriptionBlocks.ts` is the plan prose's block parser, pure and tested on its own, and `planMath.sessionEntries` and `sessionEntry` list a version's sessions in date order with their weeks' phases and find one by id.
The over-time charts plot a *fractional local calendar day* on x (`format.localCalendarTime`, days since the epoch in the athlete's own wall clock, with the time of day as the fraction) rather than an epoch instant, so a run at 23:30 local lands on the day the athlete saw and the axis ticks are the same on every machine.
The fraction is what keeps two runs on one day as two points; `format.localCalendarDay` is the whole-day form, and `format.calendarDayLabel`, `monthYearLabel`, `dayMonthLabel` and `yearLabel` read a whole day number back, so a readout floors the coordinate before labelling it.
`format.raceModelLabel` and `format.formatPredictionBand` belong to the prediction table and the history charts.
`format.perDayAsWeekly` is the training load's unit change, a per-day fitness or fatigue times seven to read on the weekly TRIMP bars' scale, made here with the other unit changes rather than in the chart; `format.loadLabel` and `format.formLabel` write a load whole and form signed.
`charts/goalOddsMath.ts` (the chance as the card prints it, when it is rough, whether there is history enough to draw, and the chart's layout, breaks and description) is one more of the pure modules above.
`charts/trainingLoadMath.ts` (the weekly and daily series on one x, the latest complete week, whether any week carries TRIMP, the three ladders and the week and day under the pointer) is one more of the pure modules above.
`charts/populationCurvesMath.ts` (a population band's cumulative curve, the normal distribution it is drawn from, the VO2max axis, the percentile ladder and spacing the labels beside the reading) and `components/vo2maxPopulationsMath.ts` (the latest placements, and each population's palette slot) are two more, tested on synthetic bands.
`format.effortTagLabel` is the classifier's tag-to-word map, shared by the trends view's filter and `components/Tag.tsx`'s badge.
`charts/canvasPixels.ts` is the smallest of them and belongs to no one chart: it is the CSS-pixel-to-canvas-pixel conversion every hook that draws by hand needs, which is `StreamPanel`'s two dash patterns, `VolumeBars`' empty-period marker and `TrendChart`'s strip ladder, first date label, dashed reference line and latest-point marker today.
It sits beside `charts/cssVar.ts` for the reason that file exists - a canvas runs neither the CSS cascade nor uPlot's own internal `pxRatio` scaling, so anything expressed in CSS terms has to be resolved for it explicitly - and living there rather than inside one chart's math module is what stops the next hand-drawing chart importing from a neighbour's private module or copying it.
Two reasons, both load-bearing: a file mixing a component export with plain function exports cannot be Fast-Refreshed by Vite, and pure math is testable directly, with a synthetic fixture and a known analytic answer, the same discipline `CLAUDE.md` asks of the backend's `analysis/` layer.
`charts/UPlot.tsx` is deliberately the *only* file that constructs or destroys a uPlot instance: construct once per `options` identity, push data changes through `setData`, repaint through `redraw` when the caller's `redrawKey` changes, hand the instance out through `onChart`, and watch the container with a `ResizeObserver` uPlot does not provide itself.
Every other chart component hands it a data array and an options object, and optionally `redrawKey` and `onChart`; `StreamPanel` is the one that takes the instance, for `setCursor`, `valToPos`, `posToIdx` and its pointer listeners on `chart.over`.

**The hover readout, `charts/ChartReadout.tsx`, is the one every chart without a readout of its own draws**: the Overview time in zone chart's box, made shared on 2026-12-19 when the maintainer asked that every graph show more on hover and named that chart's readout as the one to match.
It names the week or day under the pointer in caps, then one row per series with the key's swatch, the key's name and the value with its unit, in columns shared by every row, then an optional `In all` total under a hairline and dim notes.
A third column, `extra`, restates a value, such as a share of the week or the panel a series is drawn in, and every row gets the column once one row has it.
It stands beside the anchor through `zoneAreaMath.sideReadoutLeft`, kept inside its panel, which on a 360 px phone is the screen less the card's padding; it is `max-width: 100%`, so a long note wraps rather than running off the screen.
It is `aria-hidden`, as every readout here is, since each chart's accessible name states every value, and `@media print` hides it with `ReadoutGuide`, the dashed line it draws through the hovered position.
Its `z-index` of 1 is under the plan's pinned tab bar (10) and the phone's bottom bar (20), so a readout scrolled under either is covered by it.
`ZoneArea`, `WeeklyDistance` and every hand-drawn SVG chart on the plan page use it; the uPlot charts and the scatter that had a readout before keep their own, the same box centred on the pointer or set beside it.

**`charts/useSvgHover.ts` is the pointer side for a hand-drawn SVG chart** whose viewBox is its measured width, as the plan charts' are.
The chart calls the hook before its early returns and, once its layout is known, hands the returned function its hover positions in viewBox units and its plot's left and right: a weekly chart its slot centres, a date-axis chart the days any of its series has a point on (`planChartMath.hoverDays`), so the readout always names a day something was measured or expected.
The pointer snaps to the nearest position, as uPlot's cursor snaps to a point, and over the ladder's gutter or outside the plot nothing is read out.
It listens to mouse events on the panel, as `UPlot` and `SessionProfile` do, and that is what makes a tap on a phone show the readout: a tap fires the compatibility `mousemove`, the next tap elsewhere the `mouseleave`, and a swipe that scrolls fires neither.
A date-axis readout lists the series with a value on that day, `planChartMath.pointOn`, and a held series, Garmin's daily VO2max, by its last value on or before it up to its last reading, where its line ends, `heldOn`; a series with no point that day is left out rather than written as the no-value glyph.

## Tokens and palette

`theme/tokens.css` is the one file with colour values in it; everything else reads a `var(--token)`.
The page's ground is also in the heads of `index.html` and `plan-snapshot.html`, as the browser's `theme-color` before any stylesheet is read; `theme/theme.dom.test.ts` holds them to `--page`.

### The two themes

**The light tokens are `:root`'s, and the dark ones replace every colour among them** under `:root[data-theme='dark']`, inside `@media screen`, so paper always gets the light set.
The dark set is on graphite, chosen against its own surfaces rather than inverted from the light one.
Its series colours are the Chronograph palette with crimson, `#F0566F`, in place of its magenta, `#BF3584`, reordered to the light set's order of hues: crimson, violet, amber, teal, green.
The first series colour is also the accent, and the magenta is 3.34:1 on a card, too low for accent text, where the crimson is 5.16:1.
The order keeps a series its colour between themes.
Ramps run away from the ground in both, so the faint end is light on white and dark on graphite.
A component names a token and never the theme: a colour that needs another value in the dark is a token of its own, as `--scrim` and `--map-furniture-filter` are.

`theme/theme.ts` owns the attribute.
The setting is System, Light or Dark (`components/ThemeControl.tsx`), kept under `localStorage`'s `activity-analysis:theme`; System is the default and follows the device as it changes.
An inline script in each page's head sets the attribute before the first paint, so a dark page never flashes light.
The plan snapshot has the same setting and control; a phone may refuse storage to a page opened as a file, or forget it, and a choice then holds until the page is closed.

**A colour read by script has to be read again when the theme changes.**
`cssVar()` returns a string, so a canvas keeps the colours it was painted with.
`useCssVar()` (`theme/useTheme.ts`) returns the same reader under a new identity for each theme: a memo or effect that lists it in its dependencies rebuilds on a switch, which is how every uPlot chart, the route's palette and the route map follow.
The lint does not check dependency lists, so a new chart that leaves it out is caught by `tests/theme.spec.ts`, which compares every canvas after a switch with the same canvas loaded in that theme.
The territory map keeps where the reader has panned to: a theme changes its style, as its flavour switch does, not the map.
Thumbnails are cached by flavour, so both themes' images live side by side.

`beforeprint` puts the page in the light theme until `afterprint`, so the charts' canvases, which no stylesheet reaches, are redrawn light first.
A map does not reach the paper in either theme: a run's route prints as its bare trace, and the territory map as its claimed ground in SVG.

The dark sprite sheets come with `activity-analysis tiles`.
A store whose assets were fetched before the dark theme lacks them until `tiles` runs again, which then fetches the fonts and sprites alone; `GET /api/basemap`'s `sprites` lists the sheets a store has, and the dark maps draw the light sheet's icons until then.

### The palette

Two of those token groups are validated, not chosen by eye, and must not be reordered or re-derived from a screenshot:

- `--series-1` through `--series-5` are the categorical palette, in a **fixed order**. Reordering them is a real regression, because the order is part of what was checked for CVD separation - an earlier ordering failed deutan separation.
- `--other-cardio` and `--other-strength` are the plan calendar's two other-sport hues, blue and orange, chosen outside the five series hues because on the Plan view a colour says a session kind, and `--other-cardio` is also other cardio's in the load charts; each card names its sport too, so neither is read by hue alone, and `sessionMarks.test.ts` holds text on their tints to 4.5:1 as it does the kinds'.
- `--zone-below`, zone 0, is a cool grey a shade nearer the ground than `--zone-1`, so the six run light to dark, and dark to light in the dark theme. It was `--grid`'s own value, which made its bar invisible on the track. The zone bar's track is `--raised` rather than `--grid`, on which the two lightest zones reach 1.4:1; `rampContrast.test.ts` holds the order, the contrast and the separation under simulated colour blindness.
- `--zone-1` through `--zone-5` are a **sequential** ramp, not the categorical palette. Heart rate zones are ordinal, and using the categorical set for them was the original mistake this ramp replaced.
- `--pace-1` through `--pace-3` are a **sequential** ramp too, for the three reference paces, faint for the slow reference through strong for the fast. Same argument: the paces are ordinal, and the categorical set was what made them the original mistake here.
- `--pace-map-1` through `--pace-map-5` are a third sequential ramp, for the route's own pace colouring on the map and the bare trace, unrelated to `--pace-1` through `--pace-3` despite the name.
  The maintainer chose Garmin's own scheme over two proposed alternatives: blue `#2563eb`, teal `#00799a`, green `#15803d`, gold `#b8860b`, red `#b91c1c`, each lifted for the dark theme, with the steps between anchors interpolated in OKLab.

The first two were validated by measurement when they were chosen, not by eye.
The pace ramp is validated **in the repository**, by `src/theme/rampContrast.test.ts`, which reads `tokens.css` itself and checks the three properties the ramp exists to have, in both themes and at the same thresholds: each step further from the ground than the last, at least 3:1 against **both** `--page` and `--panel`, and adjacent steps still separated under deutan and protan simulation.
A colour that fails one of those is changed; the thresholds are the point of the test and are not moved to fit a swatch.
The first candidate ramp failed the contrast bar at 1.99:1 and was darkened until it passed, which is the loop that file exists to force.
**Both surfaces, because measuring against one of them is how the bar came to pass while the property failed.**
The bar was first taken against `--panel` alone, and a trend chart is never drawn on `--panel`: it was drawn on `--page` then, and stands on a card's `--raised` now, which is lighter than both.
`--pace-1` measured 3.18:1 against the panel it was checked against and 2.98:1 against the page it was actually stroked on, so the test passed and the ramp failed; it was darkened from `#4d92ad` to `#478aa4`, which reads 3.30:1 and 3.53:1.
Checking both makes the bar independent of where the ramp is used next, which is the property that was missing, and `--page` is the binding one in light, `--panel` in dark.
A contributor who needs a sixth series or a finer zone gradient should read the validation method there rather than picking a colour that merely looks right next to its neighbours.

`--pace-map-1` through `--pace-map-5` are validated the same way, in the same file's own describe block, against the two properties that follow from where the route line is drawn rather than the reference ramp's three: at least 3:1 against `--raised`, the casing under the line, white in light, on the map and the band the bare trace sits on, and adjacent anchors still separated under deutan and protan simulation.
Garmin's own scheme is a real risk on the second property, because green and red are the pair deuteranopia merges: a plain blue-teal-green-red ramp, with green sitting straight next to red, separated its worst adjacent pair by 40.35 against the test's threshold of 40 - inside rounding of a real failure, not a margin anyone should ship on.
The gold step between green and red widens that to 54, which is why the ramp anchors on five colours rather than three.

`--chart-rule` is the gridline colour, separate from `--grid` because a rule inside a plot and a border between two pieces of interface are different jobs at different contrasts.
Every chart draws its rules in it, horizontal only, the activity streams and the Plan view's SVG charts included.

**Chart furniture is the same on every page.**
Heights are `--chart-small` 112, `--chart-normal` 176, `--chart-tall` 224 and `--chart-hero` 320 px, in numbers in `charts/chartHeights.ts`.
Axis text is 11 px, the scale is on the right and a key or legend sits above its plot, except on the Overview's time in zone and on Records' chart, whose keys stand under it so that the plot follows the card's one line.
The exceptions are the training load chart's second ladder on the left, a session profile, which is as tall as its plan's height scale, and the activity view's stream panels, whose plots are 80 px each ("Desktop layout" above).
`tests/chartDetails.spec.ts` holds these.

## Generated types and drift

`src/api/schema.d.ts` is generated from the running application's own OpenAPI document, via `openapi-typescript` (`scripts/generate-api.sh`, `npm run generate:api`).
`api/client.ts` types every request and response off it, so a field the backend renames is a compile error in the frontend rather than an `undefined` reaching a chart.

Two independent things catch the schema drifting out from under the committed file, and they check it from opposite directions:

- `npm run check:api` (part of `npm run check`) regenerates the file and `git diff --exit-code`s it. This catches a backend change that was made without regenerating.
- `tests/test_cli_openapi.py::test_generated_typescript_matches_the_live_schema`, in the Python suite (`uv run pytest`), does the same check from the other side, which catches a backend change even in a change that never touches `web/` at all.

`api/activitySearch.ts`'s `ALL_SPORTS` and `UNKNOWN_SPORT` sentinels are the one exception to "read it from the schema": `sport` is typed as a plain `string` on both sides, not a closed enum, so those two values can only be read from the Python source (`api/queries.py`).
They cannot be pinned by a generated type the way `source`, `sort` and `order` are.

## Testing

Vitest and React Testing Library for units and components (`npm run test`, part of `npm run check`), Playwright for the end-to-end suites against a store ingested from the committed fixtures (every `web/tests/*.spec.ts`, `npm run test:e2e`, deliberately outside `npm run check`).
The file name picks a unit test's environment, in `vite.config.ts`: `*.test.ts` runs in plain Node, `*.test.tsx` and `*.dom.test.ts` in jsdom with `src/test-setup.ts`.
Starting jsdom costs more than most of the plain tests take, and a `*.test.ts` that needs it fails with `document is not defined`.
`npm run test` runs Vitest with `--passWithNoTests` and then `scripts/check-test-floor.mjs` over Vitest's own JSON report, which fails when fewer tests were collected than the floor that script names.
The flag is there because there is a commit on this branch where the suite does not exist yet, but on its own it would let `include` in `vite.config.ts` stop matching - a directory move or a naming change - and turn a total loss of coverage into a green gate.
The floor sits well below the current count: it is a tripwire for the suite vanishing, not a ratchet to bump with every test added.
It is outside that gate because it needs a real browser and live servers rather than jsdom, which is not something the fast local loop should depend on.
The suites are typechecked inside it, though: `tsconfig.playwright.json` is the third reference in `tsconfig.json`, so `tsc -b` covers `web/tests/` and `playwright.config.ts`.
It extends `tsconfig.app.json` and adds the Node types, which `preconditions.setup.ts`, `e2eServers.ts` and the config need, and `DOM.Iterable`, which the specs' spreads of `querySelectorAll` need.

`web/src/testFixtures.ts` holds the one copy of each fixture and test double more than one test file needs: `jsonResult` and `errorResult` for a mocked `api.GET`, `healthFixture`, `activitySummaryFixture`, `activityListItemFixture`, `lapFixture`, the `statValue` reader for a `components/Stat`, and `MockUPlot` with `uPlotInstances` and `lastInstance`.
A test file reaches for these rather than writing its own, because copies drift: before the module, one of three `healthFixture`s went stale on `ANALYSIS_VERSION` while the other two moved on.
A file mocks uPlot with `vi.mock('uplot', async () => ({ default: (await import('../testFixtures')).MockUPlot }))`; the factory imports the module because `vi.mock` is hoisted above the file's own imports.
`MockUPlot`'s x scale is 10 px per sample once the chart is ready, so a pointer at `offsetX` 10 is over sample 1.
A fixture that only one file needs, such as a particular activity's summary, stays in that file and builds on the shared one.

`web/tests/smoke.spec.ts` runs here as of 2026-09-02, when the missing system libraries that stopped Chromium launching were installed.
Its first real execution failed two assertions, and both were defects in the test rather than in the application - one locator looking in a `<dd>` for a detail rendered in a sibling `<p>`, and one canvas assertion double-counting a transient draw.
A third was found to have been passing by coincidence: the old canvas spy recorded both the transient 600x240 layout and the settled one, and the assertion survived only because y-axis tick *values* do not depend on canvas width.
That is the argument for running a browser suite rather than reasoning about one, and it is worth remembering before trusting an assertion here that has never been observed to fail.
Every assertion that depends on a figure which moves with the calendar (the weekly history's shape, the Overview's figures) fetches it from the running server first rather than hardcoding a measurement, for the same reason `docs/reference/api.md` captions its own figures as measurements rather than promises.
The few genuinely fixed figures - a fixture interval session's rep pattern and pace - are pinned directly, because they name a committed run that does not change.
What five runs cannot show is answered from synthetic data with `page.route` in the test file that needs it: a recurring route (`tests/syntheticRoute.ts`, three fixture runs served as one route by the backend's rules), a treadmill run, and Garmin's own VO2max series.
uPlot draws its charts on a `<canvas>` with no DOM fallback text, so reading what one of them actually drew, the two hardest-won assertions in the suite, means intercepting the canvas drawing calls themselves.
`web/tests/canvasSpy.ts` does this, and its header explains the mechanics, including how it copes with `StrictMode` mounting a chart twice in development.
At least one test per detail-view concern reaches `/activities/$activityId` by clicking the activity's own card rather than by `page.goto`ing the URL - see "The activity browser is the only route to the detail view" below for the defect that rule exists for.
`openActivityDetailByClicking` is that route, and it is what keeps the card link covered.

**This suite is outside `npm run check`, which means the markup can change underneath it and it goes green by absence.**
That is exactly what happened in the 2026-09-13 rebuild: every view was rebuilt, `npm run check` stayed green, and nine tests in `smoke.spec.ts` plus five in `phase4.spec.ts` were selecting markup that no longer existed - `tbody tr`, `thead th`, `td:nth-child(n)`, `getByLabel('Records')`, `getByLabel('Distance')`.
Every one of those is positional or keyed to a tag rather than to a name, and that is the lesson rather than the count: a selector written as a role and an accessible name survives a screen being rebuilt around it, because a name is the part of the markup that has to stay in order for the screen to stay usable.
So the suite locates the feed's cards through `getByRole('list', { name: 'Activities' }).getByRole('listitem')`, a card's stat by the label over it, the records ladder through the section its heading names, and the sort pill by its own accessible name - which, since the caret and the spoken direction word come from one `sortState` call and one attribute, is now a stronger assertion than reading the glyph ever was.
Run it after any change to a view, not only after a change to a test.
The chart tests added on 2026-09-03 navigate directly, deliberately: what they assert is what a canvas drew, and routing each of them through a click would add wall-clock time without adding coverage the click-through tests do not already provide.

`web/tests/phase4.spec.ts` covers `/trends`, the chart a distance opens on `/records` and the old `/progression` links against the fixture store, with all four endpoints serving rows.
Its training load test checks the card's figures, its key and a hover readout that leaves the chart's height alone, and skips, naming the endpoint, while no week on `/api/training-load` carries TRIMP.
Its heart-rate mix test checks, at a phone's width, the three-entry key, a canvas the height of its box, a plot whose left edge and width are the load chart's, and a readout, and skips while no week carries zone minutes, as on the fixture store, whose runs give no threshold estimate.
Each test that measures geometry navigates through its own `openSettled` helper rather than `page.goto`, because `AppShell`'s store-stale banner is rendered from the `/api/health` response and so arrives after the first paint: measured in Chromium at 390 px, the chart's first point moved down 140 px when it appeared, which slid the point out from under a pointer already placed on it and left the hover-only readout never appearing at all.
That is the same trap `smoke.spec.ts` records for its own overflow test, in a form that only appears on a store the server reports as stale.
The row-dependent tests still guard themselves, through `emptyEndpoints`, on exactly the endpoints their own assertions read, and a skip names which of those was empty.
That guard earns its keep on a store that has not been recomputed: `/api/trends` and `/api/fitness` are filled by different modules, so a test counting the Fitness tab's canvases and looking for the VO2max caveat would fail rather than skip if it guarded only on the former.

A test that checks several widths loads its page once and calls `resizeSettled` in `web/tests/resize.ts` for each, which waits until no element has moved for five frames.
A chart follows a resize a frame or more late, and until then its old canvas can be wider than the new page.
A test that compares positions it reads one after another calls `loadSettled` there first, because a view draws before its last answer arrives and moves when it does.

`web/tests/distributions.spec.ts` covers `/distributions` and skips, naming the endpoint, while `/api/distributions` serves no runs.
It chooses each of the fifteen variables and each comparison on one page load, and asserts at 360 and 412 px that the page does not scroll sideways and that the Bars and Days segments share one top edge, so neither control wraps onto a second line.
At 360, 390 and 412 px it asserts that the phone bar shows Overview, Activities, Records, Trends and More, and that no label is cut short, `scrollWidth` at most `clientWidth`, with Distributions and then Territory current, so More is the bold tab.
It selects a bucket with a touchscreen tap at the middle of that bucket's slot, the fullest bucket read from the chart's visually hidden options, and asserts one row per run in it, each linking to `/activities/<id>`.
It also asserts one chart per local year under `compare=years`, and that a state set through the controls survives a reload unchanged.

`web/tests/trackRuns.spec.ts` covers the Track badge and `compare=surface` on the one committed run that was run on a track: the one card in the feed that carries the badge, the badge's explanation opening on a tap inside the screen and closing on a tap elsewhere at 360 and 412 px, and a chart each for road and track beside `Treadmill: no runs`, with no sideways scroll at either width.

`web/tests/routeMap.spec.ts` checks that the map reaches MapLibre's `load` in Chromium with nothing read from the store's basemap.
It answers `/api/basemap` with one synthetic area around the reference activity, serves that area's archive by byte range from `web/tests/fixtures/basemap-z0.pmtiles`, and serves an empty sprite index, a 1 x 1 sprite sheet and empty glyph ranges for the assets.
The archive is the single zoom 0 tile of an extract over a box around the fixtures, 68132 bytes, and `web/tests/fixtures/README.md` records the command that cut it and its OpenStreetMap attribution.
The test asserts that the "Map style" switch appears, which happens only after `load`, and that it stays after a switch to Grey; it failed before the worker URL was set, and every request to a host other than the dev server is aborted.
Laid out for paper at 390, 794 and 1123 px, it asserts the bare trace, its scale bar and the pace key under it show and no map or button does, and that a replay under way on the bare trace still prints the full line.
`web/tests/basemap.spec.ts` covers the same map through the API's own byte-range serving, over the stand-in area `scripts/e2e-api-server.mjs` installs in the fixture store from that archive.
It picks a covered run with `coveringArea` over the manifest and each run's streams before opening it, because `locator.isVisible` ignores its `timeout` in Playwright 1.62 and returns at once, so a loop that opened runs until one showed a map never waited for any of them.

`web/tests/about.spec.ts` covers what only a browser shows of the pop-up: its place in the window at 320 and 390 px, that nothing covers it and it moves nothing, a tap outside, the pointer moving onto it, and Escape inside a dialog.

`web/tests/activityMoment.spec.ts` covers the moment, the layout it now lives in, and the effort tag's pop-up.
At 360 px with touch it taps the heart rate chart, checks the moment's value shows and stays after the finger lifts, and that a tap on the panel's heading clears it.
It runs on fixture `174c6a0e5af5c4b4`, whose phone hero takes at least a third of the screen, so the pinned hero's collapse has something to measure; the reference run's wide route draws a hero too short to collapse.
Hovering the pace panel scrolls it into view first - the title block above the charts can be taller than an 800px viewport, so a pointer move to a point below the fold hits nothing at all - then asserts a pace and marks the dot on the map; the two hovered-value locators are scoped to the panel's own `[aria-hidden="true"]` span rather than a bare text match, because the always-visible average uses the same formatter and would satisfy an unscoped one whether or not the hover ever fired.
Pressing Replay asserts the moment label moves on with `expect.poll`, not a fixed wait.
Tabbing a real `Tab` keypress (not a programmatic `.focus()`, which Chromium does not treat as `:focus-visible` arrival) to the effort badge shows its reason, and `Escape` hides it without moving focus; a mouse click's reason hides once the pointer leaves and `HOVER_CLOSE_GRACE_MS` has passed - two tests rather than one, because folding them together left a click's own `dismissed` state suppress the very next hover it was compared against.
Both tag tests fail with a named message through `requireEffortTag` when the run's `derived.tags` carries no effort tag, since on the fixture store that is a regression rather than a store that happens to differ.
The layout tests measure the four charts fitting one screen under one time axis with equal plots, and the phone hero staying pinned as the page scrolls past it.

`web/tests/weeklyDistance.spec.ts` covers the Overview's last 16 weeks over synthetic weeks across a year change: at 320, 390, 1024 and 1440 px that no label meets another or leaves the card and that the readout stays inside it, and reading a week by keyboard and by tap.

`web/tests/plan.spec.ts` covers `/plan` against the synthetic plan `scripts/e2e-api-server.mjs` seeds from `tests/fixtures/plan-draft.json` and accepts, under a fixed clock, beside a ten kilometre goal it proposes from the same draft and leaves pending, which `/plan` must not open.
It opens a session with Enter on its calendar button, reads the description's blocks and the steps' paces and km/h in the dialog, closes it with Escape and checks the URL drops `?session=` and focus is back on the button; it closes one with the browser's back button, opens one from a link, fills a 390 px screen with one, and checks the session details are hidden on screen and in the short PDF and listed in the long one.
The three PDFs are reached through their buttons with `window.print` stubbed, so the mode a button sets is what the printed page is read under, and the short one is checked to keep the reasoning closed and to restore the title on `afterprint`.
The week PDF is checked to hold the goal line, the on-track and plan cards and the three sessions of the week starting 31 August, with the rest of the page hidden, on two pages; `Copy as text` is checked against the clipboard's contents.
It checks that Summary keeps its order in one column on a phone and two on a desktop, and its cards their height while the runs, the predictions and the chance load.
It checks that a row of This week opens its session there, and that closing it keeps the scroll position and gives the row focus.
It checks "Why this verdict" is closed and its body hidden on screen and visible in the long PDF, and that the phase strip and the intensity mix draw the fixture plan.
The fixture carries zone minutes, an expected VDOT and Garmin VO2max and a `load_note` on every week not ended at its `data_through`, and a 150 bpm ceiling on the easy run of 1 September; the fixture runs give no threshold estimate, so the version has no `trimp_per_minute`, and the spec checks the weekly load's two run bars, its missing planned bars and the sentence saying why, week 1's missing and week 2's three planned bands in the heart-rate mix, and `up to 150 bpm` in that session's dialog.
Without that stamp `propose` priced no week, so the version has no `expected_load`, and the spec checks that the fitness chart draws the fixture runs' measured weeks and says why nothing is expected, and that the week PDF opens with the week's note alone, without the table or the chart, above its first session.
It checks a group of past weeks counts a missed session on its dates' line at 1280, 390 and 320 px, opens by the keyboard and is not on paper.
It opens a folded week by a press on its row and returns to it open with the back button, and checks at 1280, 390 and 320 px that the days stand side by side or stacked with no sideways scroll.
It checks every calendar session draws a mini profile, the intervals' sheet a profile of six reps, the strides session's sheet four spikes, a key of `Strides` then `Easy running` and a readout under the pointer, and every printed session detail a profile; the fixture's strides session is written with a `strides` step for it.
It hovers every chart on the Progression tab, each view of Training done included, and checks each raises a `ChartReadout` naming a week or a day, and that the pointer leaving hides it; laid out for paper, a readout under the pointer is rendered and not drawn.
At 360 px with touch it taps the weekly distance chart near its right edge and checks the readout stays inside the screen, stays under the pinned tab bar when scrolled beneath it, and goes on a tap elsewhere; `planSnapshot.spec.ts` taps the same chart in the snapshot, and taps its tab links rather than clicking them, since a click leaves a mouse resting on the tab bar that Chromium moves back over the page on the next layout change, which reads as the pointer leaving the chart.
The fixture runs all fall inside the plan, so the lead-in test answers its request with them moved eight weeks back through `page.route`, each with the tags the store's own list served, and checks that no run's detail is asked for.
jsdom has `<dialog>` but none of its behaviour, so `src/test-setup.ts` gives it the part a unit test observes: `showModal` sets `open`, `close` clears it and fires `close`, and Escape fires a cancelable `cancel` and closes it; focus trapping and the top layer are the browser's, which the spec covers.

`playwright.config.ts` starts its servers itself, so `npm run test:e2e` is the whole command, and outside CI it reuses an API or dev server already listening rather than paying the API's startup cost again.
`scripts/e2e-api-server.mjs` deletes and re-ingests `data/examples` into a store under the OS temporary directory, keyed by the checkout's path, on every start, then serves it.
The suite's ports are 8100 for the API, 5180 for Vite and 5181 for the built app, overridden by `E2E_API_PORT`, `E2E_WEB_PORT` and `E2E_BUILT_PORT`, so it never adopts a developer's own servers on 8000 and 5173; Vite reaches the suite's API through `ACTIVITY_ANALYSIS_API_URL`, which `vite.config.ts` reads for its proxy target.
The third server builds the app into a directory beside that store and serves it with `vite preview`, afresh on every run.
It is for what only the built stylesheets show: there MapLibre's own CSS loads after `TerritoryMap`'s, an order the dev server does not reproduce, and its `position: relative` overrode the canvas's `absolute`, which left `/territory`'s map with no height on a direct visit, so `territory.spec.ts` asserts that map's height on the built app.
Reusing a server is decided by nothing more than whether something answers on the port, so `web/tests/preconditions.setup.ts` runs first, as a setup project the browser project depends on, and refuses the suite when the suite's API is not serving the current checkout over the fixture store.
It compares the whole OpenAPI document, live against `activity-analysis openapi`; the two are byte-identical once keys are sorted, so any difference at all means the process on the port is other code.
It then reads `/api/health` through the dev server and requires its `root` to be the fixture store and `stale` to be false.
See its header for the run that made it necessary, in which a server left over from the previous branch failed 21 of 27 tests on selectors, canvas pixels and URLs while six passed.

## Traps

These have each cost real time on this branch.

**A control that changes only its own view's search params passes `resetScroll: false`.**
TanStack Router scrolls the window to the top on every navigation unless the call says otherwise, and it has no router-wide default.
Without it the Overview's time in zone buttons, a screen down the page, threw the reader back to the top, and opening a plan session moved the calendar behind the dialog, both until 2026-12-10.
Three navigations keep the default on purpose: Activities' page change, since a new page of rows is read from its top, the Plan view's tabs, since a tab is read from its top, and the All plans tab's version links, since a different plan version is read from its top.
`resetScroll: false` does not stop the router scrolling to the URL's hash, so Trends' controls, which keep the hash, also pass `hashScrollIntoView: false`; without it a change of period on a page opened at `/trends#decoupling` jumped back to the decoupling chart.

**The activity browser is the only route to the detail view, and nothing enforces that it stays one.**
`views/Activities.tsx`'s `COLUMNS` array once rendered every cell as plain text, `activity_id` used only as a React `key` - no `<Link>`, no `onClick`, anywhere in the table.
`components/AppShell.tsx`'s nav only ever linked `/` and `/activities`, so `/activities/$activityId` - the deepest view in the application - was reachable only by typing or pasting a URL.
The end-to-end suite did not catch it, because every one of its tests reached the detail view with `page.goto` rather than a click, which is exactly what a missing link cannot fail.
`web/tests/smoke.spec.ts`'s `openActivityDetailByClicking` is the fix for that half, and it is not optional: it reaches the detail view by locating and clicking the activity's own `<a>`, so a regression here fails the suite again the way it should have the first time.
`Activities.test.tsx` pins the same thing at the unit level: the link exists, has the right `href`, and clicking it actually navigates.

**The rule about *what* carries that link was reversed on 2026-09-13, deliberately.**
It used to be the date cell alone, so that the other cells' text stayed selectable, and that was right for a table row where the date was most of the row's width anyway.
It is wrong for a card: a reader who taps the middle of one and gets nothing has been told the wrong thing about what a card is, and on a phone the card *is* the affordance.
So the whole card opens the activity now, and the same holds for a row of the records ladder.

**What it is not is a synthetic `onClick`, and that distinction is the whole reason this is safe.**
It is the same single `<a>` with a real `href` it always was, stretched over the card by a `::after` overlay at `inset: 0`, so the browser's own "open in new tab", a screen reader's link list and keyboard navigation all still work - which was the other half of the original reason and the half worth keeping.
What it costs is dragging to select a number out of the feed, because the overlay is what the pointer hits; the detail view, one tap away, is where a run's numbers are read from anyway.
Two things the overlay makes necessary.
The card is the `position: relative` containing block, so nothing else inside it may be positioned without deciding which of the two wins.
And `.link:focus-visible { outline: none }` sits alongside the `::after` ring, because without it a focused card carries **two** rings, the browser's tight around the date and ours around the card - suppressing an outline is only safe where something replaces it, and the replacement is two lines below it in the stylesheet.

**Pace is a reciprocal; the panel is linear in speed and only the tick labels are pace.**
Plotting pace directly wastes most of a panel's height on a run's slow seconds.
Measured on the 2026-08-25 activity, a full-range pace axis puts the 5th-to-95th-percentile band in 21.9% of the panel height against 55.8% on a linear speed axis.
So `StreamPanel.tsx` plots `speed_mps`, and only `charts/streamPanelMath.ts`'s `paceTick`/`paceAxisSplits` convert the *axis labels* to pace, choosing round pace steps and converting each back to its (uneven) speed position rather than the reverse.
The y-axis itself is not unconditionally zero-anchored either: it reaches down to 0 only when the run actually shows a near-zero speed - a pause, an outage, or a raw sample below the stop threshold, `containsNearZeroSpeed` - and otherwise crops to a padded band around the visible data, because forcing zero on an evenly-paced run wastes height the same way plotting raw pace did (measured: about 4% of the panel).
The zero-anchored axis pads its top by the same 10% of its span as the cropped one pads each side, so a stop-containing run's fastest second sits below the panel's top edge rather than on it.
The tick *step* on a cropped axis is the pace difference across one tick's worth of the displayed speed range, measured at the fast end, not the pace difference between the range's two ends.
Pace diverges as speed falls, so a range whose bottom is a walked recovery is dominated by its slow end: a 0.8-4.5 m/s run took the largest available step and put every gridline below 1.7 m/s, with none in the band the running happened in.
This is the same failure the zero-anchored branch had before it, one branch further down, and it is why the step is now derived from the range being displayed rather than from a divergent pace span.
The raw step is rounded *up* onto a ladder of round pace values, so that ladder has to reach further down than the narrowest band worth drawing: with a 15 s/km floor, any band narrower than that - a near-constant-pace 2.78-2.80 m/s run spans 3.1 s/km - had every candidate pushed out below the range, and the axis came back with no gridlines and no labels at all, silently.
The ladder now starts at 1 s/km, and a range narrower than that, or a degenerate one whose ends are equal, falls back to a single gridline at its own midpoint.
`paceAxisSplits` now returns a non-empty set inside `[scaleMin, scaleMax]` for a range of any width above the point where pace stops being a usable unit at all (`MIN_SCALE_MAX_FOR_PACE_TICKS_MPS`, below which only the stop tick appears), which `StreamPanel.test.tsx` asserts across widths rather than on one instance.

Choosing a good step is still not enough to stop the *labels* colliding, and that is the reciprocal again rather than a defect in the step.
Equal pace steps map to shrinking speed intervals as the athlete slows, so the labels converge towards the bottom of the axis however well the step is chosen.
Measured on the reference activity, whose axis spans 1.132-3.002 m/s over a 140 px plot: the round-minute labels from 6:00 down to 11:00 sit at successive gaps of 29.7, 22.3, 17.3, 13.8 and 11.4 px - a 2.6x compression down a single axis - and the bottom two all but touch in the 11 px axis font.
`paceAxisSplits` therefore takes the plot's own height, passed by `StreamPanel`, and thins the ladder to the finest *uniform* stride whose tightest gap still clears one label height.
That height is in **CSS** pixels, and getting there is one line of `StreamPanel`'s pace-axis `splits` callback that is worth knowing about.
uPlot reports `bbox` in *canvas* pixels - it scales the plot's CSS height by the device pixel ratio when it computes it, which is also why `backgroundHook` pairs `bbox` with `valToPos(..., true)` - while the separation the thinning tests against is one em box of the panel's 11 px axis font plus a little air.
Compared raw, every gap on a ratio-2 display measures double, all of them clear the threshold, and nothing is thinned at all: the labels overlap on screen while both the unit tests and the browser suite pass, because each ran at ratio 1.
So the callback divides the ratio out and `paceAxisSplits` works in CSS pixels throughout.
`StreamPanel.test.tsx` pins the unit by asserting the same range at the same CSS height thins identically at ratio 1 and 2, and the browser suite has a `deviceScaleFactor: 2` describe block that measures the drawn gaps in CSS pixels.
Uniform is the load-bearing word.
Dropping whichever labels collide also stops the overlap, and on that same run it keeps 6:00, 7:00, 8:00, 9:00 and 11:00 - every label true, and a ladder that skips 10:00 for no reason a reader can see.
An axis whose labels step 1, 1, 1, 2 reads as an error; taking every *n*-th rung gives 6:00, 8:00, 10:00 instead.
The height parameter is optional and thinning is opt-in, so the pure two-argument form every other test uses is unchanged.

**A uPlot chart whose container has no definite CSS height grows without bound, one legend-height per resize observation.**
uPlot renders its legend as a `<table>` that is a *sibling* of the plot's own wrapping element, both inside the single root node `charts/UPlot.tsx` hands to its `ResizeObserver`.
`setSize` writes the height it is given onto the inner wrapping element only; it knows nothing about a legend below it.
So if the root's height is decided by its content rather than imposed from outside, every observation reports back the wrapping element's height *plus* the legend's, `setSize` grows the wrapping element by that much, and the next observation reads the sum again: unbounded growth, forever, at one legend-height per tick.
This cost the previous run's test step a 30-minute timeout rather than a visible layout bug, which is why it is worth knowing before writing a new chart rather than after.
Two invariants hold it shut, and a new chart has to keep both.
`UPlot.tsx` builds with `legend: { show: false }` unless the caller passes its own `legend`, and a caller that opts in takes over responsibility for sizing around the legend it asked for.
Every container carries a real fixed height, never a percentage and never content-driven: `StreamPanel.module.css`'s `.panel` is `--stream-chart-height`, which `StreamPanel` sets to the plot plus its furniture, 96 px for a bare panel and 118 px for the one with the time axis, as `options.height` is constructed; and `VolumeBars.module.css` gives the `--chart-small` token, 7rem, against 112.
`VolumeBars.test.tsx` reads the token from `theme/tokens.css` and pins `options.height` to it.
`UPlot.test.tsx`'s "does not grow the container without bound across repeated observations" pins it by modelling the sibling legend explicitly, so removing the default fails that test rather than a wall clock.

**A chart is built at its container's size, not at its options' placeholder.**
Every caller passes `width: 600`, and the `ResizeObserver` reports the real size a frame or more after construction, so a chart used to draw its first frame 600 px wide: at 360 px the Distributions page measured 624 px, and under the full suite's load `distributions.spec.ts` caught that frame.
`UPlot.tsx` now reads the still-empty container's `clientWidth` and `clientHeight` and builds at those when both are positive, keeping the options' size otherwise, as in jsdom.
`tests/chartFirstSize.spec.ts` holds every observation back and measures the page at 360 px.

**Anything a chart wants to render *beside* itself inherits this constraint.**
Two such things exist now and both had to be placed with it in mind.
`StreamPanel`'s heading and its average legend are siblings of `.panel`, outside the observed box entirely - which is safe because `.panel` carries the externally imposed height, so its content cannot move it.
`VolumeBars`' hover readout is `position: absolute` *inside* `.chart`, out of normal flow, contributing zero layout height whatever it says.
A readout in normal flow beside the observed box is this trap rebuilt by hand, and the same 30-minute timeout with it.
Being out of flow brings its own two obligations, and both were initially missed.
`u.cursor.left` is measured from uPlot's *plotting area* (`u.over`), which it insets from the chart's left edge by the y-axis gutter, while the readout is positioned against `.chart`; passed through unshifted it sat about 50 px - most of a bar at twelve bars across - to the left of the bar it was describing, so `VolumeBars` adds `u.over.offsetLeft` at the point it captures the offset.
And an out-of-flow box centred on the pointer hangs half its width past the panel at either end of the chart, into a `.chart` that sets no `overflow`, so `volumeBarsMath.ts`'s `clampReadoutLeft` holds its centre a half-width inside the panel - measured from the rendered element, because what the readout says is what decides how wide it is.
jsdom applies no CSS module styles, so `getComputedStyle` there reports `static` whatever the stylesheet says: the out-of-flow half of that contract is asserted in the Playwright suite instead, by sweeping the pointer across the chart and measuring that its height has not moved.

**The canvas box is not the plot box, and this branch got that wrong three times.**
Once in the application - the readout offset above - and twice in tests written to guard it: a clamp test hovered 4 px inside the *canvas* to reach the extremes, and the phone-width hover guard positioned the pointer at 2% and 98% of the canvas width.
uPlot insets its plot area by the y-axis gutter and by whatever `padding` the chart passes.
When those tests were written `VolumeBars` had its ladder on the left at uPlot's default 50 CSS px and a `[16, 8, 0, 0]` padding, so on a 390 px viewport the plot spanned roughly `[50, width - 8]` of a canvas under 400 px wide, and both of those fractions fell outside it - where `cursor.idx` is null, `VolumeBars` clears its hover state, and there is deliberately no readout at all.
The ladder is on the right now, `Y_AXIS_SIZE_PX` wide, so the plot spans `[0, width - 40]` and the inset moved sides without going away.
A hover positioned against the canvas therefore asserts nothing while looking like it does: the clamp assertions passed with the clamp removed.
`tests/smoke.spec.ts` now has one `plotArea` helper that every pointer position in the suite is taken from, plus an `alongPlot` for the fractions, so a fourth instance cannot be written one test at a time.

**A `drawAxes` hook inherits the canvas state uPlot left on the context, `ctx.save()` included.**
`save` preserves state; it does not reset it.
uPlot draws each axis's grid with `roundDec(grid.width * pxRatio, 3)` as the line width and fires `drawAxes` immediately afterwards, and `grid.width` defaults to 2, so `streamPanelMath.ts`'s `backgroundHook` was stroking both the pause boundaries and the average reference line at 2 CSS px - heavier than the 1.5 px series it annotates, and ratio-correct only because uPlot had multiplied its own constant rather than because this project chose anything.
Every property a hand-drawing hook depends on has to be set inside it: `ANNOTATION_LINE_WIDTH_PX` is now stated in CSS pixels and scaled through `cssPixelRatio()` exactly as the dash patterns are, and `StreamPanel.test.tsx` seeds its mock context with uPlot's own inherited width so an unset `lineWidth` fails rather than passing silently.

**A `draw` hook is not clipped to the plot box either, so anything it strokes at a fixed value has to check the value is on the chart.**
uPlot fires `draw` after its draw order rather than inside the per-series save/clip/restore, and `TrendChart`'s y scale is `axisScale` over the data, which knows nothing about a reference value.
The decoupling chart is the case that matters: a history that stays above its 5% durability rule resolves `valToPos(5)` below the plot box and the dashed rule would be painted across the x-axis label strip, and an x-zoom into any stretch above 5% does the same on any data.
`TrendChart` returns from the hook when the resolved y falls outside `[bbox.top, bbox.top + bbox.height]`, and its key names the rule only when the value is inside the y scale.
`streamPanelMath.ts`'s `backgroundHook` needs no such guard only because the value it draws is the mean of the data it draws over, which is why the precedent did not carry.

**The weekly and monthly series from `/api/overview` are dense and must never be filtered.**
Before 2026-08-30 the weekly series held only weeks with a run, and a chart drawing it by array index closed the gaps and showed a training history with no weeks off in it.
See `docs/reference/api.md`'s own account of that bug.
`charts/VolumeBars.tsx`'s `periods` prop is documented as dense on the same grounds, and its `markEmpty` mode marks every period whose `runs` is 0, positioned by that period's own index.
The fix has to stay index-aligned, since re-filtering the array before drawing would silently reintroduce exactly the bug it exists to show.

**That mark is an open ring resting on the baseline, not a bar of zero height**, and the distinction is the point of it.
A zero-height bar with a tick over it and a bar too short to see are the same picture, so a week off has to be drawn as something a bar never is: `volumeBarsMath.ts`'s `emptyMarkGeometry` sizes the ring off the bar width and clamps it at both ends, and `barGeometry` still returns `null` for a period of exactly zero, so no zero is ever promoted into a floor-height bar.
At the 3px floor the stroke clamps to the radius and the ring resolves into a solid dot, which is what the full-history strip needs: at 149 weeks on 2026-09-13 one slot there is about 2 CSS px, and the strip only gets denser.
Every size is stated in CSS pixels and scaled through `charts/canvasPixels.ts`: an unscaled size arrives unchanged at a device pixel ratio of 2 and renders at half what it claims, and this mark exists precisely so that a week off reads as deliberate - which it stops doing at half size, on exactly the displays most people have.
It is `ctx.arc` plus `ctx.stroke` where it used to be `ctx.fillRect`, so a test reading the canvas has to record arcs; `tests/canvasSpy.ts` does, and the bars themselves are `arcTo` corners on a filled path while the zero rule is the one remaining `fillRect`, which is what makes every recorded `arc` on that canvas an empty-period mark and nothing else.

**A missing channel is the no-value glyph, never a zero.**
`format.NO_VALUE` (`–`, U+2013, an en dash) is what every formatter in `src/format/index.ts` returns for a `null` or non-finite input, and it is the one glyph for "not recorded" across the whole frontend.
A table cell or a stat never falls back to `0` for a missing heart rate, cadence or ascent, because a real recorded zero and an absent measurement are different facts - see `docs/reference/api.md`'s own nullability rules for why the backend never coalesces one into the other either.
This bug - format the number, then staple a unit onto it, which renders `– km` for a missing distance instead of the bare glyph - was found five separate times across this branch, not once or twice: three byte-identical `paceCell` functions and three different distance-guard idioms, two of which had no guard at all.
Naming it once as a pattern rather than five one-offs is why `format/index.ts` owns the unit-bearing forms directly - `pace(speedMps)` and `distance(metres, digits)`, both returning the glyph or the unit-bearing string and nothing in between - rather than leaving each caller to compose a bare `paceFromSpeed`/`distanceKm` with its own copy of the guard.

**`localWallClock` returns a `Date` whose *UTC* fields hold the local wall clock; read it with `getUTC*`, never `getHours`/`getDate`/etc.**
`format.localWallClock` computes `start_time_utc + utc_offset_s` and hands back a real `Date`, but deliberately stores the *shifted* instant in that `Date`'s UTC fields rather than constructing something whose local-timezone getters would return it.
A local `Date` would make the displayed time depend on the machine's own timezone, and this has to render the same activity the same way on a CI box in another zone as on the athlete's own laptop.
Every caller of `localWallClock` reads it with `getUTCDay`/`getUTCDate`/`getUTCHours`/etc for this reason.
Reaching for the non-UTC getters on that `Date` silently reintroduces the machine-timezone dependency this function exists to remove.

**Recorded laps lead on an interval session, and the *trigger* does not identify a rep.**
Which of the two splits tabs leads is decided from whether `derived.tags` carries a `kind: "effort", tag: "intervals"` row, read in `ActivityDetail.tsx`; where the 1 Hz grid is missing, `components/Splits.tsx` leads with the laps, the only splits left to show.
It is never decided from counting manual laps, which was the original, rejected rule.
On the real interval sessions the reps themselves are usually `distance`-triggered auto-laps and the *recoveries* are the manual presses, so a manual-lap count measures the wrong half of the session.
See "The per-lap role comes from `rep_pattern`, never from lap speed or cadence" below for the same principle applied one level down, to which lap is which.

**That leading tab must be re-decided on every activity, not picked once at mount.**
`components/Splits.tsx` used to pick its leading tab in a `useState` initialiser, which React runs exactly once per mounted instance.
`ActivityDetail` renders `Splits` at a fixed position with no `key`, and the query client holds `staleTime: Infinity` (`main.tsx`), so revisiting an already-cached activity resolves from cache with no pending state in between - the component never unmounts, and the previous activity's tab choice survives onto the new one.
An interval session revisited a second time could load with "Per km" leading, reversing the rule above silently.
`Splits` now tracks which `activityId` its current tab selection was made for and resets to the correct leading tab the moment that id changes, which is also what lets a reader who switches tabs and then gets some unrelated re-render for the *same* activity keep their own choice.

**The per-lap role - rep, recovery, or plain - comes from the analysis layer's `rep_pattern`, read positionally, and must never be re-derived in the frontend.**
`components/splitsMath.ts`'s `rolesFromPattern` reads `ActivityTag.rep_pattern` (added at `ANALYSIS_VERSION` 4), the backend's own per-lap `R`/`W`/`-` string, one character per recorded lap, sorted by `lap_index` first and matched positionally.
An earlier version of this function re-derived the classification from `avg_speed_mps` and `avg_cadence_spm` instead, taking the tag's `rep_count` fastest laps as the reps.
That worked on the one activity it was checked against and failed on the wider real store: five of the nine real interval sessions then carried no `avg_speed_mps` on any lap, so a speed-based heuristic could not even attempt those five; `docs/reference/math/tags.md` has why.
`rep_count` is not simply "how many laps were fast" either, since the backend's own `interval_reps` only counts an `R` lap that sits beside a `W` - one real session has nine laps that read fast but a `rep_count` of 7.
No frontend-side tuning of that heuristic closes the gap; reading the pattern directly is the only way to agree with the backend's own count.
**The frontend never recomputes a metric the analysis layer already owns.**
That rule is this file's to state - it is the frontend's instance of the layering `CLAUDE.md`'s Architecture section imposes one layer down, where "do not collapse these layers or add compute-on-read shortcuts in the API" says the same thing about the API.
`rolesFromPattern` mirrors that adjacency rule rather than numbering every `R`, so the numbered rows are exactly the set `rep_count` names and an `R` the analysis layer did not count reads as a plain lap.
Numbering every `R` rendered "Rep 1" through "Rep 9" under a tab header reading "Laps - 7 reps" on one real session, which is the frontend contradicting a metric it does not own rather than reporting it.

**In a box narrower than 32rem the splits table has four columns**, split, pace, the pace bar and heart rate, so heart rate is on screen without scrolling; distance, time, cadence and elevation join them where there is room.
The last row of a run that ends short of a kilometre is marked by its label, `Partial`, alone.

**A splits table's pace bars are scaled to the range of paces in the whole table, and the lap roles are deliberately not consulted.**
Zero-anchoring was the original and it is what the maintainer reported as "the bars are too even": on `854fd775d479ca9f`, eight laps from 6:16 to 6:57 per kilometre span 90.1% to 100.0% of their cell, a 9.9-point spread the eye cannot separate.
`splitsMath.ts`'s `paceBarScale` takes the slowest and fastest pace anywhere in the table instead, and `paceBarWidthPercent` maps that range onto `MIN_PACE_BAR_PERCENT` to 100.
An interval session is bimodal, so one range does spend most of its span separating the reps from the recoveries: on `6116b2e90f551a6c` the five reps land at 89.4 to 100.0%, a 10.6-point spread about as tight as the complaint.
**That compression is inherent to a bimodal table rather than a fault in the scale, and it was measured against every alternative on that fixture before being accepted.**
Scaling to the reps alone was tried on this branch and reverted: it puts all nine non-rep laps below the range's floor, so each draws at exactly `MIN_PACE_BAR_PERCENT` - one bar width across 1.477 to 2.882 m/s, with the 11:17/km walked recovery and the 5:47/km cool-down pixel-identical.
It buys rep separation by destroying nine rows of fourteen.
Scaling per role group makes a bar comparable only with the bars of its own role, which removes the one thing a single visual column is for, and a logarithmic scale over every row gives the reps about 7 of the 88 points the floor leaves - no better than linear, because no single linear or log scale can spread two clusters internally at once.
What the all-rows range does give is the session's dominant structure, legibly: all fourteen laps get a distinct width, the reps reading near 90-100%, the recoveries near 20-24%, and the warm-up and cool-down in between.
That is what the Laps tab of an interval session is asked - were the reps consistent, and was there a recovery - while the finer rep-to-rep question, 4:12 against 4:33, is answered exactly by the Pace column beside it.
A bar is for relative comparison across the table; it is not a substitute for the number.

**A validator that drops an unknown search key by omitting it from its return value does not actually clean the URL, because TanStack Router merges the validated search back over the raw one.**
`api/activitySearch.ts`'s `validateActivitySearch` narrows and defaults `/activities`'s search params, but the *type* narrowing it buys does not mean the address bar agrees.
TanStack Router computes a matched route's `search` as the raw, entirely unvalidated parent search overlaid with the validator's own return value - confirmed by reading `matchRoutesInternal` in `@tanstack/router-core`, not assumed from its types - so a key the validator *drops entirely* (an unrecognised param, a non-numeric `limit`, an invalid enum) resurfaces unchanged on the object a component's `useSearch()` reads back.
The router's own merge already self-corrects a key the validator sets to a *different valid* value on its own; a clamped `limit=9999` already reads back as `200`.
That is exactly what makes the dropped case easy to miss.
`router.tsx`'s `activitiesRoute` closes the gap with a `beforeLoad` that redirects to the validated search, but only when it differs, and it compares against `location.search`, the raw URL, rather than `beforeLoad`'s own `search` argument - that argument has *already* gone through the same merge and would show a clamped value as already clean, missing exactly the case (a dropped key) this exists to catch.

**React Testing Library's automatic `afterEach` cleanup does not register on its own here, because this project's Vitest config has `test.globals` unset.**
Without an explicit `afterEach(cleanup)` in `src/test-setup.ts`, every test's rendered tree stays in the document after the test ends, so a later test in the same file silently queries a `body` holding several stacked copies of the app, and every `getByRole`/`getByText` throws on the ambiguity instead of testing what that test actually rendered.
The same file also polyfills `window.matchMedia`, which jsdom does not implement at all: uPlot calls it unconditionally at *module import time*, before any chart is constructed.
So any test that pulls in the real `uplot` package fails at import rather than at the point that would explain why - not just a chart test, `router.test.tsx` hit this first by rendering the real route tree.
It also raises Testing Library's `asyncUtilTimeout` from 1 s to 4 s, because the first test in a view file pays that file's cold render, and with one jsdom worker per core that crossed 1 s often enough to fail some file's first test on five of seven full runs on 2026-09-25.

**`preserveAspectRatio="none"` on an SVG that contains text distorts the text, and it is not obvious from the source that it will.**
`charts/ZoneBar.tsx` used to draw one stacked bar as an SVG with a `0 0 101.5 10` viewBox and `preserveAspectRatio="none"`, rendered by CSS at `1024 x 32`.
That is a 10.09x horizontal scale against a 3.2x vertical one, so every glyph inside it came out stretched 3.15x wider than it should be - which is what "the time in zone graph is ugly" turned out to mean when it was measured rather than eyeballed.
The bar also spent the page's full width carrying five zone numbers, and showed no durations, boundaries or shares at all.
It is a table of rows now: plain HTML and CSS with no viewBox to distort, and every number present.
The general rule is that `preserveAspectRatio="none"` and text do not mix - if an SVG has to be non-uniformly scaled, nothing inside it can be a glyph.
`charts/Route.tsx` keeps `xMidYMid meet`, which scales both axes by one factor and is why its scale bar and label stay true.

**The band above the last configured boundary is not an empty zone, and the note on empty zones does not name it as one.**
The device's boundaries are 104, 124, 145, 166, 186 and 207 against a configured maximum of 207, so the seventh zone means "above your own maximum": when this was written, in 2026-09, it held 0 seconds across all 223 activities with zone data.
An empty zone 5 on an easy run is a measurement, so the title's mark says `Nothing in Z5.`; the band above the last boundary is named nowhere.
`zoneBoundaries.isAboveConfiguredRange` owns the rule: a floor and no ceiling, which is what "everything at or above the last boundary" looks like in a bucket, and it keys on the missing *ceiling* rather than on an index, because zone 0 is open-ended at the other end and holds 7152 s of real running.
**It uses the last boundary as a proxy for the configured maximum, which the API does not serve.**
That was exact on this device and on every one of the five profile intervals stored when this was written, in 2026-09; a profile that set its top boundary below the maximum would make the band genuinely reachable, so the rule also refuses to drop a band with any seconds in it, and measured time is never hidden by a rule about configuration.
The real store has since gained older intervals whose zone set tops out below the later maximum, as "The two profile tables" in `docs/reference/derived-layer.md` records, and there the band above the last boundary does hold seconds; the refusal to drop a band with seconds already covers them.
Serving the real `max_hr_bpm` from `/api/overview` and the derived block would let this key on the maximum itself; that was chosen against on 2026-09-12 in favour of shipping, and such a rule would also have to answer for a profile interval with no maximum, which since `ANALYSIS_VERSION` 22 the derived layer fills from the top boundary where the zones are percentages of the maximum and a recorded maximum confirms them, and otherwise leaves null.
The padding that used to extend the index range up to the device's seven is gone with it: its whole stated reason was that the empty top band is still information.
The Overview's time in zone chart does not need the rule: `GET /api/overview`'s `zone_periods` never carries that band, with seconds or without, by the maintainer's choice of 2026-12-09, so `ZoneBar` and its rule now draw only an activity's own zones.

**An empty zone is a measurement; an unmeasured activity is not. The zone section has to keep them apart.**
A zone with no seconds in it is named behind the title's mark, since the device did measure that zone and found nothing in it.
An activity with no `zone_time` rows at all is a different fact: 84 of 307 real runs have no heart rate, so no distribution was ever recorded, and naming seven empty zones there would claim a measurement that does not exist.
The view draws no zone section for it.
`ZoneBar.test.tsx` pins the first and `ActivityDetail.test.tsx` the second.

**A `nowrap` flex row with `nowrap` children has an intrinsic minimum width, and it forces the whole document wider.**
`components/AppShell.tsx`'s header, before the 2026-09-13 rebuild replaced it with `components/TabBar.tsx`, was `display: flex` with no `flex-wrap`, a `white-space: nowrap` brand, a `white-space: nowrap` status, and a `flex: 1` nav with a gap of its own.
Nothing in it could shrink or break, so its min-content width was the sum of all three plus the gaps: a 606 px floor, measured overflowing at 360, 390, 420, 440, 460, 480, 520 and 600 px - every phone in portrait, on every page.
The overflow was on the header; the symptom was the whole page sliding sideways, which is why it was not obvious where to look.
`flex-wrap: wrap` on the row plus `min-width: 0` on the nav fixes it: a flex item's default `min-width: auto` is its content's intrinsic minimum, so allowing the row to wrap is not enough on its own if an item inside it still refuses to narrow.
The Playwright suite has a viewport test for this now, and it distinguishes the two cases that look alike: an element that overflows *inside* something that scrolls it is fine - the wide splits table is meant to scroll in its own wrapper - while an element escaping to the viewport is not.
**Both halves of that test have to be written to see this particular defect, and the obvious forms of each cannot.**
The per-element sweep has to query the whole document rather than `main *`, because `AppShell` renders its chrome as a *sibling* of `<main>`: the header's brand, nav and status - the three children whose nowrap sum was the 606 px floor - were not inside `main` at all, and neither is the `TabBar` `<nav>` that replaced them, so a query rooted there matches none of it.
And the page-level check has to read `document.documentElement.scrollWidth` against its `clientWidth`, not any element's own box.
`body` is a block with `width: auto` and `.shell`/`.header` are block-level flex containers, so each of those boxes stays at the width available while its *items* overflow.
Reproduced in Chromium at a 390 px viewport against the pre-fix header rules: `scrollWidth` runs out to the header's own intrinsic floor while `document.body.getBoundingClientRect().right` reads 390 in the healthy state and the broken one alike.
A `body`-box assertion is a constant, not a check.

**A pace sort is a speed sort, and the mark has to say what the reader sees rather than what the query asked for.**
No pace is stored anywhere (CLAUDE.md, "Never store pace"), so `views/Activities.tsx`'s Pace field carries `sortKey: 'avg_speed_mps'`.
`toggleSort` asks for `desc` on a field's first click, which in speed means the fastest run first - the maintainer's choice, and the same "biggest number first" behaviour every other field has.
The consequence is that the *indicator* inverts: descending speed is ascending pace, so a caret pointing down beside "Pace" would tell the reader the slowest run is on top while the fastest one is.
That is what `indicatorInverted` on the field and `sortState` exist for, and Pace is the only place either is used.
`sortState` returns one direction, and both the drawn caret's rotation and the visually hidden word in the pill's accessible name come from it, so what a screen reader announces and what a sighted reader sees cannot disagree; the first version inverted only the arrow and announced "descending" over an up-arrow.
Every other field sorts by the unit it displays and needs neither.

**The Pace stat used to be empty on most cards, and what fixed it was a metric definition rather than a rendering change.**
Measured on 2026-09-03: only 83 of 307 runs carried a canonical `avg_speed_mps`, every one of them from 2026, because of an ingestion bug rather than the device; see `docs/reference/math/units.md`, "Coverage".
The stat rendered the no-value glyph on 73% of the list and the pace sort ordered 83 cards with 224 below them.
The information was never missing from the store, since all 224 had a derived `distance_m` and `moving_time_s`, but deriving the stat changes what the 83 populated cards mean, so it went to the maintainer as a decision rather than being fixed silently.
It was taken on 2026-09-12: `ANALYSIS_VERSION` 7 stores `activity_metrics.avg_speed_mps` and the API serves it, so the stat is now populated for every run.
The cards that still fall back to the device's own value are the non-running ones, which the derived layer does not cover, and the running cards whose canonical distance or derived moving time is not positive, which the derived column is null on.
`docs/reference/math/units.md` argues which distance the derived value divides and why a card cannot say which of the two it carries.

**The progression chart is SVG rather than uPlot, and the reason is per-point hit testing.**
Every point on it has a hover readout of its own and is a link to its activity, and uPlot draws to a canvas where that would need a hit-test layer of our own on top of a cursor that snaps to the nearest x rather than to a point.
An SVG `<circle>` is its own hit target, and TanStack's `Link` renders an `<a>` around it that the browser already understands - modifier-click opens a new tab with no code here.
`charts/Route.tsx` is SVG for a related reason.
The cost is that uPlot's conveniences have to be rebuilt: `progressionMath.ts` owns the axis placement, and the hover readout's position is derived from the viewBox, which only works because `ProgressionScatter.module.css` imposes the viewBox's own aspect ratio on the panel so the SVG fills it exactly.
Only its `top` is still a plain percentage of that box, though.
Its `left` and its above-or-below flip are decided in real panel pixels from the component's own measurements of the panel and of the readout, the horizontal one through the same `volumeBarsMath.clampReadoutLeft` the uPlot readouts use, because a percentage of the viewBox is not comparable with a box whose width and height are CSS pixels: unclamped, the rightmost point's half measurably widened the document to 644px in a 606px viewport, and a viewBox fraction of the height let a point near the top edge overflow the panel above at phone width.
The same "adds no layout height" rule applies to that readout as to every uPlot readout - see the resize-loop trap above - even though there is no uPlot underneath.

**A chart of times has the fastest at the top**, as Trends' predictions and the Plan's trajectory do, so an improvement climbs on every page.
SVG y grows downward, so `progressionMath.scatterLayout` maps a *smaller* elapsed time to a *smaller* y, and the tests assert exactly that.
Until 2026-12-23 this chart alone drew faster lower, so that the staircase stepped down with the records, and a reader going from it to Trends met the same quantity upside down.
The route chart is the same component and turned with it.
The axis is one continuous linear one, never broken or clipped, so the chart never misrepresents the size of a gap; it is merely not anchored at zero, for the same reason no trend axis here is.

**The race-prediction caveat is required for the same reason: it says which column is the prediction.**
The race-day column is the prediction; the ordinary-runs column reads what typical training supports, because its calibration was fitted against the best 5 km inside six weeks of training rather than against races.
On 2026-10-06 it put the 10 km 3.5% slower than the best-effort models' range, which read as a bug until the caveat said why; on the series as of 2026-11-16 the gap at the newest run is 4.9%.
`docs/reference/math/predictions.md` measures the gap and records why the column is not hidden whenever a best effort exists: over the history that rule would never have shown it.
So the frontend must keep the ordinary-runs column and line visually secondary and keep the caveat behind the card's mark; promoting either to race day's weight would show two disagreeing predictions with nothing saying which to read.

**The VO2max chart's caveat that the level is a model output is required, first behind its mark.**
On the history it was developed against, the heart rate based estimate sits well above VDOT with a small spread in that ratio, and it reads above what the athlete's own performances support.
The level also scales directly with the configured maximum heart rate, a device setting rather than a measurement.
`docs/reference/math/vo2max.md` measures both, and the page states the viewer's own offset and spread through `charts/trendsFindings.ts` rather than that document's figures.
The decision recorded there is to report the raw model output and *state with the chart* that only the trend is defensible, rather than calibrate the series onto the VDOT scale, which would invent precision from two of our own models with no external reference.
Removing the sentence to tidy the page removes the one thing that makes the number honest; `Trends.test.tsx` asserts it is rendered.
Garmin's line does not lift the caveat: Garmin's number reads heart rate against running speed too, so it is a model of the same family, and on the history it was developed against the smoothed heart rate estimate sits above it, with a gap that swings rather than holding constant.

**The reference-pace series carry their ordering in colour, and in colour only.**
They were told apart by line weight, slow lightest at 1 px and fast heaviest at 2.4 px, in palette entries 1 to 3.
Two things were wrong with that and only one of them was the weight.
Three shades of weight read as three chart elements of different importance rather than as three positions on one ordinal scale, so the slow reference looked unimportant rather than slow; and the categorical palette is for unordered things, which is the same mistake the zone ramp was created to fix one level down.
So `TrendSeries.emphasis` is gone, every line is `LINE_WIDTH_PX`, and a series names the custom property it is stroked with through `colorVar`, which is what lets the three paces take `--pace-1` to `--pace-3` while every other chart keeps the palette in its fixed order.

**Plotting the raw per-run reference-pace values is what made the three lines one band, and no presentation change fixes it.**
Measured over the real store on 2026-10-16, across the 227 activities that enter the fit: the median difference between the fast and slow heart rate series on the same run is 0.30 times the median difference between one run and the next at the median reference pace, whose 95th percentile is 13.5 times that gap.
The noise is 3.4 times the separation.
That is why the charts plot the analysis layer's stored smoothed columns, on a trailing 42-day window that brings the run-to-run step to 0.085 of its raw median while the gap holds at 0.98 of its own.
Stated as one ratio: raw, the gap is 0.30 times the run-to-run step, and smoothed it is 3.44 times it.
Take both from `docs/reference/math/efficiency.md`'s smoothed-series table rather than recomputing them here, which is how 2.88 was once written down as 2.8.
The raw values stay only as one faint scatter behind the median line - the VO2max chart's own rule that smoothing must not hide its inputs, without three scatters behind three lines.

**That scatter costs about two thirds of the separation the smoothing bought, and the trade is deliberate rather than unnoticed.**
Measured on 2026-09-12 over the 208 fitted runs: the raw median-reference values span 3.1 times what the three smoothed lines do, and the shared axis has to cover them, so the lines occupy 32% of the panel height.
The median gap between the fast and slow lines therefore renders as 3.5% of that height rather than the 10.8% it would get on an axis fitted to the lines alone.
This is the same shape as the pace-axis trap above, where a full-range pace axis put the visible band in 21.9% of the panel against 55.8%.
It is kept because the alternatives are worse: dropping the scatter breaks the rule that smoothing must not hide its inputs, and fitting the axis to the lines while still drawing the scatter would clip real measurements off the top and bottom of the panel, which is a chart that lies about its own inputs rather than one that crowds them.
A taller panel does not help, since it scales both spans equally.
Anyone revisiting this should change it only with a measurement, and should read `docs/reference/math/efficiency.md`'s smoothed-series table first.
The smoothing is the analysis layer's, never this layer's: see "The frontend never recomputes a metric" above.

**The flag names no cause, and neither does the copy.**
The maintainer questioned a half marathon the progression chart then marked ineligible, and the copy then called it a GPS jump.
It is eligible, and the record, since `ANALYSIS_VERSION` 10 on 2026-09-27; see `docs/reference/math/best-efforts.md`, "The speed-agreement check".
Examined on the 1 Hz grid, that run's position advances steadily through the flagged moment, about 12% faster than the speed channel, which holds level, while the distance channel alone gains 15.2 m in one second, nearly five times what the speed channel accounts for.
The flag is correct under its own rule, which tests the odometer's implied speed against 12.5 m/s; the words were not, so the copy now says a jump in the recorded distance.
**Do not replace the old claim with its opposite.**
What causes these is genuinely open - the clean channels above point one way, and the fact that the jumps appear on outdoor runs and never on treadmill ones, which use no GPS at all, points the other - so a hedged "nothing jumped in the GPS" is a stronger claim than the evidence supports while reading as scrupulous.
Every site names what `contains_jump` is defined on and stops there.
The API's own `ineligible_reason` reads the same words and is displayed verbatim, because it is the analysis layer's prose and this layer does not parse or rewrite it; `ProgressionScatter.test.tsx` asserts the verbatim display rather than the wording, so the string stays the analysis layer's to change.

**The trend charts' x axis is a day number with hand-placed ticks, not uPlot's time scale.**
uPlot's `time: true` scale places its ticks at *machine-local* midnights and formats them with local getters, so the same store would tick differently on a laptop in another timezone, and its formatter is not the `MONTHS` table every other date in the application comes from.
`trendChartMath.dateAxisSplits` places month or year starts at a uniform stride instead, and `dateTickLabels` drops the month once every tick is a 1 January.
Uniform matters for the reason `streamPanelMath.paceAxisSplits` records: a ladder stepping 1, 1, 1, 2 months reads as an error even though every label on it is true.
A range holding no first-of-month gets a uniform *whole-day* ladder instead, labelled `D Mon` by `format.dayMonthLabel`, without the year because such a range only ever covers one month.
That is not a corner case: the progression chart pads a distance's history by 14 days either side, so a distance with a single mid-March effort spans 2 to 30 March and drew no date ticks at all before the fallback existed.
An empty month ladder is retried at finer strides from `MONTH_STRIDES` before the day ladder is reached, because anchoring can step over every month start in a range that holds plenty of them - a four-year span on a narrow panel picks the 60-month stride, whose multiples are one January in five - and answering that with whole days gave 106 unyeared `D Mon` ticks on a four-year axis.

**The two range filters cross a unit boundary, and `views/Activities.tsx` is where they cross it.**
The URL and the API carry metres and seconds like every other quantity in this project; a reader thinks in kilometres and minutes.
So the control renders the converted value and writes back the SI one, and nothing downstream ever sees a kilometre - which also means a shared link and an API request say the same thing.
A bound at a stop is `undefined`, which removes the filter, rather than a number: at the bottom, 0 would be a filter that happens to match everything, and the difference shows up the moment a reader clears a filter expecting it to go away, or shares the URL afterwards.
That rule belongs to the end that can reach the stop, which is why `Activities.tsx` has a `lowerAsSi` and an `upperAsSi` rather than one conversion applied twice.
The top stop is reported by the control itself, as `undefined`; a zero arriving from the *upper* handle is the bottom of its travel and a real ceiling that matches nothing, so it goes to the URL as `max_distance_m=0`.
Coercing that one away too dropped the filter while the readout still read "0 km to 0 km", which is the single state where the control contradicts the table beneath it.

**The top stop means "and above", not the number on it.**
Six of the 307 real runs are longer than 20 km and eight are longer than 2 hours, so a slider that capped at its top stop would hide real runs from a reader who had asked for none to be hidden.
`RangeFilter` reports `undefined` there and the caller drops the key, and the label reads `20 km+` and `2h+` at that stop so the behaviour is visible rather than inferred.
The bottom stop is deliberately not symmetric with it: `0 km` is a true statement about the bottom of the range and a no-op filter, while `20 km` at the top would be a false ceiling.
A bound from outside the slider's own range is reachable - a hand-edited URL, or a link shared before a stop moved - and the handle clamps to the track for it while the readout keeps saying what the filter actually is, because a control that silently renamed a 999 km floor as 20 km would leave a reader staring at an empty table with no way to see why.
Two native `<input type="range">` elements over one track is the whole implementation, with the ticks a `<datalist>` already draws; no package was added.
`pointer-events: none` on the input with `auto` on the thumb is load-bearing rather than cosmetic: without it the upper input swallows every press aimed at the lower handle, which is unreachable by pointer while the keyboard still works - the kind of half-broken that passes a unit test.
Their stacking order is the other half of that: two absolutely positioned inputs stack in DOM order, so the maximum takes every press where the two thumbs coincide, and at the top stop that is a dead end rather than an inconvenience - the upper handle is already clamped there and cannot be dragged away to uncover the other one, leaving the filter frozen at "20 km to 20 km+" for a pointer user.
The component raises the minimum input in front exactly there, where it is the only handle with room to move, and leaves the maximum in front everywhere else, where coinciding is recoverable by dragging it to the right.

**Checking a rendered map needs the maintainer's Windows browser, not headless Chromium run from inside WSL.**
A headless Chromium launched from WSL reached `127.0.0.1:8787` while the maintainer's Windows browser on the same machine, pointed at the same dev server, did not, so a map can only be confirmed by hand in the Windows browser rather than trusted from a WSL-side headless run.
Tiles are still served from the app's own origin either way: `charts/basemapStyle.ts`'s `buildStyle` builds every URL - the `pmtiles` source, the glyphs and the sprite - from `window.location.origin`, so the mismatch is in what each of the two browsers can reach on this machine's network, not in where the application looks.

**The fonts are self-hosted (`theme/fonts/`) rather than fetched from Google Fonts, for the same reason the basemap is self-hosted too: this application is offline and private.**
Both would add a network dependency an otherwise fully local application does not otherwise have, and viewing the map makes no request that leaves the machine at all - the archive is fetched once, by `activity-analysis tiles`, and every tile, glyph and sprite the page then asks for comes back from the app's own origin rather than a public tile provider that would see the athlete's home coordinates on every page load.

**A placed cursor still passes `false` to `setCursor`, and it should keep doing that even though nothing in `StreamPanel.tsx` reads a hook it might loop back through any more.**
`StreamPanel`'s `placeCursorAt` writes `chart.setCursor({...}, false)` for the reason `charts/VolumeBars.tsx` and `charts/TrendChart.tsx`'s own hover readouts already state for their own, unrelated `setCursor` hooks: passing `true` fires uPlot's `setCursor` hook, and a hook listening there cannot tell a placement the store itself asked for from a fresh pointer move.
`StreamPanel` no longer wires a `setCursor` hook at all - three rounds of trying to guard it against uPlot's own non-interactive replays (construction, `setData`, a scale change, and a stale `cursor.event` object reused on one of those) each fixed one shape of the bug and left or reintroduced another, so the moment is read from native `pointer*` events on `chart.over` instead, and cursor placement is deferred to uPlot's own `ready` hook, which fires once per chart right after its first commit gives the x scale a range - calling `setCursor` any earlier, while `chart.status` is still `0`, is what uPlot then draws at the plot's right edge, since `valToPos` returns `Infinity` until then.
`false` on `placeCursorAt`'s own call stays regardless, because a `setCursor` hook wired back into this chart in the future - the way `VolumeBars` and `TrendChart` still have their own - would otherwise read every placement as a new interaction.

**uPlot hides a chart's cursor on `mouseleave`, which a browser fires after `pointerleave`.**
`StreamPanel` clears the pointer on `pointerleave`, and the placement that follows puts every chart's cursor at whatever moment is left, a paused replay's head among them; uPlot's own `mouseleave` listener then hid the cursor of the chart just left, so that chart was the one without a line.
`onChart` adds a `mouseleave` listener of its own after uPlot's, on the same element, so it runs second, and it places the cursor again straight from the store, since a pointer that left on the head's own sample changes no moment and reruns no effect.

**A flavour switch drops every custom source and layer on the map, `route-pace` included, and fires a fresh `style.load` on the same map instance.**
`RouteMap` keeps the run's current pace pieces in a ref (`paceFeaturesRef`) for exactly that reason, so `style.load` can rebuild `route-pace` from whatever pace the panel currently holds rather than from whatever it held when the map was first built.
The replay's own reveal used to ride the same mechanism, a per-piece `line-opacity` feature-state toggled as the head advanced; it is gone now; see "Replay" above for why, and for what a flavour switch means for a replay in progress today - `style.load` only needs to re-hide the coloured line and show the outline again, gated by `styleReady`, while the growing line itself lives on `ReplayCanvas`, entirely off the map's own style.

**`touch-action: pan-y` is scoped to uPlot's own overlay element, `.u-over`, not to the panel around it.**
`StreamPanel.module.css` puts it there because `.u-over` is what actually receives the pointer events a touch drag reads the moment from, and touch's default action is decided per element: `pan-y` keeps a vertical swipe scrolling the page, and only the tap and the horizontal drag that pick the moment are this element's to take.

**A disabled query stays pending for good, so `isPending` alone does not mean loading.**
`views/Plan.tsx` asks for no runs for a version with no weeks (`enabled: span !== null`), and TanStack Query reports a disabled query with no data as pending for as long as it stays disabled.
The page reads loading as `span !== null && runsQuery.isPending`; on `isPending` alone, a plan with no weeks would say its runs were loading forever.

**A shell command left to the browser breaks at the hyphens inside a goal id**, which reads as two arguments.
`ProposalPanel.tsx`'s `Command` sets each word in a `white-space: nowrap` span, so the line breaks only between words.
