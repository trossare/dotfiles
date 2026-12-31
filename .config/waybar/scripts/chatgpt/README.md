# ChatGPT usage for Waybar

The bar shows a usage ring. Hover for remaining percentages and time left.
The table's Read and Write columns count cache tokens. Token columns that
are zero across all models in the selected range are hidden.
`bun index.ts` prints one Waybar JSON line. Waybar runs `bun index.ts --watch`
for continuous updates every 30 seconds. Left-click runs `bun index.ts --cycle`.
The watcher shows the new range immediately beside the ring,
updates the tooltip as soon as the query finishes, and removes the label
three seconds after the last click. The selected range persists in
`$XDG_STATE_HOME/waybar-scripts/chatgpt-period` (default `~/.local/state`).

## Usage ring

The outer arc shows weekly allowance remaining, clockwise from 12 o'clock.
An inner arc appears for five-hour limits. Color compares the percentage
used with the percentage of time elapsed. Green means on or under pace,
yellow-green means up to five percentage points ahead, yellow means over
five through ten, and red means over ten.
An exhausted ring is dark red. Stale readings are gray.

The helper writes `usage.svg` under `$XDG_CACHE_HOME/waybar-scripts/chatgpt`
(default `~/.cache/waybar-scripts/chatgpt`) only when the image changes.
`--watch` embeds the resolved path in the output for Waybar's `"icon": true`.
Waybar 0.16 attaches tooltips to the label. A zero-width space in `format`
keeps it visible, and CSS overlaps the label with the 20px image. Keep the
image margin and label padding in sync with `icon-size`.

## Usage source

Build and sign in once with rootless Podman:

```sh
podman build -t localhost/waybar-codex ./container
podman run --rm --init -it -v waybar-codex:/home/codex/.codex \
  localhost/waybar-codex login --device-auth
```

Use the same ChatGPT account as OpenCode. Credentials stay in the named volume.
`usage.ts` calls `account/rateLimits/read` over stdio and caches only the
window data, subscription tier and fetch time in `chatgpt-usage.json` beside the period file.
It refreshes after five minutes or at the next window reset, whichever comes
first. Failed refreshes mark the last reading stale and hide the per-point
estimate. The previous weekly reset is inferred as seven days before the next.

The helper reads OpenCode V2's `session_message` table read-only, using
`opencode debug paths db`. It combines variants across all local projects for
provider `openai`. The 7- and 30-day ranges are rolling periods.

Prices in `index.ts` are a snapshot of the [models.dev catalog](https://models.dev/api.json)
for the three observed models. Reasoning uses the output rate. Requests over
272,000 input tokens (including cache) use the higher tier. Unpriced models
still show their tokens; affected estimates display `N/A`.

## Observation history

`$XDG_DATA_HOME/waybar-scripts/chatgpt/chatgpt-history.sqlite` (default
`~/.local/share/waybar-scripts/chatgpt/chatgpt-history.sqlite`) retains every successful
Codex reading while the helper runs, including unchanged percentages, skips,
corrections and resets. Cached reads are deduplicated by `fetched_at_ms`.
`bun index.ts --refresh` requests a fresh reading. There is no automatic pruning.

- `observations` records the reported `plan_type`, weekly and optional five-hour
  percentages used, upcoming resets (Unix milliseconds), and weekly API cost.
  Missing values are NULL. `totals_recorded = 0` means local totals are pending.
- `weekly_models` contains cumulative OpenCode token counts and estimated USD
  per model from the weekly reset through the fetch time. Join on `fetched_at_ms`.
  An unpriced model leaves its cost and the overall weekly cost NULL.

The history contains no authentication tokens, account IDs or message content.
The tooltip shows dollars per percentage point for the current weekly window
and all recorded weeks on the current subscription tier, including this week.
Both use SQLite history. The old `chatgpt-estimate.json` is no longer updated.
The all-time estimate weights each week's rate by percentage points used.
After a midweek tier change, the first reading on the new tier provides a
baseline so earlier spending isn't attributed to it.

Each fresh Codex reading is
paired with local usage through its fetch time. The midpoint between the two
costs around a change estimates the crossing. Skipped points and gaps longer
than ten minutes are excluded. After three crossings, the tooltip uses the
slope of a least-squares line through the crossings, in dollars per point.
Until then it divides weekly cost by points used. The fit starts over at reset
or if cumulative cost or usage decreases. Activity outside this OpenCode
database, reporting delays, and changes in model mix can affect accuracy.
Run `bun test` for the range and pricing checks.
