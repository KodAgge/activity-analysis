# Telling track runs from road runs, and correcting their distance

`analysis/track_runs.py`, called by `recompute` once over the whole history, straight after the per-run loop and before every other whole-history pass, so those read the corrected runs.
It finds every 400 m track the runs circled, places runs on them, and gives each run a `surface`: `road`, `track` or `treadmill`.
This document derives the shape it looks for, says what each constant rejects, and measures the result.
It then derives how `analysis/track_lanes.py` corrects a track run's distance from the lanes the athlete gives.
A run with no lane given keeps the watch's distance.

**The constants are fitted to one track and one watch**, a Garmin Venu 2 Plus.
The size of a 400 m track is a standard, so the shape bounds should carry over; how far GPS smears that shape is a property of the watch and the place, and has been seen once.

`analysis/tracks.py` and [tracks.md](tracks.md) are something else: the simplified GPS path behind each activity's thumbnail.

## The shape of a 400 m track

A track is a stadium: two straights of $L = 84.39$ m joined by two half circles.
Every lane shares the straights and only the bend radius $r$ widens, by 1.22 m a lane.
The ring a runner follows has perimeter, area and box

$$
P = 2L + 2\pi r, \qquad A = \pi r^2 + 2rL, \qquad (L + 2r) \times 2r.
$$

| Running line | $r$ | $P$ | $A$ | Box | $A$ / box |
| --- | --- | --- | --- | --- | --- |
| Lane 1 | 36.80 m | 400.0 m | 10 466 m² | 158.0 x 73.6 m | 0.900 |
| Lane 8 | 45.34 m | 453.7 m | 14 111 m² | 175.1 x 90.7 m | 0.889 |

Solving $A$ for $r$ gives the ring a lap's own trace enclosed, whatever lane that was:

$$
r = \frac{\sqrt{L^2 + \pi A} - L}{\pi}.
$$

**The ring is read from the area, not from the length of the trace.**
Noise only ever lengthens a trace, since every wobble adds distance and none removes it, while it pushes the enclosed area out as often as in.
A trace shifted as a whole, which is what slowly drifting GPS error does, encloses the same area.

## The rule

**Stage 1 finds the tracks.** For each outdoor run with GPS:

1. Find the run's densest spot, the point with the most of its seconds within 120 m, on a 20 m grid and then by five mean-shift steps.
2. In every unbroken stretch inside that 120 m disc, unwrap the angle about the spot and cut a lap at each full turn. A gap in the recording, stop or outage, ends a stretch; a standstill the watch recorded does not.
3. Drop the first turn of each stretch, which holds the way in to the track. A stretch of $n$ turns gives $n - 1$ laps.
4. Keep the laps with $9\,000 \le A \le 15\,000$ m², a long axis of 150 to 190 m, and a short axis of 65 to 100 m. At least 3 must remain.
5. Refuse the run when the laps' median share of their box, $A$ over the box, is under 0.81 or over 0.91.
6. Average the laps into one outline and refuse the run when it strays more than 2.35 m from a stadium's.

The outline is measured by the distance to the segment joining the two bend centres, which is constant along a lane, straights and bends alike, and is that lane's $r$.
Each lap is moved to the middle of its own box and turned to the run's axis, the mean of its laps' long axes taken at twice their angle.
The distance is averaged per lap in 36 equal bins of the angle about the centre, and the median over the laps is taken in each bin, empty bins ignored.
The standard deviation of those 36 values is the outline's spread: 0 for a stadium of any lane.

A run that passes has found a track, centred on the median middle of its laps' boxes.
Finds whose centres are within 30 m, directly or through other finds, are one track.

**Stage 2 places the runs.** A second is on the track when it is moving and its distance to that same segment, on the found track, is 30 to 52 m, which is lanes 1 to 8 with about 6.7 m to spare on either side.
A run is a track run when the device recorded at least 400 m between consecutive such seconds.
A run on two tracks is placed on the one it covered most of.

**The surface** is then `treadmill` where `is_indoor`, `track` for a track run, and `road` for every other outdoor run.
Road therefore includes trails, and the outdoor runs that recorded no position, of which nothing shows they were on a track.

## Why each term

**The trace, not the device's sub-sport.**
A watch writes `track` only when the athlete picks its track mode.
None of the 367 runs in the real store carries it, the 24 track runs included.

**Two stages, not one test per run.**
Three of the 24 track runs are short recordings beside a session, and complete no more than one whole lap each.
A rule that asks each run for several laps misses all three, and one that asks for a single lap, or none, has no shape left to test.

**Area and box, not a count of turns.**
Runs circle things that are not tracks.
On the real store one run turned six times round a triangular block, and three of its laps were cut whole; the largest encloses 45% of the smallest track lap's area.
A park loop run seven times leaves the 120 m disc on every lap, so none is cut at all.

**The outline.**
A rectangular city block of 160 by 70 m has a track's area and a track's box.
What it lacks is round ends.
The share of the box alone does not show that on a real trace: a stadium fills 0.89 to 0.90 and a rectangle all of it, but noise widens the box, and a noisy block's laps fall towards a noise-free stadium's share.
Averaging the laps at the same angle cancels the noise of single laps and keeps the shape they have in common.

| Loop | Spread |
| --- | --- |
| The 21 runs of the real store that find the track | 0.88 to 2.06 m, median 1.17 m |
| Stadium, lanes 1 and 8 | at most 0.86 m |
| 160 x 70 m block, sharp corners | 3.7 to 4.4 m |
| 160 x 70 m block, 10 m corners | 3.4 to 4.1 m |
| 160 x 70 m block, 20 m corners | 2.6 to 3.2 m |
| 155 x 75 m block, 10 m corners | 2.7 to 3.1 m |
| 160 x 80 m block, 20 m corners | 2.1 to 2.7 m |
| 155 x 75 m block, 20 m corners | 1.7 to 2.5 m |
| Slanted block | 4.8 to 5.5 m |
| Trapezoid | 7.5 to 8.0 m |
| 82 x 38 m ellipse (semi-axes) | 2.4 to 2.7 m |

Every row but the first is synthetic: ten laps, with drifting noise of 0, 1.5, 2 and 3 m and 8 seeds of each, 40 for the two wider blocks with 20 m corners.
The bound of 2.35 m is 0.3 m over the real runs and 0.3 m under the 160 x 70 m blocks.
It does not refuse the wider blocks with 20 m corners, whose spread overlaps the real runs'; the share of the box does.

**The share of the box.**
A loop can also fill too little of a box of the right size, and the ellipse's spread is close to the bound.
A slanted block fills 0.61, a trapezoid 0.76, and any ellipse $\pi/4 = 0.785$.
The lower bound of 0.81 is on the median over a run's laps of the right size, because GPS noise widens the box of a single lap: one real track lap fills as little as 0.76, below the trapezoid.
The median is steady, 0.84 to 0.877 over the 21 runs of the real store that find the track.

The upper bound of 0.91 refuses the rounded blocks the outline lets through.
A noise-free stadium fills at most 0.900 and noise only lowers its median, so the bound costs no track.
The 155 x 75 m and 160 x 80 m blocks with 20 m corners fill 0.96 without noise, 0.93 at 1.5 m of drifting noise and 0.92 at 2 m.
At 3 m they fall to about 0.90 and can pass.

**The first turn dropped.**
A stretch begins where the run enters the disc, up to 120 m out, so the first turn takes in part of the road.
The count is therefore of whole laps after the first, a lower bound on the laps run.

**400 m to be a track run.**
A road that crosses a track or runs along one straight of it puts at most 158 m in the band.

## What it finds

On the real store on 2026-12-21, 24 of 276 outdoor GPS runs are track runs, all at one track, which 21 of them found on their own.
A scan written separately, whose laps were cut about each run's own centre, had named the same 22 among the runs up to 2026-12-05.

| Measure | Real store |
| --- | --- |
| Whole laps cut, all runs | 280 |
| Of those, the size of a track | 273, every one in a track run |
| Not the size of a track | 7: 3 round the triangle, 4 in track sessions where the lap left the oval |
| Share of a track run's moving distance on the track | 53% to 100% |

### What the watch reads there

`watch_over_ring` is the recorded length of a lap over the perimeter $P(r)$ of the ring that lap's own trace enclosed.
Its median over the 273 laps is 1.024: the watch reads 2.4% over the ring the trace ran, and the runs' own medians span 1.020 to 1.038.

Against 400 m a lap the median excess is 5.2%, because 16 of the 22 runs with a whole lap trace a ring wider than lane 1.
Whether that is the lane that was run or an error that always points outwards, the trace cannot say.
A radius is therefore stored as measured, and the distance is corrected only from a lane the athlete gives.

The committed fixture `run-2026-08-25.fit` is a track session and shows both: 14 laps on a ring of median radius 41.0 m, `watch_over_ring` 1.022, and a median lap recorded as 436 m, 9.0% over 400 m.

## Correcting the distance from the lane

The athlete gives two average lanes for a session, 1 to 8 in halves: the one the reps were run in and the one the rest was, 7.5 unless changed.
`data/corrections.json` holds them ([derived-layer.md](../derived-layer.md), "Distance corrections").

### Distance in a lane

A position on the oval is either on a straight or on a bend.
Between two seconds a runner moves $\Delta s$ metres along a straight or turns $\Delta\theta$ radians about the bend's centre, and neither depends on the lane.
Over a stretch, with $S = \sum \Delta s$ and $T = \sum \Delta\theta$, the distance along lane $n$ is

$$
D(n) = S + r(n)\,T, \qquad r(n) = 36.80 + 1.22\,(n - 1).
$$

A whole lap has $S = 2L$ and $T = 2\pi$, which is 400 m in lane 1 and $2\pi \cdot 1.22 = 7.67$ m more a lane.
GPS noise adds steps out and steps back, which cancel in $S$ and $T$, where a trace's length only grows.
The sums are signed, so the way round does not matter.

On the real store one session has its lap button pressed at the end of every 800 m rep.
$D(1)$ over its five full reps is within 0.7% of 800 m on each, where the watch recorded 3.4% to 4.8% over.

### What is corrected

The seconds on the track are cut into unbroken stretches, and each stretch into reps and rest.
A stretch is measured by itself when the watch recorded at least 100 m over it and read 0.95 to 1.10 times the length of the line the trace ran.
Its steps are multiplied by $D(n)$ over its recorded distance.
Any other stretch turned back, milled about or is too short, so $S$ and $T$ do not measure it; its steps take the factor that all the measured stretches of its kind have together.
If no stretch of the rest was measured, the rest keeps the watch's distance; if none of the reps was, the lanes are refused.

`recompute` multiplies each step's distance and speed by its factor, and by 1 off the track, then accumulates the odometer again.
The way to the track and back therefore keeps the watch's metres.
A lap's distance and speed are multiplied by the corrected over the recorded distance of the grid between the lap's ends, stored per lap in `lap_corrections`.
Best efforts, tags, the race predictions and every other derived table are computed from the corrected grid.
Positions, heart rate, cadence and time are left as recorded.

The track pass itself reads the recorded grid, so `track_runs` holds the same values with and without lanes, and a second `recompute` corrects from the watch's distance again rather than from the corrected one.

An official distance on the same run wins, and the lanes change nothing.

### Which seconds are reps

A second on the track is part of a rep when its speed, over 10 s either side inside its own stretch, is at least 0.8 times the session's fast speed, the 90th percentile over the seconds on the track.
Everything else is rest: jogs, walks, and a warm-up or cool-down run on the track.

The recorded laps are not read, because they do not mark the reps in every session.
Some sessions press the lap button at each end of a rep, some only at one, and some leave the automatic kilometre laps on.
Where a session's laps do separate reps from rest, the rule and the laps agree on 95% to 99.5% of the seconds on the track.
Between 0.8 and 0.9 times the fast speed the real sessions hold few seconds, so the threshold sits in the gap.
The 90th percentile rather than the maximum leaves a finishing kick from turning a steady run into rest.

It is wrong when:

- **A rep holds a part slower than 0.8 of the fast speed**, as a progression run's start does. That part is measured in the rest lane. Giving both lanes the same value corrects it.
- **The reps are under a tenth of the time on the track**, such as a few strides in a long jog. The 90th percentile is then the jog's speed, and all of it is reps.
- **A warm-up is as fast as 0.8 of the reps.** It is measured in the rep lane.
- **The lane changed between reps.** One average is applied to all of them, so the session's distance is right and single reps are not.

### Which lanes are refused

Over a session the watch reads 1.5% to 8.9% over 400 m a lap.
A lane that makes the reps more than 10% shorter or 5% longer than recorded is outside that, and is saved with a warning that names it.
The rest lane is never warned about, since the default one, 7.5, falls outside those bounds on 7 of the 24 real track runs.
Lanes that change the whole distance on the track by more than 15% are refused, since no lane explains it.

On the real store's 24 track runs, lane 1 for the reps and 7.5 for the rest are refused on none.
Lane 1 shortens the reps by 1.3% to 11.7%, median 5.3%, so a session the watch read longest is warned about.
Lane 7.5 changes the rest by -2.6% to +9.7%, median +2.0%; the 7 sessions outside the bounds traced their rest nearer the inside.

### An example

The committed session, `run-2026-08-25.fit`, in lane 1 and in lane 4, with the rest in 7.5:

| | Recorded | Lane 1 | Lane 4 |
| --- | --- | --- | --- |
| Distance | 9234 m | 8895 m | 9154 m |
| Second 1 km rep | 4:27/km | 4:48/km | 4:34/km |
| Best 1 km | 4:08.6 | 4:50.6 | 4:20.5 |
| Best 5 km | 25:07.9 | 26:39.4 | 25:30.9 |
| Kilometre on the road | 1000 m | 1000 m | 1000 m |

The best 1 km moves by more than the reps' own 8% because a rep the watch called 1000 m is under 1 km in lane 1, so the fastest kilometre runs into the rest.

### Rejected alternatives

- **One factor for the run**, as an official distance applies. Track sessions run 0% to 47% of their moving distance off the track, and that part was not run in a lane.
- **400 m a counted lap.** Reps that are not whole laps, and laps begun anywhere on the oval, would need rounding, and the count is a lower bound.
- **Subtracting the watch's usual 2.4%.** It is a median over sessions, and the lane moves the distance by up to 13%.
- **The lane from the trace.** One session's laps disagree by two thirds of a lane, and whether a session's trace sits outwards by lane or by error cannot be told; see "What the watch reads there".

### The error that survives

- **The lane.** Half a lane is 3.8 m a lap, 1%.
- **The two ends of a stretch.** A position error of a few metres along the oval at each end is under 1% of an 800 m rep and up to 5% of a 100 m stretch. The trace measures 98.7% of the real store's rep distance and 82% of its rest stretch by stretch.
- **The found track.** $S$ and $T$ are measured about the found centre and axis, so an error there moves distance between the straights and the bends within a lap and cancels over whole laps.

## The error that survives

- **Sampling.** The 1 Hz trace cuts the bends as chords. At speed $v$ the chords take $\pi v^2 / 6$ m² off a lap, 8 m² at 4 m/s, or 0.08% of lane 1's area and 0.04 m of radius.
- **The ring's radius.** Within one session of the fixture the laps' radii have a standard deviation of 0.8 m, two thirds of a lane. A single lap does not name a lane.
- **The band's edges.** A step counts only when both its ends are on the track, so each entry and exit loses up to one second, about 4 m, and the way in gains up to 15 m from lane 1's line to the band's edge.

## Cost

Reading five columns of every outdoor run's grid and running both stages takes about 3 s for the real store's 276 runs, half of it reading, measured 2026-12-21 on a warm cache.
A 12 hour run takes about a second, most of it in the search for the densest spot.

## Reproducing

```bash
uv run activity-analysis recompute   # reports "N track runs"
uv run activity-analysis correct lanes 2026-08-25 --reps 1   # the example above
```

```sql
SELECT * FROM track_runs ORDER BY start_time_utc;
```

On a store holding the five committed runs that is one row, the session above.
`tests/test_track_runs.py` covers the rule on synthetic stadiums of known radius and on the loops it must refuse, and `tests/test_track_runs_pipeline.py` what `recompute` stores, that fixture included.
`tests/test_track_lanes.py` covers the correction on synthetic laps of known lane, and `tests/test_track_lanes_pipeline.py` what the command, the app and `recompute` do with it on that fixture.

## Not modelled

- **Which lane was run.** It has to come from the athlete, as one average for the reps and one for the rest.
- **Tracks of another length.** A 200 m or 300 m oval is refused.
- **A block with rounded corners.** The rounder a block's corners, the smaller its outline's spread and its share of the box. One of about 155 x 75 m or 160 x 80 m with 20 m corners is refused up to 2 m of drifting noise and can pass as a track at 3 m. One whose ends are half circles is a stadium, and cannot be told from a track at any noise.
- **A track seen too briefly.** Until one run holds 3 whole laps, a track is not known and the runs on it are road runs. The run that finds it changes them at the next `recompute`.
- **A run whose densest spot is elsewhere.** Stage 1 looks at one spot per run, so a run that spends longer circling something else does not find the track, though stage 2 still places it on one another run found.
- **A path beside the track.** Its outer edge lies 6 m inside the band's, so 400 m run along a path hugging the oval counts.
- **The way round.** A stretch that reverses direction without a gap in the recording keeps the laps of the longer direction only.
