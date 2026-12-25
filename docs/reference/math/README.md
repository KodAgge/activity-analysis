# The calculations

This directory explains the arithmetic behind every metric this project computes.

It exists for two reasons.
The first is practical: several of these calculations look like one-liners and are not, and the reasoning that picked one formula over an equivalent-looking alternative is invisible in the code.
The second is that a training analysis tool is a genuinely interesting piece of applied geometry, numerical analysis and physiology, and there is no good reason to hide that.
If you arrived here curious about how a watch turns a stream of coordinates into a race prediction, start reading at stage 1 below and keep going.

Each document derives its formulas rather than asserting them, states what the alternatives were and why they lost, and quantifies the error that remains.
Where a number appears, it was computed from the committed fixtures in `data/examples/` or measured on a real export, not recalled from a reference.
Most documents include the snippet needed to reproduce their numbers.

## How to read the notation

All mathematics here is written in the units the code actually stores, which are SI throughout.
See `CLAUDE.md` for the reasoning behind that rule.

| Symbol | Meaning | Unit |
| --- | --- | --- |
| $\varphi$ | latitude, positive north | radians in formulas, degrees in the schema |
| $\lambda$ | longitude, positive east | radians in formulas, degrees in the schema |
| $R$ | Earth radius used by the sphere model | m |
| $\sigma$ | central angle subtended by two points at the Earth's centre | radians |
| $d$ | distance along the ground | m |
| $z$ | altitude above the ellipsoid | m |
| $v$ | speed | m/s |
| $t$ | time | s |
| $g$ | gradient, rise over horizontal run | dimensionless |
| $\varepsilon$ | machine epsilon of IEEE 754 binary64, $2^{-52} \approx 2.22 \times 10^{-16}$ | dimensionless |
| $u$ | unit roundoff of IEEE 754 binary64, $u = \varepsilon/2 = 2^{-53} \approx 1.11 \times 10^{-16}$ | dimensionless |

A subscript indexes a sample: $d_i$ is cumulative distance at sample $i$.
A $\Delta$ prefix is a forward difference: $\Delta \varphi = \varphi_2 - \varphi_1$.

Pace never appears as a stored quantity, only as a presentation of $v$.
A pace of 5:00 per kilometre is $v = 1000 / 300 = 3.\overline{3}$ m/s.

## The pipeline

A sample enters as a row in a FIT or GPX file and leaves as a point on a trend chart.
These are the stages it passes through, in order.

| # | Stage | Status | Where the maths lives |
| --- | --- | --- | --- |
| 1 | Decode the source file | built | no maths beyond parsing, see `ingest/fit_reader.py` |
| 2 | Normalise units | built | [units.md](units.md) |
| 3 | Coordinates to distance | built | [geodesy.md](geodesy.md) |
| 4 | Establish activity identity, deduplicate | built | [identity.md](identity.md) |
| 5 | Resample to a uniform 1 Hz grid | built | [resampling.md](resampling.md) |
| 6 | Extract best efforts | built | [best-efforts.md](best-efforts.md) |
| 7 | Fit efficiency metrics and decoupling | built | [efficiency.md](efficiency.md) |
| 8 | Estimate VO2max, predict race times | built | [vo2max.md](vo2max.md), [predictions.md](predictions.md), [goal-odds.md](goal-odds.md) |
| 9 | Adjust speed for gradient | shelved | [section 9 below](#9-adjust-speed-for-gradient) |
| 10 | Count streaks and consistency | built | [consistency.md](consistency.md) |
| 11 | Classify the session, tag it | built | [tags.md](tags.md) |
| 12 | Name where the activity happened | built | [places.md](places.md) |
| 13 | Count time in heart rate zones | built | [zones.md](zones.md) |
| 14 | Group runs into routes, extract route records | built | [routes.md](routes.md) |
| 15 | Count days since the previous run | built | [rest-days.md](rest-days.md) |
| 16 | Claim the ground each loop encloses, accumulate the territory | built | [territory.md](territory.md) |
| 17 | Count a run slower than 9:00/km as a walk | built | [reclassification.md](reclassification.md) |
| 18 | Estimate threshold heart rate, zone each run on it, weigh the load as TRIMP | built | [threshold-and-load.md](threshold-and-load.md) |
| 19 | Project a training plan's fitness, fatigue and form | built | [plan-projection.md](plan-projection.md) |
| 20 | Measure each run against the longest run of the 30 days before it | built | [single-run-spike.md](single-run-spike.md) |
| 21 | Grade each eligible best effort against the standard for the athlete's sex and age | built | [age-grading.md](age-grading.md) |
| 22 | Place Garmin's VO2max in published populations of the athlete's sex and age | built | [vo2max-percentiles.md](vo2max-percentiles.md) |
| 23 | Scale a run to the official distance the athlete gave | built | [best-efforts.md](best-efforts.md#correcting-a-run-to-its-official-distance) |
| 24 | Simplify every activity's track for the browser's thumbnails | built | [tracks.md](tracks.md) |
| 25 | Tell runs on a 400 m track from road runs | built | [track-runs.md](track-runs.md) |
| 26 | Correct a track run's distance from the lanes the athlete gave | built | [track-runs.md](track-runs.md#correcting-the-distance-from-the-lane) |
| 27 | Compare the last four weeks' distance with the four before | built | [volume-change.md](volume-change.md) |
| 28 | Hold a training plan to the training rules | built | [plan-rules.md](plan-rules.md) |
| 29 | Leave out the heart rate a run starts with before the watch finds the pulse | built | [hr-misreadings.md](hr-misreadings.md) |
| 30 | Estimate the pace that keeps heart rate under a ceiling | built | [ceiling-pace.md](ceiling-pace.md) |

Stage 17 runs between stages 5 and 6: it needs the grid's moving time, and an activity it counts as a walk reaches none of the stages after it. It is numbered last because it was added last, and the numbers above are cited elsewhere.
Stage 23 runs between stages 5 and 17, for the same reason: every stage after resampling, the walk rule included, reads the corrected run.
Stage 29 runs right after stage 5, on the grid as recorded, so every stage that reads heart rate leaves the same seconds out.
Stage 25 runs after every run's own stages and before every stage over the whole history, and stage 26 then sends each run with lanes through its own stages again, so those too read the corrected run.

Stages 10 and 19 are not part of the derived pipeline.
Stage 10 is computed at read time by the API, from the local dates of the stored runs, because it depends on today's date and so has no fixed answer to store.
Stage 19 is computed by `plan propose` when it stores a plan version, from the plan and the measured load series, and stamped on the version.

Stage 9 gets a document here only if its code lands, because a derivation written before the implementation drifts from it and there is nothing to check it against.

Stages 5, 6 and 13 shipped with phase 2 without their derivations, and got them in phase 4, when best efforts became the input to race prediction and the reasoning behind their extraction stopped being optional.

### 1. Decode the source file

A FIT file is a binary stream of typed messages, decoded by `fitdecode`.
The messages that matter are `record` (one per sample), `lap`, `session`, `user_profile`, `sport` and `activity`, the last of which carries the `local_timestamp` the recorded UTC offset is read from.
Records are smart-sampled by the device at irregular intervals, 1 to 9 seconds on the reference fixture, which is the single fact that forces stage 5 to exist.

GPX is XML, with heart rate and cadence hidden in a Garmin extension namespace.
It carries no laps, no zones and no athlete profile, and its speed must be derived rather than read.
[geodesy.md](geodesy.md) quantifies what that costs.

### 2. Normalise units

Three conversions, each applied exactly once, at the ingestion boundary.
Coordinates arrive as semicircles, a fixed-point angle encoding.
Cadence arrives as revolutions per minute for one foot, which is half the steps per minute a runner would recognise.
Speed and altitude arrive in two variants, and the enhanced one is preferred.

[units.md](units.md) derives all three and measures the resolution each one actually delivers.

### 3. Coordinates to distance

Needed only for GPX, because a FIT file carries a device-measured cumulative distance that is better than anything derivable from coordinates.

[geodesy.md](geodesy.md) derives the haversine formula from the spherical law of cosines, shows by measurement why the law of cosines itself is unusable at running sample rates, and bounds the error left over from modelling the Earth as a sphere.

### 4. Establish activity identity, deduplicate

The same run often arrives twice, once as a Garmin FIT file and once as a Strava export, and the two copies disagree about almost everything except when the run started.
Identity therefore hashes the start time alone, and reconciles everything else within a tolerance.

[identity.md](identity.md) works through why every more obvious identity scheme fails, what the tolerance windows cost, and the one property the reconciliation relation does not have.

### 5. Resample to a uniform 1 Hz grid

Rolling-window metrics on an irregular grid are either wrong or need per-sample weighting.
Every metric downstream of here therefore runs on a uniform 1 Hz derived grid.
The subtlety is deciding what each gap in the recording was, because duration alone cannot tell a stop from a slow stretch of smart recording.

[resampling.md](resampling.md) derives the two-part gap rule from the measured gap distribution, quantifies the interpolation error, and works through why the grid must never hold distance across a gap.

### 6. Extract best efforts

For each of a set of standard distances, the fastest time in which the activity covered that distance.
A two-pointer sliding window over the cumulative-distance array finds all of them, in time linear in the number of samples.

[best-efforts.md](best-efforts.md) proves the sweep's invariant, derives why efforts are elapsed time spanning pauses rather than moving time, derives the speed-agreement check that lets a flagged jump the measured speed confirms count, and states the known under-detection of implausible distance jumps that phase 4's predictions inherit.

### 12. Name where the activity happened

A nearest-neighbour search on a sphere against a bundled table of 170 911 populated places, entirely offline - a start position locates the athlete, and a geocoding API would receive every one of them.

The search is one vectorised haversine. The interesting part is that "nearest" is measurably the wrong answer: GeoNames' populated places include city districts, so a run from a city centre resolves to the district it started in, which is true and is not what anybody means.

[places.md](places.md) derives the correction, shows the two real starts that an unconditional population preference breaks, and measures the ratio gate that separates a city from its own district.

### 7. Fit efficiency metrics and decoupling

The stage that justifies the project.
Cadence and heart rate both rise with speed, so plotting either one raw over months mostly measures how fast the athlete happened to run.
Fitting the relationship and reading it off at a fixed reference pace separates the change in the athlete from the change in the session.
The fit is not the per-activity one the original design specified: this athlete's runs are too evenly paced to carry a slope, so each activity's own slope is shrunk toward one shared across the history, weighted by a standard error that has to come from a block bootstrap rather than from ordinary least squares.

[efficiency.md](efficiency.md) derives the three reference paces, the shrinkage and its weights, why the warm-up cannot be excluded from the fit, why the naive standard error is ten times too small, and aerobic decoupling, which does leave it out.

### 8. Estimate VO2max, predict race times

Two estimates of VO2max, neither a measurement: Daniels' VDOT, which inverts a best effort into the VO2max an average-economy runner would need to run it, and a heart-rate estimate in Garmin's family, which divides the oxygen cost of a steady speed by the fraction of maximum the heart rate implies.
On the real history the heart-rate estimate sits at about 1.6 times VDOT, and the level of either is a model output; only the trend is claimed.

[vo2max.md](vo2max.md) derives both, sources every constant, states the regression inversion the heart-rate method rests on and bounds its bias against a properly directed published fit, shows by measurement why the reported series is a trailing 42-day mean, and compares both against Garmin's own VO2max.

Race times come from two series in VDOT, inverted to a time at any distance: one from the mean of the three best runs in the last 90 days, with a band measured from its own error against the best run of the following four weeks that held a race-like effort, and one calibrated from the smoothed heart-rate estimate, which needs no maximal effort, carries the residual band of its calibration, and reads what typical training supports.
Each is a daily value averaged over 42 days, which on the real history moves neither by more than 0.17 VDOT units in a day, and each run's row stores the value on its day, which is what the charts draw over time.
The race-day number is apart from both: up to 10 km the best single run of the last 90 days, scored against each past race.

[predictions.md](predictions.md) derives the two series and the race-day number, measures them against the best run of the following four weeks and measures how far they lag a rise and a fall, records why Riegel, Cameron and a critical-speed fit were removed, measures why the ordinary-run prediction sits slower than the best efforts after a breakthrough run, traces the error that propagates from an undetected jump in the recorded distance into a predicted race time, fits the four-week rate the Plan view sets against the plan's, and derives the expected race time the Plan view draws up to race day.
[goal-odds.md](goal-odds.md) counts the best-efforts series' past errors into the chance of a plan's target, and measures how much worse that chance holds months before the race.

### 9. Adjust speed for gradient

Not built.
The method would scale each second's speed by the metabolic cost of running at that second's gradient, from the Minetti et al. (2002) cost curve, relative to its cost on flat ground, with the gradient smoothed over about 40 m of distance and clamped to ±45%, the range the curve is validated over.
It was shelved on 2026-10-16 after a probe found it removes no terrain bias on this athlete's runs.
Over 103 easy, steady and long outdoor runs, with a simplified per-run linear fit, heart rate at the reference pace correlates with climb per kilometre at +0.109 on raw speed and +0.120 on grade-adjusted speed, and the adjustment narrows that value's spread across runs by 6%.
It makes the cadence fit worse, its residual growing by a median 10% per run, because cadence follows the ground covered rather than metabolic cost.
What remains of the case for it is terrain heavier than this history holds, and the route's pace colouring, which reads a climb as slow.

### 10. Count streaks and consistency

Whether the athlete trained, as opposed to how much, reduced to a current streak, a longest streak and a count of active weeks in the last year.

[consistency.md](consistency.md) derives why the unit is the week rather than the day, why an unfinished week cannot count against a streak, and what the bucket key has to be so that a run belongs to the week the athlete ran it in.
It also defines the Overview's 9-week distance trend and why its line ends before weeks the store knows nothing about.

### 11. Classify the session, tag it

One exclusive effort tag, Easy, Steady, Intervals or All out, plus the additive Long run and PR flags, each carrying the numbers that fired it.
The Intervals rule reads the recorded lap sequence rather than per-kilometre splits, which the original rule read and which cannot see a rep run as a sub-kilometre lap.

[tags.md](tags.md) derives the rule from cadence and pace, gives the score of the two rules it replaced, and quantifies the one error that survives.

### 13. Count time in heart rate zones

Seconds of a run spent in each of the athlete's configured heart rate zones, counted on the 1 Hz grid.
The device writes its own totals into every FIT, which makes this the one derived metric in the project with real ground truth on real data.

[zones.md](zones.md) derives the boundary convention from those totals, shows the alternative off-by-one that a boundary closing its zone would produce, and explains why the two answers still differ by up to 46 s.

### 14. Group runs into routes, extract route records

Whether the athlete is getting faster on a loop run repeatedly, which controls for the hills and the surface because the ground is the same one, unlike a best effort taken from any run.
Two runs are the same route when their resampled traces stay close on average and nowhere stray far once the first and last 5% are set aside.

[routes.md](routes.md) derives the projection, the grouping thresholds and why complete linkage was chosen over single linkage, and states the eligibility and ranking rules a route record follows.

### 15. Count days since the previous run

How many local calendar days separate a run from the one before it in the running history, added for the Distributions view's "days since previous run" variable.
Written into `activity_metrics.days_since_previous_run`, whole-history and null on the first run.

[rest-days.md](rest-days.md) derives the local-date arithmetic, why the unit is a calendar day and not elapsed hours, and why the column is computed once over the whole history rather than per filtered view.

### 16. Claim the ground each loop encloses, accumulate the territory

A run whose last position is within 200 m of its first closes a loop, and the ground its closed track encloses is claimed; the territory is the union of every claim, accumulated in start-time order so each run also records how much of its ground was new.
Every area is an ellipsoidal area, read on an equal-area projection this project implements.

[territory.md](territory.md) derives why the shoelace area of a self-crossing track is not the ground it encloses, measures the width at which an out-and-back's slivers stop and genuine ground starts, derives the ellipsoidal Lambert azimuthal equal-area projection and checks its areas against the WGS84 geodesic, and measures the region and display rules.

### 17. Count a run slower than 9:00/km as a walk

An activity recorded as running whose average moving pace, the device's session distance over the grid's moving time, is slower than 9:00/km is counted as a walk.
It gets one row in `sport_reclassifications` and nothing else from the derived layer, and the `activities` view serves it as `walking`, so every running query leaves it out without knowing the rule.
Most of what it catches are treadmill sessions, which is why the distance is the session total rather than the footpod's odometer.

[reclassification.md](reclassification.md) explains why each term is moving time, the canonical distance and pace rather than cadence, measures the empty band 9:00/km falls in, and counts what the walks carried into the derived layer before the rule.

### 18. Estimate threshold heart rate, zone each run on it, weigh the load as TRIMP

The heart rate at lactate threshold, read from the final 20 minutes of the 30 to 60 minute efforts that were themselves hard, on runs tagged all out, as Friel's field test reads it, with a guard against a walk or a stop inside them, and time-versioned like the athlete profile.
Five zones as percentages of it split each run's heart-rate time.
Each run's load, and that of tennis, a ride and other cardio, is Banister's TRIMP, every second weighed by where its heart rate sits between the measured resting heart rate and a maximum read from the history's peaks, and the daily TRIMP gives fitness, fatigue and form as exponentially weighted means, with their weekly means beside them.
Its inputs are the whole history's best efforts, the runs not known to be outdoors, the runs the effort tag calls all out, the running athlete profile, the canonical daily resting heart rate and the written grids; it reads nothing the fitness pass writes, and runs before it because the fitness pass scores the best-efforts band only over the four weeks that hold a run with a threshold reading or a race the athlete marked or gave an official distance.

[threshold-and-load.md](threshold-and-load.md) derives the eligibility rule and why each part of it exists, the zones, TRIMP and the rest and max it rests on, the two time constants and the weekly means, and measures the stop guard, the fall guard, the window and the minimum reading count, the rest and max windows, the sawtooth and an outside check against Strava's Relative Effort on the real store.

### 19. Project a training plan's fitness, fatigue and form

Each plan week's planned TRIMP, its zone minutes priced at the athlete's recent TRIMP per minute in each zone, spread over the week's sessions by their planned duration, run through stage 18's recursion from the last measured day to the race.
A goal queued behind another runs the other's plan up to its own first week.
The stamp holds the start, the race-morning values and the weekly means.

[plan-projection.md](plan-projection.md) derives the spreading, the race-morning convention, the first week's mean and the bridge between queued goals, and measures how much the spreading and an error in TRIMP per minute move race morning on the real store.

### 20. Measure each run against the longest run of the 30 days before it

The longest canonical run distance in the 30 days before each run, and the run's distance as a ratio of it, which a cohort of 5205 runners linked to overuse injury above 10% where week-to-week change in volume showed no link.
Written into `activity_metrics.longest_prior_30d_m` and `longest_prior_30d_ratio`, whole-history like stage 15, with no threshold applied; the frontend draws the published 10% line beside it at the maintainer's choice.

[single-run-spike.md](single-run-spike.md) gives the study's figures and their limits, records the decision to draw the line, measures why treadmill runs are kept at their session total, and separates a window with no run from one the history does not reach.

### 21. Grade each eligible best effort against the standard for the athlete's sex and age

The 2025 road age-grade standard for the athlete's sex, the effort's distance and their whole age on its local day, over the effort's time: 100% is the standard, which sits near the best time run at that age.
Only an effort the records would count is graded, at the thirteen distances the bundled table covers, and only once the athlete's sex and birth date are known, from the `athlete` setting, a Garmin export's profile or, for sex alone, FIT.
Written into `age_grades`, whole-history like the tag flags, after them.

[age-grading.md](age-grading.md) derives the grade and the bands, describes the bundled CC0 table and how it is built, works an example on the fixtures, and states where sex and age come from and what the API and the plan snapshot reveal of the birth date.

### 22. Place Garmin's VO2max in published populations of the athlete's sex and age

Each of Garmin's daily readings, as a percentile of four openly licensed populations: HUNT 3's treadmill-measured volunteers in Norway, read from a normal distribution, the Swedish occupational health screenings' two submaximal cycle tests, read between their published percentile boundaries, and NHANES 1999-2004's submaximal treadmill test in a weighted sample of the US population aged 20 to 49, read between survey-weighted percentiles this project tabulates from the survey's files.
Written into `device_vo2max_percentiles`; no tier is applied.

[vo2max-percentiles.md](vo2max-percentiles.md) gives the populations and their transcription, how NHANES is tabulated and checked, the two readings, a worked example, the spread measured on the real store and why the populations disagree.

### 23. Scale a run to the official distance the athlete gave

A race the watch measured short or long is given its official distance with `activity-analysis correct distance`, and `recompute` multiplies the run's grid distance and speed, its device speeds and its laps by official over the grid's distance, and gives the activity the official distance, before any other stage reads them.
Each corrected run gets a row in `distance_corrections`, and the `activities` and `laps` views serve the course's numbers.

[best-efforts.md](best-efforts.md#correcting-a-run-to-its-official-distance) derives that the corrected effort at a distance is the recorded run's effort at that distance over the factor, why the factor is taken on the grid rather than the session distance, and the error a uniform factor leaves when the watch's error is not spread evenly.

### 24. Simplify every activity's track for the browser's thumbnails

Each row in the activity browser draws its route, and a row needs the route's shape rather than its every fix.
Douglas-Peucker on a local plane, at a tolerance proportional to the track's own extent so that it is under a device pixel at the size a row draws it, with a cap on points for the few tracks whose detail no such tolerance removes.
It reads the canonical stream of every sport, not only running's 1 Hz grid.

[tracks.md](tracks.md) derives the tolerance from the thumbnail's size, bounds the projection's and the rounding's error, and measures what the stored tracks cost.

### 25. Tell runs on a 400 m track from road runs

Laps are cut from each outdoor run about its densest spot and kept when they have the area and the box of a 400 m track; three of them find a track when together they trace its round-ended outline, and every run with 400 m or more on a found track is a track run.
It gives every run its `surface`, `road`, `track` or `treadmill`.

[track-runs.md](track-runs.md) derives the ring a lap enclosed from its area, says what each bound rejects, and measures how far the watch reads over that ring.
Its constants are fitted to one track and one watch.

### 26. Correct a track run's distance from the lanes the athlete gave

`activity-analysis correct lanes` and the activity page take the average lane of a session's reps and of its rest.
The time on the track is then measured by the progress round the oval, metres of straight and radians of bend, at the lane's radius, and the way there and back keeps the watch's distance.

[track-runs.md](track-runs.md#correcting-the-distance-from-the-lane) derives that distance, the rule that tells reps from rest and where it fails, and which lanes are refused.

### 28. Hold a training plan to the training rules

A draft plan's runs, weeks, zone minutes and expected VDOT, compared with the limits in `src/activity_analysis/plan/rules.json` when it is proposed.
Nothing is stored but the rules' version: a breach is refused, or passes with a written reason the plan carries.

[plan-rules.md](plan-rules.md) derives the steps, the easy share, the verdict and its cut-offs, and the taper, says which limits are judgements, and works the end-to-end suite's plan through them.

### 29. Leave out the heart rate a run starts with before the watch finds the pulse

A wrist sensor can read tens of beats too low for the first minutes of a run and then jump to the true value within seconds, at an unchanged pace and cadence.
The seconds before such a jump are nulled on the grid, with the recorded values kept beside them for the chart, and only the training load puts an estimate in their place.

[hr-misreadings.md](hr-misreadings.md) states the rule, checks it against its mirror image, lists what each figure does without those seconds, and measures the estimate the load uses by hiding the start of runs that read right.

### 30. Estimate the pace that keeps heart rate under a ceiling

For each whole bpm the recent easy and steady outdoor runs cover, the median pace they would have had with nine tenths of their seconds at or under it, each run scaled by its heart rate reserve, and a slower figure from runs of over an hour.
The Plan view shows it beside the ceiling of an easy or long run.

[ceiling-pace.md](ceiling-pace.md) states what under a ceiling means, tests the estimate on past runs from earlier runs only, and lists the methods that came out too fast.

## Conventions for documents in this directory

A new stage's document is part of that stage's definition of done, not a follow-up.
Each one should:

- Derive its formulas, or cite a paper for anything empirical.
- Name the alternatives that were rejected, and say what measurement or argument rejected them.
- Quantify the error that survives, in units a reader can judge.
- Compute its numbers from the committed fixtures, and show how to reproduce them.
- Quote figures from the committed fixtures freely, and from a real export only sample sizes, proportions and relative errors, such as "15 of 324 runs" or "within 3% of the realised time".
  Never quote absolute performances, body metrics, place names, positions, dates of personal events or real activity ids: the repository is public, and a real export is someone's training history, positions and body.
- Say what is deliberately not modelled.
