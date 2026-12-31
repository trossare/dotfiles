import { Database } from "bun:sqlite";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  watch,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getUsage } from "./usage";
import { iconPath, timeLeftPercent, updateIcon, usageSvg } from "./ring";
import { tierRates } from "./estimate";
import {
  observe,
  openHistory,
  saveTotals,
  type ModelUsage,
} from "./observations";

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
  limits?: { planType?: string | null };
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
function addModel(
  models: Map<string, ModelUsage>,
  model: string,
  counts: number[],
  cost?: number,
) {
  const previous = models.get(model);
  if (!previous) models.set(model, { tokens: [...counts], cost });
  else {
    if (previous.cost !== undefined && cost !== undefined)
      previous.cost += cost;
    counts.forEach((count, i) => {
      previous.tokens[i]! += count;
    });
  }
}

function table(models: Map<string, ModelUsage>) {
  if (!models.size) return "No OpenAI usage in this range.";
  const entries = [...models];
  const visible = buckets
    .map((_, i) => i)
    .filter((i) => entries.some(([, model]) => model.tokens[i] !== 0));
  const headers = [
    "Model",
    ...visible.map((i) => buckets[i]!),
    "Total",
    "Cost",
  ];
  const rows = entries
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, { tokens, cost }]) => [
      name,
      ...visible.map((i) => compact.format(tokens[i]!)),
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
  observationDb?: Database,
  needsTotals = !!observationDb,
) {
  const { resetAt, percent } = usage.weekly;
  const fetchedAt = usage.fetchedAt ?? now;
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
  const weeklyModels = new Map<string, ModelUsage>();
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
    if (step.created >= resetAt && step.created <= fetchedAt) {
      if (needsTotals) addModel(weeklyModels, step.model, counts, cost);
      if (cost !== undefined) weekly += cost;
      else weeklyPriced = false;
    }
    if (step.created < start) continue;
    if (cost !== undefined) total += cost;
    else allPriced = false;
    addModel(models, step.model, counts, cost);
  }
  if (observationDb && needsTotals)
    saveTotals(
      observationDb,
      fetchedAt,
      weeklyModels,
      weeklyPriced ? weekly : null,
    );
  const plan = usage.limits?.planType;
  const rates =
    observationDb && plan && plan !== "unknown" && !usage.stale
      ? tierRates(observationDb, plan, resetAt + 7 * day, fetchedAt)
      : undefined;
  const perPoint =
    weeklyPriced && !usage.stale && percent > 0
      ? rates
        ? rates.weekly
        : weekly / percent
      : undefined;
  const short = usage.fiveHour ? `5h: ${100 - usage.fiveHour.percent}% left · ` : "";
  const pace = timeLeftPercent(resetAt + 7 * day, 7 * day, now);
  const date = (ms: number) =>
    new Date(ms).toLocaleString("sv-SE", {
      dateStyle: "short",
      timeStyle: "short",
    });
  return {
    text: "",
    tooltip: [
      `<b>OpenAI · ${period}</b>   API estimate: ${money(allPriced ? total : undefined)}`,
      `${short}Weekly: ${100 - percent}% left${usage.stale ? "" : ` · ${Math.round(pace)}% of week left`}`,
      `${money(perPoint)} / ${money(rates?.allTime)} per 1% · This week / All time`,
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

const dir = join(
  process.env.XDG_STATE_HOME || join(homedir(), ".local/state"),
  "waybar-scripts",
);
const periodFile = "chatgpt-period";
const path = join(dir, periodFile);

function readPeriod(): Period {
  try {
    const saved = readFileSync(path, "utf8").trim();
    return periods.find((p) => p === saved) ?? periods[0];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return periods[0];
  }
}

export function withLabel(
  snapshot: ReturnType<typeof render>,
  period?: Period,
) {
  return period
    ? { ...snapshot, text: `${snapshot.text} [${period}]` }
    : snapshot;
}

function stream() {
  let period = readPeriod();
  let latest = { text: "…", tooltip: "" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let suffix = "";
  const publish = () => {
    const output = withLabel(latest, timer ? period : undefined);
    // Waybar caches identical markup after stripping the embedded icon.
    suffix = suffix ? "" : "\u200b";
    const text = `\\0icon\\1f${iconPath}\\n${output.text}${suffix}`;
    console.log(JSON.stringify({ ...output, text }));
  };

  // Keep the stream responsive while a child fetches usage and scans SQLite.
  let busy = false;
  async function refresh() {
    if (busy) return;
    busy = true;
    const requested = period;
    try {
      const child = Bun.spawn(
        [process.execPath, import.meta.path, "--snapshot", requested],
        {
          stdout: "pipe",
        },
      );
      const output = (await new Response(child.stdout).json()) as ReturnType<
        typeof render
      >;
      if (requested === period) {
        latest = output;
        publish();
      }
    } catch {
      latest = { text: "GPT ?", tooltip: "Could not read the usage summary" };
      publish();
    } finally {
      busy = false;
      if (requested !== period) void refresh();
    }
  }
  watch(dir, (_, file) => {
    if (file !== periodFile) return;
    const next = readPeriod();
    if (next === period) return;
    period = next;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      publish();
    }, labelDuration);
    publish();
    void refresh();
  });
  setInterval(refresh, 30_000);
  void refresh();
}

async function main() {
  mkdirSync(dir, { recursive: true });
  if (Bun.argv.includes("--watch")) return stream();
  const period =
    Bun.argv[2] === "--snapshot"
      ? (periods.find((p) => p === Bun.argv[3]) ?? readPeriod())
      : readPeriod();
  if (Bun.argv.includes("--cycle")) {
    const tmp = `${path}.${process.pid}`;
    writeFileSync(
      tmp,
      periods[(periods.indexOf(period) + 1) % periods.length]!,
    );
    renameSync(tmp, path);
    return;
  }
  const usage = await getUsage(dir, Bun.argv.includes("--refresh"));
  const dataDir = join(
    process.env.XDG_DATA_HOME || join(homedir(), ".local/share"),
    "waybar-scripts",
    "chatgpt",
  );
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  using history = openHistory(dataDir);
  const needsTotals = !usage.stale && observe(history, usage);
  const result = Bun.spawnSync(["opencode", "debug", "paths", "db"]);
  if (!result.success) throw Error("Cannot locate OpenCode database");
  using db = new Database(result.stdout.toString().trim(), { readonly: true });
  const now = Date.now();
  try {
    updateIcon(usageSvg(usage.limits, now, usage.stale));
  } catch (error) {
    console.error("Could not update ChatGPT icon:", error);
  }
  console.log(
    JSON.stringify(render(db, usage, period, now, history, needsTotals)),
  );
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
