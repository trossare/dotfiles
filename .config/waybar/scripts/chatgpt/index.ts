import { Database } from "bun:sqlite";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getUsage } from "./usage";

const day = 86_400_000;
const labelDuration = 3_000;
export const periods = [
  "Since reset",
  "7 days",
  "30 days",
  "All time",
] as const;
type Period = (typeof periods)[number];
type Usage = {
  weekly: { percent: number; resetAt: number };
  fiveHour?: { percent: number };
  fetchedAt?: number;
  stale?: boolean;
};

const buckets = ["Input", "Output", "Reason", "Read", "Write"] as const;
type Rates = [input: number, output: number, read: number, write: number];
// models.dev OpenAI prices in USD per million tokens, standard and >272k input.
const pricing = new Map<string, [Rates, Rates]>([
  [
    "gpt-6.3-astra",
    [
      [8, 40, 0.4, 10],
      [16, 60, 0.8, 20],
    ],
  ],
  [
    "gpt-6.2-sol",
    [
      [2, 10, 0.1, 2.5],
      [4, 15, 0.2, 5],
    ],
  ],
  [
    "gpt-6-luna",
    [
      [0.1, 0.5, 0.01, 0.125],
      [0.2, 0.75, 0.02, 0.25],
    ],
  ],
]);

type Step = { created: number; model: string; tokens: string };
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const money = (usd: number | undefined) =>
  usd === undefined ? "N/A" : `$${usd.toFixed(usd > 0 && usd < 0.01 ? 4 : 2)}`;

const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumSignificantDigits: 3,
});
type ModelUsage = { tokens: number[]; cost?: number };

function table(models: Map<string, ModelUsage>) {
  if (!models.size) return "No OpenAI usage in this range.";
  const headers = ["Model", ...buckets, "Total", "Cost"];
  const rows = [...models]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, { tokens, cost }]) => [
      name,
      ...tokens.map(compact.format),
      compact.format(sum(tokens)),
      money(cost),
    ]);
  const widths = headers.map((label, i) =>
    Math.max(label.length, ...rows.map((row) => row[i]!.length)),
  );
  const lines = [headers, ...rows].map((row) =>
    row
      .map((cell, i) =>
        i === 0 ? cell.padEnd(widths[i]!) : cell.padStart(widths[i]!),
      )
      .join(" "),
  );
  return `<tt>${Bun.escapeHTML(lines.join("\n"))}</tt>`;
}

export function render(
  db: Database,
  usage: Usage,
  period: Period,
  now: number,
  selectedAt = 0,
) {
  const { resetAt, percent } = usage.weekly;
  const start = {
    "Since reset": resetAt,
    "7 days": now - 7 * day,
    "30 days": now - 30 * day,
    "All time": 0,
  }[period];
  const query = db.query<Step, [number, number]>(`
    SELECT time_created AS created, data ->> '$.model.id' AS model,
           data ->> '$.tokens' AS tokens
    FROM session_message
    WHERE type = 'assistant' AND time_created BETWEEN ? AND ?
      AND data ->> '$.model.providerID' = 'openai'
      AND data ->> '$.tokens' IS NOT NULL
  `);
  const models = new Map<string, ModelUsage>();
  let weekly = 0,
    total = 0;
  let weeklyPriced = true,
    allPriced = true;
  for (const step of query.iterate(Math.min(start, resetAt), now)) {
    const t = JSON.parse(step.tokens);
    const read = t.cache?.read ?? 0,
      write = t.cache?.write ?? 0;
    const counts = [t.input ?? 0, t.output ?? 0, t.reasoning ?? 0, read, write];
    if (!sum(counts)) continue;
    const rates = pricing.get(step.model)?.[
      counts[0]! + read + write > 272_000 ? 1 : 0
    ];
    const prices = rates && [rates[0], rates[1], rates[1], rates[2], rates[3]];
    const cost = prices?.reduce(
      (acc, price, i) => acc + (price * counts[i]!) / 1_000_000,
      0,
    );
    if (step.created >= resetAt) {
      if (cost !== undefined) weekly += cost;
      else weeklyPriced = false;
    }
    if (step.created < start) continue;
    if (cost !== undefined) total += cost;
    else allPriced = false;
    const previous = models.get(step.model);
    if (!previous) models.set(step.model, { tokens: counts, cost });
    else {
      if (previous.cost !== undefined && cost !== undefined)
        previous.cost += cost;
      counts.forEach((count, i) => {
        previous.tokens[i] += count;
      });
    }
  }
  const perPoint =
    weeklyPriced && percent > 0 && !usage.stale ? weekly / percent : undefined;
  const short = usage.fiveHour ? `${100 - usage.fiveHour.percent}% / ` : "";
  const date = (ms: number) =>
    new Date(ms).toLocaleString("sv-SE", {
      dateStyle: "short",
      timeStyle: "short",
    });
  return {
    text: `${short}${100 - percent}%${now - selectedAt < labelDuration ? ` [${period}]` : ""}`,
    tooltip: [
      `<b>OpenAI · ${period}</b>   API estimate: ${money(allPriced ? total : undefined)}`,
      `${money(perPoint)} per 1% since weekly reset · ${date(resetAt)}`,
      `Weekly reset: ${date(resetAt + 7 * day)} · Click to cycle range`,
      ...(usage.stale
        ? [`<b>Stale usage</b> · Last updated ${date(usage.fetchedAt!)}`]
        : []),
      "",
      table(models),
      ...(!allPriced || !weeklyPriced ? ["N/A: missing model pricing"] : []),
    ].join("\n"),
  };
}

async function main() {
  const dir = join(
    process.env.XDG_STATE_HOME || join(homedir(), ".local/state"),
    "waybar-scripts",
  );
  const path = join(dir, "chatgpt-period");
  let period: Period = periods[0];
  let selectedAt = 0;
  try {
    const saved = readFileSync(path, "utf8").trim();
    period = periods.find((p) => p === saved) ?? period;
    selectedAt = statSync(path).mtimeMs;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (Bun.argv.includes("--cycle")) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path,
      periods[(periods.indexOf(period) + 1) % periods.length]!,
    );
    const clickedAt = statSync(path).mtimeMs;
    const refresh = () => Bun.spawnSync(["pkill", "-RTMIN+8", "-x", "waybar"]);
    refresh();
    await Bun.sleep(labelDuration);
    if (statSync(path).mtimeMs === clickedAt) refresh();
    return;
  }
  mkdirSync(dir, { recursive: true });
  const usage = await getUsage(dir);
  const result = Bun.spawnSync(["opencode", "debug", "paths", "db"]);
  if (!result.success) throw Error("Cannot locate OpenCode database");
  using db = new Database(result.stdout.toString().trim(), { readonly: true });
  const now = Date.now();
  console.log(JSON.stringify(render(db, usage, period, now, selectedAt)));
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    if (Bun.argv.includes("--cycle")) throw error;
    console.log(
      JSON.stringify({ text: "GPT ?", tooltip: Bun.escapeHTML(String(error)) }),
    );
  }
}
