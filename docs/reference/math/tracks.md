# Thumbnail tracks

The activity browser draws each card's route as an 88 px square map, so that two runs of one distance on one weekday can be told apart by where they went.
A card needs the shape of the route, not every recorded fix.
`analysis/tracks.py` simplifies each activity's recorded positions once, in `recompute`, and `activity_tracks.parquet` stores the result; the API serves it unchanged.

This document derives the tolerance, the cap on points and the error the stored track carries.

## The problem

The reference activity, `run-2026-08-28.fit`, records 626 fixes, and a run at 1 Hz records one per second.
A page of the browser is 50 cards, and drawing a card's route from its full stream would mean shipping every fix of every run on the page.
Most of them carry nothing a thumbnail can show: at 88 px a 2 km route is about 30 m to the pixel.

## Douglas-Peucker on a local plane

The track is simplified by Douglas-Peucker, through `shapely`'s `LineString.simplify` with `preserve_topology=False`.
The algorithm keeps the first and last fix, finds the fix farthest from the chord between them, keeps it if that distance exceeds the tolerance $\tau$, and recurses on both halves.
Its guarantee is the one a picture needs: **every recorded fix lies within $\tau$ of the simplified line**, and the kept points are recorded fixes, so the line never passes anywhere the athlete was not near.

Distances need a plane, so the fixes are projected first onto a local equirectangular plane about their mean latitude $\varphi_0$:

$$x = R \lambda \cos \varphi_0, \qquad y = R \varphi$$

with $R$ the sphere radius `geo.py` uses.
The kept points are projected back by the exact inverse, so the projection decides only *which* fixes are kept, never where they are.

The plane's east-west scale is exact at $\varphi_0$ and off by a factor of $\cos\varphi / \cos\varphi_0 \approx 1 - \tan\varphi_0 \, \Delta\varphi$ elsewhere.
Across a track spanning $E$ metres north to south, $|\Delta\varphi| \le E / (2R)$, so a distance measured on the plane is off by at most a relative $\tan\varphi_0 \, E / (2R)$.
At 58° north that is 0.13% for a 10 km track and 1.3% for a 100 km ride: the tolerance the simplification actually applies is $\tau$ to within that fraction, which no pixel shows.

## The tolerance

A fixed tolerance in metres cannot serve both a 400 m warm-up and a 40 km ride: what is a pixel on one is a hundred pixels on the other.
The thumbnail fits the track's larger extent $E$ to a fixed width, so the tolerance is a fixed fraction of $E$:

$$\tau = \max(0.005 \, E, \; 1 \text{ m})$$

The frame (`web/src/charts/trackThumbMath.ts`) pads the track by 12% of the square on each side, so $E$ spans at most $88 \times 0.76 = 66.9$ CSS px, 134 device pixels at a device pixel ratio of 2, the most the renderer draws at.
$0.005 \, E$ is then at most $0.005 \times 134 = 0.67$ device pixels: **no fix is further than two thirds of a pixel from the drawn line.**

The 1 m floor applies below $E = 200$ m, where a fix's own precision is the limit.
Such a track is framed at no less than 300 m of ground (`MIN_FRAME_M`), 2.24 m to a device pixel, so the floor is 0.45 px.

On the reference activity $E$ is 2212 m, $\tau$ is 11.06 m, and the 626 fixes become 67 points.
On the five committed FIT fixtures the kept tracks hold 53 to 153 points, from 450 to 870 fixes.

## The cap

A few activities have more detail than any tolerance proportional to their extent removes: an hour of a court sport is thousands of turns inside a 20 m box.
After the first pass, while more than 200 points remain, $\tau$ doubles and the track is simplified again from the recorded fixes.
The stored `tolerance_m` is the tolerance the stored track is within, so a capped track says how far it was coarsened.

On the real store the kept tracks hold a median of 31 points and 83 at the 90th percentile, and the cap binds on 72 of the 2029.

## Rounding

Coordinates are stored to 5 decimal places.
$10^{-5}$ degrees is 1.11 m of latitude and less of longitude, so rounding moves a kept point by at most $\frac{1}{2}\sqrt{2} \times 1.11 = 0.79$ m, under half a device pixel at the closest a thumbnail frames.

## What it costs

On the real store a page of 50 running activities grew from 4.2 kB to 21.4 kB gzipped, 27 kB to 94 kB raw, measured 2026-12-19.
Reading every activity's two position columns and simplifying them adds about 6 s to a full rebuild.

## Rejected alternatives

- **Simplifying in the API on each request.** The architecture refuses compute-on-read: the same track would be simplified on every page view and could disagree with a stored one.
- **Uniform subsampling to a fixed count.** Every $n$-th fix cuts corners and turnarounds, the two things that make a route recognisable, and an out-and-back's far end is usually not on the stride.
- **A fixed tolerance in metres**, as `territory_parts` uses for its 1 m outlines. Territory is drawn on a zoomable map; a thumbnail is drawn at one size, so its tolerance follows the size.
- **Visvalingam-Whyatt.** It keeps shapes that read as smoother at the same count, but `shapely`, already a dependency, offers Douglas-Peucker, whose distance bound is the property this needs.

## Not modelled

A recorded fix that is wrong, such as a GPS spike, is kept if it is far from the line, because Douglas-Peucker keeps exactly the outliers.
The detail view draws the same spike from the 1 Hz grid; filtering it is the ingest's job, not the thumbnail's.
A gap in the recording is drawn as a straight chord rather than a break, which at thumbnail scale reads as the route it almost always was.
