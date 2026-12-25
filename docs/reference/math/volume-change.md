# The last four weeks against the four before

How much more or less the athlete has run lately, as one number under the overview's Last 4 weeks.

Implemented in `src/activity_analysis/analysis/volume_change.py`.
Tested in `tests/test_volume_change.py` against synthetic runs with known answers, and through the endpoint in `tests/test_api_overview.py`.

## Definition

Let $t$ be today, $w_0$ the Monday of its week, $e$ the date of the latest recorded activity of any sport or $t$ if that is earlier, and $d_r$ the distance of a run with local date $r$, the week and the local date being those of [consistency.md](consistency.md).
In days:

$$T = \sum_{w_0 - 21 \,\le\, r \,\le\, w_0 + 6} d_r \qquad A = \sum_{w_0 - 21 \,\le\, r \,\le\, e} d_r \qquad B = \sum_{w_0 - 49 \,\le\, r \,\le\, e - 28} d_r$$

$T$ is the total shown, the last four weeks with the current one included.
$A$ is the part of it up to the latest activity, and $B$ the same days four weeks earlier.
$A$ equals $T$ unless a run is dated after today.
The change is $A - B$ in metres, and the ratio $(A - B) / B$.

## Why both spans stop at the latest activity

The current week is unfinished, so $A$ holds at most three whole weeks and part of a fourth.
Against four whole weeks, an athlete running the same distance every day would read as a drop on every day but Sunday.
With $k$ days of the current week recorded, that false change is

$$\frac{21 + k}{28} - 1$$

which is -21% on a Monday and -11% on a Thursday.
Stopping $B$ 28 days before $A$ stops makes it 0 on every day, which `test_an_even_history_shows_no_change_on_any_day_of_the_week` pins.

The stop is the latest activity and not today, because the store knows nothing about the days after it.
Take 5 km every day, an export that ends on a Monday, and today the Sunday 13 days later.
$A$ holds 15 days, 75 km.
Up to today's weekday the earlier weeks hold 28 days, 140 km, a false -46%; up to the same Monday they hold 15 days, 75 km, and the change is 0.
`test_an_even_history_shows_no_change_when_the_store_ends_before_today` pins it.

Two alternatives were rejected.
Four finished weeks against the four before them has no partial week, but it is not the number the overview shows, which includes this week.
A rolling 28 days against the 28 before has none either, and does not match the last four weekly totals in the charts below it.

$T$ runs to the week's Sunday rather than to $t$, the bound every overview field has, so it equals the sum of the last four weekly buckets even when a wrong clock stamped a run later this week.

## When there is no ratio, and when there is no change

**No ratio below 10 km.** When $B$ is under 10 km the ratio is null and only the difference is given.
From 2 km to 20 km is +900%, which describes the 2 km.
10 km over four weeks is 2.5 km a week; the limit is a judgement, not a measurement.
$B = 0$ is the extreme of the same case, so nothing is ever divided by zero.

**No change without a history that covers both spans.**
The first run must fall in the earlier span's first week or before it, which is eight weeks of history.
The latest activity of any sport must not be before the last finished week: after that the store may simply end, and a week it knows nothing about is not a week off, the rule the weekly distance trend in [consistency.md](consistency.md) follows.

## The error that survives

- The day of the latest activity counts whole in both spans, so a run still to come that day is missing from $A$ while its counterpart four weeks ago is in $B$. The error is at most that one day's distance.
- A run moved across the day $B$ stops at is in or out of $B$ whole.
- A rest counts only once the next activity is loaded. Until then its days are in neither span and the change does not show them, for up to 13 days: from the last finished week's Monday to this week's Sunday. A rest and an export that ended look the same in the store.
- An activity dated later this week by a wrong clock puts the stop at today, wherever the real history ends.

## On the fixtures

The committed fixtures span two weeks, so they have a total and no change.
On 2026-08-31, `last_four_weeks.change` is null, which `test_a_history_of_under_eight_weeks_has_no_four_week_change` asserts:

```bash
uv run pytest tests/test_volume_change.py tests/test_api_overview.py -v
```

## Deliberately not modelled

- **Whether more is better.** A taper, a rest week and an injury all read as a drop. The overview draws the change in one ink both ways.
- **Load.** This is distance; see [threshold-and-load.md](threshold-and-load.md) for what a week costs.
- **Whether the change is larger than usual.** Nothing here says how much the number moves for this athlete in an ordinary month.
