import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { periods, render } from "./index";
import { parseLimits, windows } from "./usage";

const day = 86_400_000;
const now = 40 * day;
const weekly = { percent: 10, resetAt: now - day };

test("weekly-only Codex bucket takes priority and strips account metadata", () => {
  const primary = {
    usedPercent: 9,
    windowDurationMins: 10080,
    resetsAt: (now + 6 * day) / 1000,
  };
  const limits = parseLimits({
    rateLimits: { primary: null },
    rateLimitsByLimitId: {
      codex: { primary, secondary: null, accountId: "private" },
    },
  });
  expect(limits).toEqual({ primary, secondary: null });
  expect(windows({ limits, fetchedAt: now })).toEqual({
    weekly: { percent: 9, resetAt: now - day },
    fiveHour: undefined,
    refreshAt: now + 300_000,
  });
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

test("the selected range appears for three seconds without changing the tooltip", () => {
  using db = fixture().db;
  for (const period of periods) {
    const clicked = render(db, { weekly }, period, now, now - 2999);
    const expired = render(db, { weekly }, period, now, now - 3000);
    expect(clicked.text).toBe(`90% [${period}]`);
    expect(expired.text).toBe("90%");
    expect(expired.tooltip).toBe(clicked.tooltip);
  }
});

test("ranges include their boundaries; weekly estimate stays fixed", () => {
  const { db } = fixture();
  const results = periods.map((p) => render(db, { weekly }, p, now));
  expect(
    results.map((r) => r.tooltip.split("estimate: ")[1]?.split("\n")[0]),
  ).toEqual(["$1.00", "$2.00", "$3.00", "$11.00"]);
  for (const result of results) {
    expect(result.text).toBe("90%");
    expect(result.tooltip).toContain("$0.10 per 1%");
  }
  db.close();
});

test("optional short window, zero usage, and missing prices", () => {
  const { db, add } = fixture();
  const usage = { weekly: { ...weekly, percent: 0 }, fiveHour: { percent: 5 } };
  const result = render(db, usage, "Since reset", now);
  expect(result.text).toBe("95% / 100%");
  expect(result.tooltip).toMatch(
    /gpt-6\.3-astra\s+125K\s+0\s+0\s+0\s+0\s+125K\s+\$1\.00/,
  );
  expect(result.tooltip).toContain("N/A per 1%");
  add(0, 1, "openai", "new&model");
  const tooltip = render(db, { weekly }, "Since reset", now).tooltip;
  expect(tooltip).toContain("new&amp;model");
  expect(tooltip).toContain("API estimate: N/A");
  expect(tooltip).toContain("N/A per 1%");
  db.close();
});
