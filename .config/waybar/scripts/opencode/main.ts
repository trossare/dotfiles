import { readFile, writeFile } from "fs/promises";
import { fromPromise } from "neverthrow";
import path from "path";
import * as v from "valibot";
import { getSessionCounts } from "./get-session-counts.js";

type WaybarExecReturn = {
  text?: string;
  alt?: string;
  tooltip?: string;
  class?: string;
  percentage?: string;
};

const USAGE_MIN_INTERVAL_MS = 30_000;

const UsageWindowSchema = v.pipe(
  v.object({
    status: v.picklist(["ok", "rate-limited"]),
    percent: v.number(),
    resetsAt: v.pipe(
      v.string(),
      v.isoTimestamp(),
      v.transform((value) => Temporal.Instant.from(value)),
    ),
  }),
  v.transform((input) => ({
    ...input,
    remaining: 100 - input.percent,
  })),
);

const UsageSchema = v.object({
  usage: v.object({
    rolling: UsageWindowSchema,
    weekly: UsageWindowSchema,
    monthly: UsageWindowSchema,
  }),
});

const ColorsSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.record(v.string(), v.string()),
);

const UsageCacheSchema = v.object({
  fetchedAt: v.number(),
  response: v.unknown(),
});

function formatDate(instant: Temporal.Instant) {
  const time = instant.toZonedDateTimeISO("Europe/Stockholm");
  const pad = (n: number) => String(n).padStart(2, "0");
  const year = time.year;
  const month = pad(time.month);
  const day = pad(time.day);
  const hour = pad(time.hour);
  const minute = pad(time.minute);
  const second = pad(time.second);

  return `${year}-${month}-${day} ${hour}:${minute}:${second}`;
}

function formattedUsageWindow(
  type: string,
  usage: v.InferOutput<typeof UsageWindowSchema>,
) {
  return `${type}: ${usage.remaining}% ${formatDate(usage.resetsAt)}`;
}

async function readUsageCache(cachePath: string) {
  try {
    return v.parse(
      UsageCacheSchema,
      JSON.parse(await readFile(cachePath, "utf8")),
    );
  } catch {
    return undefined;
  }
}

function isFresh(fetchedAt: number) {
  const age = Date.now() - fetchedAt;
  return age >= 0 && age < USAGE_MIN_INTERVAL_MS;
}

async function fetchUsageCache(stateHome: string, cachePath: string) {
  const keyPath = path.resolve(stateHome, "waybar-scripts", "opencode_go");
  const key = await readFile(keyPath, "utf8").then((text) =>
    text.replace(/\r?\n$/, ""),
  );
  const usageResponse = await fetch("https://opencode.ai/zen/go/v1/usage", {
    headers: {
      Authorization: `Bearer ${key}`,
    },
  });

  if (!usageResponse.ok) {
    const status = `${usageResponse.status} ${usageResponse.statusText}`;
    throw Error(
      `Failed to get usage: ${status} (${await usageResponse.text()})`,
    );
  }

  const usageCache = {
    fetchedAt: Date.now(),
    response: await usageResponse.json(),
  };
  await writeFile(cachePath, JSON.stringify(usageCache));
  return usageCache;
}

async function main(): Promise<WaybarExecReturn> {
  const stateHome = process.env.XDG_STATE_HOME;

  if (stateHome == undefined) {
    throw Error("XDG_STATE_HOME not set");
  }

  const cachePath = path.resolve(
    stateHome,
    "waybar-scripts",
    "opencode_usage.json",
  );
  const cached = await readUsageCache(cachePath);
  const usageCache =
    cached != undefined && isFresh(cached.fetchedAt)
      ? cached
      : await fetchUsageCache(stateHome, cachePath);

  const { usage } = v.parse(UsageSchema, usageCache.response);

  const minRemaining = Math.min(
    usage.rolling.remaining,
    usage.weekly.remaining,
    usage.monthly.remaining,
  );

  const colorsFile = `${process.env.XDG_CONFIG_HOME}/waybar/colors.json`;
  const colors = v.parse(ColorsSchema, (await readFile(colorsFile)).toString());

  const remainingLabel = (() => {
    if (minRemaining == 0) return "color-primary";
    if (minRemaining <= 20) return "error-red";
    if (minRemaining <= 50) return "warning-yellow";
    else return "cool-green";
  })();

  const remainingText = (text: string) =>
    `<span foreground="${colors[remainingLabel]}">${text}</span>`;

  const gauge = "";

  const { active, unread } = await getSessionCounts();

  const text = [
    remainingText(gauge),
    active != 0
      ? `<span foreground="${colors["loading-orange"]}"> ${active}</span>`
      : undefined,
    unread != 0
      ? `<span foreground="${colors["informative-purple"]}"> ${unread}</span>`
      : undefined,
  ]
    .filter((value) => value != undefined)
    .join(" ");

  return {
    text,
    alt: remainingText(
      `${gauge} (${usage.rolling.remaining}% / ${usage.weekly.remaining}% / ${usage.monthly.remaining}%)`,
    ),
    tooltip: [
      `Fetched at ${formatDate(Temporal.Instant.fromEpochMilliseconds(usageCache.fetchedAt))}`,
      formattedUsageWindow("Rolling", usage.rolling),
      formattedUsageWindow("Weekly", usage.weekly),
      formattedUsageWindow("Monthly", usage.monthly),
    ].join("\n"),
  };
}

if (import.meta.main) {
  const result = await fromPromise(main(), (err) => err);
  if (result.isOk()) {
    console.log(JSON.stringify(result.value));
    // console.log(result.value.tooltip);
  } else
    console.log(
      JSON.stringify({ text: "fail", tooltip: String(result.error) }),
    );
}
