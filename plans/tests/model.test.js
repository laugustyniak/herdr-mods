import test from "node:test";
import assert from "node:assert/strict";
import {
  ageText,
  formatMoney,
  formatResetIn,
  formatResetInfo,
  formatResetLabel,
  formatShortDate,
  formatShortTime,
  formatSpendSummary,
  formatUsageLine,
  formatWindowReset,
  formatWindowResetInfo,
  groupPlans,
  nextMonthlyResetMs,
  parseConfigToken,
  primaryWindows,
  resetUrgency,
  resolveResetTimestamp,
  statusTone,
  textSizes,
} from "../mods/plans/model.js";

test("parseConfigToken prefers read_token and strips quotes and comments", () => {
  const yaml = `
token: "master-123"
read_token: 'read-only-456' # scoped
`;
  assert.equal(parseConfigToken(yaml), "read-only-456");
  assert.equal(parseConfigToken('token: "master-only"\n'), "master-only");
  assert.equal(parseConfigToken("# commented: token\n"), "");
});

test("formatMoney handles USD, EUR, PLN, and others", () => {
  assert.equal(formatMoney(445.24, "USD"), "$445.24");
  assert.equal(formatMoney(191.88, "EUR"), "€191.88");
  assert.equal(formatMoney(92.29, "PLN"), "92.29 zł");
  assert.equal(formatMoney(445.24, "USD", { decimals: 0 }), "$445");
});

test("formatSpendSummary joins non-zero currencies and sums missing sources", () => {
  const res = formatSpendSummary(
    [
      { currency: "USD", total: 445.24, missing_sources: 1 },
      { currency: "EUR", total: 191.88, missing_sources: 0 },
    ],
    2,
  );
  assert.equal(res.text, "$445 · €192");
  assert.equal(res.missingCount, 3);
});

test("formatResetIn renders minutes, hours, and days", () => {
  const now = Date.parse("2026-12-10T14:00:00Z");
  assert.equal(formatResetIn("2026-12-10T14:00:20Z", now), "<1m");
  assert.equal(formatResetIn("2026-12-10T15:48:00Z", now), "1h 48m");
  assert.equal(formatResetIn("2026-12-12T22:00:00Z", now), "2d 8h");
  assert.equal(formatResetIn("2026-12-10T13:00:00Z", now), "");
  assert.equal(formatResetIn(null, now), "");
});

test("primaryWindows prioritizes 5h and 7d windows and drops empty placeholders", () => {
  const item = {
    windows: [
      { label: "Individual limit", percent: 16, resets_at: "2027-01-01T00:00:00Z", note: "3236 / 20000" },
      { label: "7d", percent: 7, resets_at: "2026-12-14T21:00:23Z", note: null },
      { label: "5h", percent: 9, resets_at: "2026-12-10T17:25:00Z", note: null },
      { label: "Credits", percent: 0, resets_at: null, note: "None" },
    ],
  };
  assert.deepEqual(
    primaryWindows(item, 2).map((w) => w.label),
    ["5h", "7d"],
  );
});

test("groupPlans splits items into llm, live usage, and licenses", () => {
  const items = [
    { id: "cc1", category: "llm_cli", name: "CC A", status: "on_track", percent_used: 39 },
    { id: "cc2", category: "llm_cli", name: "CC B", status: "warning", percent_used: 85 },
    { id: "serpapi", category: "scraping", name: "SerpAPI", source: "live", status: "on_track", used: 1176, limit: 15000, percent_used: 7.8 },
    { id: "apify", category: "scraping", name: "Apify", source: "none", status: "unconfigured", used: 0, limit: 0, monthly_fee: 29, currency: "USD" },
    { id: "warp", category: "assistant", name: "Warp", source: "none", status: "unconfigured", monthly_fee: 19.44, currency: "USD" },
  ];
  const g = groupPlans(items);
  assert.deepEqual(g.llm.map((i) => i.id), ["cc2", "cc1"]);
  assert.deepEqual(g.usage.map((i) => i.id), ["serpapi"]);
  assert.deepEqual(g.licenses.map((i) => i.id), ["apify", "warp"]);
});

test("formatUsageLine handles quota fractions, spend meters, and fixed fees", () => {
  assert.equal(formatUsageLine({ source: "live", used: 1176, limit: 15000, unit: "searches / mo" }), "1,176 / 15,000 searches");
  assert.equal(formatUsageLine({ source: "live", used: 8.54, limit: 0, unit: "$ / mo", currency: "USD" }), "$8.54/mo");
  assert.equal(formatUsageLine({ source: "none", used: 0, limit: 0, monthly_fee: 29, currency: "USD" }), "$29.00/mo");
  assert.equal(formatUsageLine({ source: "none", used: 0, limit: 0, monthly_fee: 0, status: "unconfigured" }), "brak live");
});

test("statusTone and ageText map edge cases cleanly", () => {
  assert.equal(statusTone("exhausted"), "danger");
  assert.equal(statusTone("on_track", 82), "warn");
  assert.equal(statusTone("surplus"), "good");
  assert.equal(statusTone("unconfigured"), "muted");
  assert.equal(ageText(1000, 3000), "teraz");
  assert.equal(ageText(1000, 21000), "20s");
  assert.equal(ageText(1000, 121000), "2m");
});

test("formatWindowReset includes exact time (<24h) or date (>=24h)", () => {
  const now = new Date(2026, 11, 10, 14, 0, 0).getTime();
  const in2h = new Date(2026, 11, 10, 16, 15, 0).toISOString();
  const in3d = new Date(2026, 11, 13, 18, 0, 0).toISOString();
  assert.equal(formatWindowReset(in2h, now), `2h 15m (${formatShortTime(Date.parse(in2h))})`);
  assert.equal(formatWindowReset(in3d, now), `3d 4h (${formatShortDate(Date.parse(in3d))})`);
  assert.equal(formatWindowReset(null, now), "");
  assert.equal(formatWindowReset(new Date(now - 1000).toISOString(), now), "");
});

test("formatResetLabel and formatResetInfo cover resets_at, days_left, reset_days, prepaid, and cycle fallbacks", () => {
  const now = new Date(2026, 11, 10, 14, 0, 0).getTime();
  const in5h = new Date(2026, 11, 10, 19, 30, 0).toISOString();
  const in22d = new Date(2027, 0, 1, 0, 0, 0).toISOString();

  assert.equal(formatResetLabel({ resets_at: in5h, cycle: "rolling_5h" }, now), `reset ${formatShortTime(Date.parse(in5h))} · 5h 30m`);
  assert.match(formatResetLabel({ resets_at: in22d, cycle: "monthly" }, now), /^reset 01\.01 · 21d \d+h$/);
  assert.match(formatResetLabel({ resets_at: null, days_left: 13, cycle: "monthly" }, now), /^reset ~\d{2}\.\d{2} · 13d$/);
  assert.equal(formatResetLabel({ resets_at: null, days_left: null, cycle: "prepaid" }, now), "prepaid · bez resetu");
  assert.equal(formatResetLabel({ id: "apify", resets_at: null, days_left: null, cycle: "monthly" }, now, { apify: 8 }), "reset ~08.01 · 29d 9h");
  assert.equal(formatResetLabel({ id: "warp", resets_at: null, days_left: null, cycle: "monthly" }, now, { warp: 20 }), "reset ~20.12 · 10d 9h");
  assert.match(formatResetLabel({ id: "w", resets_at: null, days_left: null, cycle: "weekly" }, now), /^reset ~\d{2}\.\d{2} · /);
  assert.match(formatResetLabel({ id: "d", resets_at: null, days_left: null, cycle: "daily" }, now), /^reset ~\d{2}:\d{2} · /);

  const urgentInfo = formatResetInfo({ id: "serpapi", resets_at: new Date(now + 2 * 86_400_000).toISOString(), cycle: "monthly" }, now);
  assert.equal(urgentInfo.urgency, "urgent");
  assert.equal(urgentInfo.estimated, false);
});

test("nextMonthlyResetMs, resolveResetTimestamp, resetUrgency, and formatWindowResetInfo", () => {
  const now = new Date(2026, 11, 10, 14, 0, 0).getTime();
  // Day 23 of Dec 2026 is still ahead -> Dec 23
  assert.equal(formatShortDate(nextMonthlyResetMs(23, now)), "23.12");
  // Day 4 of Dec 2026 already passed -> Jan 4
  assert.equal(formatShortDate(nextMonthlyResetMs(4, now)), "04.01");

  // Live resets_at wins over reset_days
  const live = resolveResetTimestamp({ id: "serpapi", resets_at: "2026-12-23T23:59:59Z", cycle: "monthly" }, now, { serpapi: 5 });
  assert.equal(live.estimated, false);

  // Urgency thresholds across cycles
  assert.equal(resetUrgency(now + 30 * 60_000, "5h session", now), "urgent");
  assert.equal(resetUrgency(now + 90 * 60_000, "5h session", now), "soon");
  assert.equal(resetUrgency(now + 4 * 3600_000, "5h session", now), "calm");

  assert.equal(resetUrgency(now + 12 * 3600_000, "7d all models", now), "urgent");
  assert.equal(resetUrgency(now + 2 * 86_400_000, "7d all models", now), "soon");
  assert.equal(resetUrgency(now + 5 * 86_400_000, "7d all models", now), "calm");

  assert.equal(resetUrgency(now + 2 * 86_400_000, "monthly", now), "urgent");
  assert.equal(resetUrgency(now + 5 * 86_400_000, "monthly", now), "soon");
  assert.equal(resetUrgency(now + 15 * 86_400_000, "monthly", now), "calm");

  const wInfo = formatWindowResetInfo({ label: "5h", resets_at: new Date(now + 20 * 60_000).toISOString() }, now);
  assert.equal(wInfo.urgency, "urgent");
  assert.match(wInfo.text, /^20m \(\d{2}:\d{2}\)$/);
});

test("textSizes scales every size from the body size and falls back to 14", () => {
  assert.deepEqual(textSizes(16), { body: 16, small: 14.5, title: 18 });
  assert.deepEqual(textSizes(undefined), { body: 14, small: 12.5, title: 16 });
  assert.deepEqual(textSizes("x"), { body: 14, small: 12.5, title: 16 });
});
