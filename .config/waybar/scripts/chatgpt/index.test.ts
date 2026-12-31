import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { periods, render, withLabel } from "./index";
import { parseLimits, windows } from "./usage";
import { estimate, record, tierRates } from "./estimate";
import { observe, openHistory } from "./observations";

const day = 86_400_000;
const now = 40 * day;
const weekly = { percent: 10, resetAt: now - day };

test("tier rates weight weekly regressions by points and count each week once", () => {
  using db = openHistory(":memory:");
  const insert = db.prepare(`INSERT INTO observations
    (fetched_at_ms, plan_type, weekly_resets_at_ms, weekly_used_percent, weekly_cost_usd, totals_recorded)
    VALUES (?, ?, ?, ?, ?, 1)`);
  insert.run(1, "plus", 10, 50, 5000);
  insert.run(11, "prolite", 20, 1, 10);
  insert.run(12, "prolite", 20, 2, 12);
  insert.run(13, "prolite", 20, 3, 14);
  insert.run(14, "prolite", 20, 4, 16);
  // Three crossings give a slope of $2, despite the raw ratio of $4.
  insert.run(21, "prolite", 30, 0, 0);
  expect(tierRates(db, "prolite", 30, 21)).toEqual({
    weekly: undefined,
    allTime: 2,
  });
  insert.run(22, "prolite", 30, 1, 3);
  insert.run(23, "prolite", 30, 1, 4);
  insert.run(24, "prolite", 30, 2, 10);
  expect(tierRates(db, "prolite", 30, 24)).toEqual({ weekly: 5, allTime: 3 });
  insert.run(25, "plus", 30, 5, 25);
  insert.run(26, "plus", 30, 6, 32);
  expect(tierRates(db, "plus", 30, 26).weekly).toBe(7);
  expect(tierRates(db, "prolite", 30, 26).allTime).toBe(3);
});

test("cached tooltip shows both tier rates independently of the selected range", () => {
  using history = openHistory(":memory:");
  using db = fixture().db;
  const limits = {
    planType: "prolite",
    primary: {
      windowDurationMins: 10080,
      usedPercent: 10,
      resetsAt: (now + 6 * day) / 1000,
    },
  };
  const usage = { weekly, fetchedAt: now, limits };
  for (const period of periods) {
    const result = render(
      db,
      usage,
      period,
      now,
      history,
      observe(history, usage),
    );
    expect(result.tooltip).toContain(
      "$0.10 / $0.10 per 1% · This week / All time",
    );
    expect(result.tooltip).toContain("Weekly reset:");
    expect(result.tooltip).not.toContain("since weekly reset");
  }
});

function sample(minute: number, percent: number, cost: number) {
  return {
    fetchedAt: now + minute * 60_000,
    resetAt: now - day,
    last: { percent, cost },
  };
}

test("one observation per crossing, with a fitted rate after three changes", () => {
  let state = record(sample(0, 10, 70));
  expect(record(sample(0, 10, 71), state)).toBe(state);
  state = record(sample(5, 10, 72), state);
  state = record(sample(10, 11, 74), state);
  expect(state.crossings).toEqual([{ percent: 11, cost: 73 }]);
  expect(estimate(state)).toBeCloseTo(74 / 11);
  state = record(sample(15, 11, 80), state);
  state = record(sample(20, 12, 82), state);
  state = record(sample(25, 12, 88), state);
  state = record(sample(30, 13, 90), state);
  expect(estimate(state)).toBeCloseTo(8);
  expect(estimate(record(sample(35, 13, 95), state))).toBeCloseTo(8);
});

test("skips gaps and jumps, discards history on reset or correction", () => {
  let state = record(sample(5, 11, 80), record(sample(0, 10, 70)));
  state = record(sample(10, 14, 100), state);
  state = record(sample(40, 15, 110), state);
  expect(state.crossings).toHaveLength(1);
  expect(record(sample(45, 14, 111), state).crossings).toHaveLength(0);
  expect(record(sample(45, 16, 105), state).crossings).toHaveLength(0);
  const reset = record({ ...sample(50, 0, 0), resetAt: now }, state);
  expect(reset.crossings).toHaveLength(0);
  expect(estimate(reset)).toBeUndefined();
});

test("weekly-only Codex bucket takes priority and strips account metadata", () => {
  const primary = {
    usedPercent: 9,
    windowDurationMins: 10080,
    resetsAt: (now + 6 * day) / 1000,
  };
  const limits = parseLimits({
    rateLimits: { primary: null },
    rateLimitsByLimitId: {
      codex: {
        primary,
        secondary: null,
        planType: "prolite",
        accountId: "private",
      },
    },
  });
  expect(limits).toEqual({ primary, secondary: null, planType: "prolite" });
  expect(windows({ limits, fetchedAt: now })).toEqual({
    weekly: { percent: 9, resetAt: now - day },
    fiveHour: undefined,
    refreshAt: now + 300_000,
  });
});

test("history retains repeated percentages, jumps, tier changes and resets", () => {
  using db = openHistory(":memory:");
  const snapshot = {
    fetchedAt: now,
    limits: {
      planType: "prolite",
      primary: {
        windowDurationMins: 300,
        usedPercent: 0,
        resetsAt: now / 1000 + 100,
      },
      secondary: {
        windowDurationMins: 10080,
        usedPercent: 10,
        resetsAt: (now + 6 * day) / 1000,
      },
    },
  };
  observe(db, snapshot);
  observe(db, snapshot);
  for (const percent of [10, 14, 0]) {
    snapshot.fetchedAt += 300000;
    snapshot.limits.secondary.usedPercent = percent;
    if (!percent) {
      snapshot.fetchedAt += 7 * day;
      snapshot.limits.secondary.resetsAt += (7 * day) / 1000;
      snapshot.limits.planType = "promax";
    }
    observe(db, snapshot);
  }
  expect(
    db
      .query(
        "SELECT plan_type, weekly_used_percent, five_hour_used_percent FROM observations ORDER BY fetched_at_ms",
      )
      .values(),
  ).toEqual([
    ["prolite", 10, 0],
    ["prolite", 10, 0],
    ["prolite", 14, 0],
    ["promax", 0, 0],
  ]);
});

test("history freezes weekly totals at fetch time regardless of tooltip range", () => {
  using history = openHistory(":memory:");
  const { db, add } = fixture();
  add(0, 125000);
  const data = {
    fetchedAt: now - 1,
    limits: {
      primary: {
        windowDurationMins: 10080,
        usedPercent: 10,
        resetsAt: (now + 6 * day) / 1000,
      },
    },
  };
  expect(observe(history, data)).toBe(true);
  render(db, { weekly, fetchedAt: data.fetchedAt }, "All time", now, history);
  expect(observe(history, data)).toBe(false);
  expect(
    history
      .query(
        "SELECT weekly_cost_usd, plan_type, five_hour_used_percent FROM observations",
      )
      .values(),
  ).toEqual([[1, null, null]]);
  expect(
    history
      .query("SELECT model, input_tokens, cost_usd FROM weekly_models")
      .values(),
  ).toEqual([["gpt-6.3-astra", 125000, 1]]);
  db.close();
});

test("short window resets invalidate cached usage before five minutes", () => {
  const primary = {
    usedPercent: 20,
    windowDurationMins: 300,
    resetsAt: now / 1000 + 60,
  };
  const secondary = {
    usedPercent: 10,
    windowDurationMins: 10080,
    resetsAt: (now + 6 * day) / 1000,
  };
  const limits = parseLimits({ rateLimits: { primary, secondary } });
  const usage = windows({ limits, fetchedAt: now });
  expect(usage.refreshAt).toBe(now + 60_000);
  expect(usage.weekly).toEqual(weekly);
  expect(usage.fiveHour?.percent).toBe(20);
  expect(() => windows({ limits: { primary }, fetchedAt: now })).toThrow(
    "weekly",
  );
});

test("stale readings are labeled and suppress the per-point estimate", () => {
  using db = fixture().db;
  const result = render(
    db,
    { weekly, stale: true, fetchedAt: now - day },
    "Since reset",
    now,
  );
  expect(result.tooltip).toContain("Stale usage");
  expect(result.tooltip).toContain("N/A per 1%");
});

function fixture() {
  const db = new Database(":memory:");
  db.run(
    "CREATE TABLE session_message(type TEXT, time_created INTEGER, data TEXT)",
  );
  function add(
    age: number,
    input: number,
    providerID = "openai",
    id = "gpt-6.3-astra",
  ) {
    db.run("INSERT INTO session_message VALUES ('assistant', ?, ?)", [
      now - age * day,
      JSON.stringify({ model: { id, providerID }, tokens: { input } }),
    ]);
  }
  add(1, 125000);
  add(7, 125000);
  add(30, 125000);
  add(31, 500000);
  add(0, 125000, "other");
  return { db, add };
}

test("the selected range can appear before the new tooltip arrives", () => {
  using db = fixture().db;
  const snapshot = render(db, { weekly }, "Since reset", now);
  for (const period of periods) {
    const clicked = withLabel(snapshot, period);
    const expired = withLabel(snapshot);
    expect(clicked.text).toBe(` [${period}]`);
    expect(expired.text).toBe("");
    expect(expired.tooltip).toBe(clicked.tooltip);
  }
});

test("only columns used by at least one visible model appear", () => {
  using db = fixture().db;
  db.run("INSERT INTO session_message VALUES ('assistant', ?, ?)", [
    now - 2 * day,
    JSON.stringify({
      model: { id: "gpt-6-luna", providerID: "openai" },
      tokens: { cache: { write: 12 } },
    }),
  ]);
  expect(render(db, { weekly }, "Since reset", now).tooltip).toMatch(
    /Model\s+Input\s+Total\s+Cost/,
  );
  const tooltip = render(db, { weekly }, "7 days", now).tooltip;
  expect(tooltip).toMatch(/Model\s+Input\s+Write\s+Total\s+Cost/);
  expect(tooltip).toMatch(/gpt-6-luna\s+0\s+12\s+12/);
  expect(tooltip).toMatch(/gpt-6\.3-astra\s+250K\s+0\s+250K/);
});

test("ranges include their boundaries; weekly estimate stays fixed", () => {
  const { db } = fixture();
  const results = periods.map((p) => render(db, { weekly }, p, now));
  expect(
    results.map((r) => r.tooltip.split("estimate: ")[1]?.split("\n")[0]),
  ).toEqual(["$1.00", "$2.00", "$3.00", "$11.00"]);
  for (const result of results) {
    expect(result.text).toBe("");
    expect(result.tooltip).toContain("Weekly: 90% left · 86% of week left");
    expect(result.tooltip).toContain("$0.10 / N/A per 1%");
  }
  db.close();
});

test("live table includes spending after the last synchronized estimate", () => {
  const { db, add } = fixture();
  add(0, 125000);
  const result = render(db, { weekly, fetchedAt: now - 1 }, "Since reset", now);
  expect(result.tooltip).toContain("API estimate: $2.00");
  expect(result.tooltip).toContain("$0.10 / N/A per 1%");
  db.close();
});

test("optional short window, zero usage, and missing prices", () => {
  const { db, add } = fixture();
  const usage = { weekly: { ...weekly, percent: 0 }, fiveHour: { percent: 5 } };
  const result = render(db, usage, "Since reset", now);
  expect(result.text).toBe("");
  expect(result.tooltip).toContain("5h: 95% left · Weekly: 100% left");
  expect(result.tooltip).toMatch(/gpt-6\.3-astra\s+125K\s+125K\s+\$1\.00/);
  expect(result.tooltip).toContain("N/A per 1%");
  add(0, 1, "openai", "new&model");
  const tooltip = render(db, { weekly }, "Since reset", now).tooltip;
  expect(tooltip).toContain("new&amp;model");
  expect(tooltip).toContain("API estimate: N/A");
  expect(tooltip).toContain("N/A per 1%");
  db.close();
});
