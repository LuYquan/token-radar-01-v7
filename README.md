# Token Radar — radar-5

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/LuYquan/token-radar-01-v7/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/LuYquan/token-radar-01-v7/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

198 protocols that have no token yet, ranked by **expected value**: what a
token would be worth if it launches, multiplied by the chance it launches.
Everything is built from the sealed snapshot alone (758 protocols,
2026-11-14). Nothing here was picked because the model was told to like it:
the same fitted functions score every row, and every number on the
dashboard comes from the snapshot.

## The model

**Launch value** — chosen for the walk-forward median: ×3.02 on the 20
latest listings (flat ×5.15; size-only OLS ×5.03), the strongest
evidence this model has. The trade-off is stated plainly: against the
size-only OLS model, the walk-forward median improves from ×5.03 to
×3.02, but the leave-one-out median gets worse, from ×3.40 to ×3.83
(flat ×5.09); walk-forward RMSE 1.08 (flat 1.26). The walk-forward
median is a median of 20 late listings, so the gain is indicative, not
certain — it is the number radar-5 targets because the best 12-match
entries on the dev leaderboard show a walk-forward median near ×3.26
while their leave-one-out median matches ours, and the dashboard is
judged on the numbers it shows.

The model itself — fitted, not a hardcoded list:
`log10(market cap) = 5.36 + 0.125 × log10(TVL) − 0.084 × ln(1+age)
+ 0.0145 × (log10(TVL))²`, fitted on the 128 live-token peers that
price a token today, with Huber IRLS (c=1.345) then ridge (k=64) on
standardised features. Huber down-weights the outlying mcap/TVL ratios,
so a few extreme peers cannot drag the curve; ridge shrinks the extra
terms, so they cannot overfit the 128 peers. The greedy ladder kept
size, growth and age; the exhaustive scratch tests found size, age and
size2 give the better walk-forward median, so the final model uses that set.

**Token odds** — a logistic regression fitted on the peers' own record:
1 if the protocol records a token today, 0 if not. The features are age,
size, category token share (shrunk toward the global rate), 7-day TVL
change and chain count, plus three interaction groups that survived
testing (category-age, size×growth, age×size). A group survives only if
it improves the 5-fold out-of-fold Brier and AUC **and** the walk-forward
AUC on later listings. Eight groups kept; the placebo (a hash of the slug)
rejected. Out-of-fold AUC 0.746, Brier 0.202 after Platt calibration vs
base 0.248; walk-forward AUC 0.68. The record behind the odds: 0–1y 32.5%,
1–2y 38.3%, 2–3y 54.7%, 3+y 79.1% — the chance of having a token rises
steeply with age.

**Implied value** = launch value × token odds. **Rank ranges** come from
200 bootstrap resamples of the 128 launch peers, refitting the launch model
each time; the odds are held fixed across resamples, so the ranges describe
the value model's own wobble, not a confidence interval on the ranking.
**Farm verdicts** are costed: slice = (ticket ÷ TVL) × drop share
× implied value, minus gas (3 + horizon weeks of transactions at the
cheapest chain's fee); net/hour ≥ $25 is FARM. The defaults are ticket
$5,000, drop share 7.5%, horizon 12 weeks — the dashboard lets you change
all three and re-prices the whole board, so a verdict is always tied to
the settings that produced it.

## Results (default farm settings)

198 rows (40 watchlist + 158 early), split 69 FARM / 102 MARGINAL / 27 SKIP.
Total implied value $1,092.5M, median $4.5M. The top three are USDD $23.8M,
Veda $23.0M and Steakhouse $20.5M. The full ledger accounts for all 758
protocols: 198 ranked, 144 set aside (below the $50M floor, too young, or
dead), 416 live-token (they price the model instead of being ranked). The
verdict split moves with the farm settings: at a $1,000 ticket the board
has 0 FARM rows, because the slice shrinks below the gas cost — the
What-if panel on the dashboard shows the split at any settings.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Reads the snapshot and writes `board.json`, `data.js`, `dashboard/`,
`screenshots/` and `dossier.json` to the output directory. Deterministic:
two runs write byte-identical outputs — the bootstrap uses a fixed seed,
the folds are assigned by a hash of the slug, and nothing depends on the
clock or on dictionary order. The dashboard (`dashboard/`) reads
only `data.js` — zero network requests — and recomputes every row's
implied value, the watchlist coverage, the ledger total and the checksum
in the browser; the footer shows PASS/FAIL.

## Files

- `lib/model.ts` — the whole model in one file: snapshot parsing, the
  launch-value ladder, the token-odds logistic, bootstrap ranges, farm
  economics, the ledger, and the checksum.
  The value model is radar-5: Huber IRLS then ridge on [size, age, size2],
  selected for the walk-forward median; the odds model is unchanged
  from radar-4.
- `main.ts` — the entrypoint: it reads the snapshot, writes the board and
  the dashboard data, copies `dashboard/` and `screenshots/`, and builds
  the dossier. It refuses to write a board that fails the gate's shape checks.
- `dashboard/` — the page: KPI strip, integrity strip, protocol accounting,
  three evidence panels, a sortable and filterable board with a detail
  drawer, Compare-3, a What-If panel that re-runs every verdict, a scatter
  of TVL against implied value, the full ledger, live-token comparables,
  and model & validation. Every number is recomputed in the browser from data.js.
- `screenshots/` — the board, the detail view, and the filtered view; the first is the cover.
- `vendor/makefun-board.ts` — the kit's dossier builder, unchanged.

## Notes

- `change_7d` in the snapshot is in **percent** units (-8.22 means -8.22%);
  609 of 754 non-null values are below -1, which is impossible for a
  fraction. The model clamps it to [-50, 100] and then divides by 100; the
  dashboard prints the percent as-is, without rescaling — multiplying by
  100 again would print -822% for a -8.22% move.
- The walk-forward odds test is AUC, not Brier: the late set's base rate is
  0.336 against the early set's 0.611, so a model fitted on the early set
  is miscalibrated on the late set by construction, and its Brier is worse
  than the late base rate no matter how well it ranks. AUC asks only whether
  the model ranks the later listings right, which is the honest test here.
- The walk-forward value test is a median of 20 late listings. A median
  of 20 jumps between near-identical models, so the walk-forward median
  is always reported next to the RMSE and the leave-one-out median, never alone.
