# ChatGPT usage for Waybar

The bar shows remaining percentages (five-hour / weekly, or weekly alone).
The table's Read and Write columns count cache tokens.
`bun index.ts` prints one Waybar JSON line. Left-click runs `bun index.ts --cycle`
and signals Waybar (`RTMIN+8`) to show the range beside the percentage for
three seconds after the last click. The selected range persists in
`$XDG_STATE_HOME/waybar-scripts/chatgpt-period` (default `~/.local/state`).

## Usage source

Build and sign in once with rootless Podman:

```sh
podman build -t localhost/waybar-codex ./container
podman run --rm --init -it -v waybar-codex:/home/codex/.codex \
  localhost/waybar-codex login --device-auth
```

Use the same ChatGPT account as OpenCode. Credentials stay in the named volume.
`usage.ts` calls `account/rateLimits/read` over stdio and caches only the
window data and fetch time in `chatgpt-usage.json` beside the period file.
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

The weekly estimate divides API-equivalent cost since reset by percentage
points used (9 for 9%). It excludes activity outside this OpenCode database.
Run `bun test` for the range and pricing checks.
