import { spawn } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import * as v from "valibot";

const minute = 60_000;
const limit = v.object({
  usedPercent: v.pipe(v.number(), v.minValue(0), v.maxValue(100)),
  windowDurationMins: v.number(),
  resetsAt: v.number(),
});
const limits = v.object({
  planType: v.nullish(v.string()),
  primary: v.nullish(limit),
  secondary: v.nullish(limit),
});
const snapshot = v.object({ fetchedAt: v.number(), limits });
export type Snapshot = v.InferOutput<typeof snapshot>;

export function parseLimits(result: unknown) {
  const response = v.parse(
    v.object({
      rateLimitsByLimitId: v.nullish(
        v.object({ codex: v.optional(v.unknown()) }),
      ),
      rateLimits: v.optional(v.unknown()),
    }),
    result,
  );
  return v.parse(
    limits,
    response.rateLimitsByLimitId?.codex ?? response.rateLimits,
  );
}

export function splitWindows(limits: Snapshot["limits"]) {
  const available = [limits.primary, limits.secondary];
  const weekly = available.find((w) => w?.windowDurationMins === 7 * 24 * 60);
  const short = available.find((w) => w?.windowDurationMins === 300);
  if (!weekly) throw Error("Codex returned no weekly limit");
  return { weekly, short };
}

export function windows(data: Snapshot) {
  const { weekly, short } = splitWindows(data.limits);
  return {
    weekly: {
      percent: weekly.usedPercent,
      resetAt: weekly.resetsAt * 1000 - weekly.windowDurationMins * minute,
    },
    fiveHour: short ? { percent: short.usedPercent } : undefined,
    refreshAt: Math.min(
      data.fetchedAt + 5 * minute,
      weekly.resetsAt * 1000,
      short ? short.resetsAt * 1000 : Infinity,
    ),
  };
}

async function fetchLimits() {
  const proc = spawn(
    "podman",
    [
      "run",
      "--rm",
      "--init",
      "--timeout=20",
      "--pull=never",
      "-i",
      "-v",
      "waybar-codex:/home/codex/.codex",
      "localhost/waybar-codex",
    ],
    { stdio: ["pipe", "pipe", "ignore"], timeout: 25_000 },
  );
  const lines = createInterface({ input: proc.stdout });
  proc.on("error", () => lines.close());
  proc.stdin.on("error", () => lines.close());
  function send(message: object) {
    proc.stdin.write(JSON.stringify(message) + "\n");
  }
  try {
    send({
      id: 1,
      method: "initialize",
      params: {
        clientInfo: { name: "waybar", version: "1.0.0" },
      },
    });
    for await (const line of lines) {
      const message = JSON.parse(line);
      if (message.error) {
        throw Error(
          message.error.code === -32600
            ? "Check Codex sign-in in the waybar-codex volume"
            : "Codex could not fetch usage",
        );
      }
      if (message.id === 1) {
        send({ method: "initialized" });
        send({ id: 2, method: "account/rateLimits/read" });
      } else if (message.id === 2) {
        return parseLimits(message.result);
      }
    }
    throw Error(
      "No response from Codex. Check Podman and the waybar-codex image.",
    );
  } finally {
    proc.stdin.end();
    lines.close();
  }
}

export async function getUsage(dir: string, force = false) {
  const path = join(dir, "chatgpt-usage.json");
  let cached: Snapshot | undefined;
  try {
    const data = v.parse(snapshot, JSON.parse(readFileSync(path, "utf8")));
    const usage = windows(data);
    const now = Date.now();
    if (data.fetchedAt <= now) {
      if (!force && now < usage.refreshAt)
        return { ...usage, ...data, stale: false };
      cached = data;
    }
  } catch {
    // Missing or malformed cache: fetch a new snapshot.
  }
  try {
    const limits = await fetchLimits();
    const data = { limits, fetchedAt: Date.now() };
    const usage = windows(data);
    const tmp = `${path}.${process.pid}`;
    writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    renameSync(tmp, path);
    return { ...usage, ...data, stale: false };
  } catch (error) {
    if (!cached) throw error;
    return { ...windows(cached), ...cached, stale: true };
  }
}
