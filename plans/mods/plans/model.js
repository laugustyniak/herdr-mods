// Pure data-shaping and formatting helpers for the `plans` sidebar mod.
// No `herdr` or `gpui-*` imports so `node --test` can run directly.

const CURRENCY_SYMBOL = {
  USD: "$",
  EUR: "€",
  GBP: "£",
};

const SEVERITY_RANK = {
  exhausted: 4,
  warning: 3,
  on_track: 2,
  surplus: 1,
  unconfigured: 0,
};

/**
 * Extracts `read_token` (preferred) or `token` from a dashboard YAML string.
 * Avoids a YAML dependency while handling quotes and inline `# comments`.
 */
export function parseConfigToken(yamlText) {
  if (!yamlText) return "";
  const extract = (key) => {
    const re = new RegExp(`^\\s*${key}\\s*:\\s*(.+?)\\s*$`, "m");
    const m = re.exec(yamlText);
    if (!m) return "";
    let raw = m[1].trim();
    if (!raw || raw.startsWith("#")) return "";
    if ((raw.startsWith('"') && raw.includes('"', 1)) || (raw.startsWith("'") && raw.includes("'", 1))) {
      const q = raw[0];
      const end = raw.indexOf(q, 1);
      return raw.slice(1, end).trim();
    }
    const commentAt = raw.indexOf(" #");
    if (commentAt >= 0) raw = raw.slice(0, commentAt).trim();
    return raw;
  };
  return extract("read_token") || extract("token");
}

/** Formats money compactly for a narrow sidebar (`$445.24`, `€191.88`, `92.29 zł`). */
export function formatMoney(amount, currency, { decimals = 2 } = {}) {
  if (amount == null || !Number.isFinite(Number(amount))) return "";
  const n = Number(amount);
  const formatted = decimals === 0
    ? Math.round(n).toLocaleString("en-US")
    : n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  const cur = String(currency || "USD").toUpperCase();
  if (cur === "PLN") return `${formatted} zł`;
  const sym = CURRENCY_SYMBOL[cur];
  return sym ? `${sym}${formatted}` : `${formatted} ${cur}`;
}

/** Builds the sticky MTD spend summary (`{ text, missingCount }`). */
export function formatSpendSummary(spend = [], extraMissing = 0) {
  const parts = [];
  let missingCount = Number(extraMissing) || 0;
  for (const bucket of spend ?? []) {
    if (!bucket || !bucket.currency) continue;
    missingCount += Number(bucket.missing_sources) || 0;
    const total = Number(bucket.total) || 0;
    if (total <= 0 && (Number(bucket.missing_sources) || 0) === 0) continue;
    parts.push(formatMoney(total, bucket.currency, { decimals: total >= 100 ? 0 : 2 }));
  }
  return {
    text: parts.join(" · "),
    missingCount,
  };
}

/** Formats an ISO `resets_at` timestamp relative to `nowMs` (`1h 48m`, `2d 8h`, `<1m`). */
export function formatResetIn(resetsAt, nowMs = Date.now()) {
  if (!resetsAt) return "";
  const ts = Date.parse(resetsAt);
  if (!Number.isFinite(ts)) return "";
  const diffMs = ts - nowMs;
  if (diffMs <= 0) return "";
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "<1m";
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

const pad2 = (n) => String(n).padStart(2, "0");

/** Formats local `DD.MM` from a unix-ms timestamp. */
export function formatShortDate(tsMs) {
  const d = new Date(tsMs);
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}`;
}

/** Formats local `HH:MM` from a unix-ms timestamp. */
export function formatShortTime(tsMs) {
  const d = new Date(tsMs);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * Computes the next local monthly reset timestamp (23:59:59) for `anchorDay` (1..31).
 * Clamps to month length (e.g. day 31 in Feb -> Feb 28/29) and advances to next month if passed.
 */
export function nextMonthlyResetMs(anchorDay, nowMs = Date.now()) {
  const now = new Date(nowMs);
  const day = Math.max(1, Math.min(31, Math.round(Number(anchorDay) || 1)));
  const makeTarget = (year, month) => {
    const lastDay = new Date(year, month + 1, 0).getDate();
    return new Date(year, month, Math.min(day, lastDay), 23, 59, 59, 0).getTime();
  };
  const curr = makeTarget(now.getFullYear(), now.getMonth());
  if (curr > nowMs) return curr;
  return makeTarget(now.getFullYear(), now.getMonth() + 1);
}

/**
 * Resolves a concrete reset timestamp (`tsMs`) and whether it is estimated from config/cycle.
 * Priority: live `resets_at` -> `days_left` -> `prepaid` (null) -> cycle/`reset_days` anchor.
 */
export function resolveResetTimestamp(item, nowMs = Date.now(), resetDays = {}) {
  if (!item) return { tsMs: null, estimated: false };
  if (item.resets_at) {
    const ts = Date.parse(item.resets_at);
    if (Number.isFinite(ts) && ts > nowMs) {
      return { tsMs: ts, estimated: false };
    }
  }
  if (item.days_left != null && Number.isFinite(Number(item.days_left)) && Number(item.days_left) >= 0) {
    return { tsMs: nowMs + Math.round(Number(item.days_left)) * 86_400_000, estimated: true };
  }
  if (item.cycle === "prepaid") {
    return { tsMs: null, estimated: false };
  }
  const cycle = item.cycle || "monthly";
  if (cycle === "monthly") {
    const anchor = Number(resetDays?.[item.id]) || 1;
    return { tsMs: nextMonthlyResetMs(anchor, nowMs), estimated: true };
  }
  if (cycle === "weekly") {
    const now = new Date(nowMs);
    const daysUntilMon = ((8 - now.getDay()) % 7) || 7;
    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysUntilMon, 0, 0, 0, 0).getTime();
    return { tsMs: target, estimated: true };
  }
  if (cycle === "daily") {
    const now = new Date(nowMs);
    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0).getTime();
    return { tsMs: target, estimated: true };
  }
  return { tsMs: null, estimated: false };
}

/**
 * Classifies remaining time until reset into `"urgent" | "soon" | "calm" | "none"`
 * scaled by window/cycle length so imminent resets stand out.
 */
export function resetUrgency(tsMs, cycleOrLabel = "monthly", nowMs = Date.now()) {
  if (!tsMs || !Number.isFinite(tsMs) || tsMs <= nowMs) return "none";
  const diffMs = tsMs - nowMs;
  const l = String(cycleOrLabel || "monthly").toLowerCase();
  if (l.includes("5h")) {
    if (diffMs <= 45 * 60_000) return "urgent";
    if (diffMs <= 2 * 3600_000) return "soon";
    return "calm";
  }
  if (l.includes("daily")) {
    if (diffMs <= 3 * 3600_000) return "urgent";
    if (diffMs <= 8 * 3600_000) return "soon";
    return "calm";
  }
  if (l.includes("7d") || l.includes("weekly")) {
    if (diffMs <= 24 * 3600_000) return "urgent";
    if (diffMs <= 3 * 86_400_000) return "soon";
    return "calm";
  }
  if (diffMs <= 3 * 86_400_000) return "urgent";
  if (diffMs <= 7 * 86_400_000) return "soon";
  return "calm";
}

/** Formats a window reset as countdown + exact time/date (`1h 48m (19:30)` or `2d 8h (12.12)`). */
export function formatWindowReset(resetsAt, nowMs = Date.now()) {
  const countdown = formatResetIn(resetsAt, nowMs);
  if (!countdown) return "";
  const ts = Date.parse(resetsAt);
  const diffMs = ts - nowMs;
  const exact = diffMs < 86_400_000 ? formatShortTime(ts) : formatShortDate(ts);
  return `${countdown} (${exact})`;
}

/** Returns `{ text, urgency }` for an LLM rate-limit window row. */
export function formatWindowResetInfo(win, nowMs = Date.now()) {
  const text = formatWindowReset(win?.resets_at, nowMs);
  if (!text) return { text: "", urgency: "none" };
  const urgency = resetUrgency(Date.parse(win.resets_at), win?.label || "monthly", nowMs);
  return { text, urgency };
}

/**
 * Returns `{ text, urgency, estimated }` for any plan item so every row shows a
 * concrete reset date/time (except `prepaid · bez resetu`) and urgency color.
 */
export function formatResetInfo(item, nowMs = Date.now(), resetDays = {}) {
  if (!item) return { text: "", urgency: "none", estimated: false };
  if (item.cycle === "prepaid" && !item.resets_at) {
    return { text: "prepaid · bez resetu", urgency: "none", estimated: false };
  }
  const { tsMs, estimated } = resolveResetTimestamp(item, nowMs, resetDays);
  if (!tsMs) return { text: "", urgency: "none", estimated: false };
  const iso = new Date(tsMs).toISOString();
  const countdown = formatResetIn(iso, nowMs) || "<1m";
  const exact = tsMs - nowMs < 86_400_000 ? formatShortTime(tsMs) : formatShortDate(tsMs);
  const prefix = estimated ? "~" : "";
  return {
    text: `reset ${prefix}${exact} · ${countdown}`,
    urgency: resetUrgency(tsMs, item.cycle || "monthly", nowMs),
    estimated,
  };
}

/** Backwards-compatible string helper wrapping `formatResetInfo`. */
export function formatResetLabel(item, nowMs = Date.now(), resetDays = {}) {
  return formatResetInfo(item, nowMs, resetDays).text;
}

const windowScore = (label = "") => {
  const l = label.toLowerCase();
  if (l.includes("5h")) return 0;
  if (l.includes("7d") && !l.includes("claude")) return 1;
  if (l.includes("7d")) return 2;
  return 3;
};

/**
 * Picks up to `max` meaningful rate-limit windows for a compact sidebar card,
 * preferring 5h and 7d windows and skipping unpopulated placeholders.
 */
export function primaryWindows(item, max = 2) {
  const wins = (item?.windows ?? []).filter((w) => {
    if (!w) return false;
    if (w.note === "None" && Number(w.percent) === 0 && !w.resets_at) return false;
    if (Number(w.percent) === 0 && !w.resets_at && String(w.label || "").toLowerCase().includes("extra")) return false;
    return true;
  });
  return [...wins]
    .sort((a, b) => windowScore(a.label) - windowScore(b.label))
    .slice(0, max)
    .map((w) => ({
      label: w.label || "",
      percent: Math.max(0, Math.min(100, Number(w.percent) || 0)),
      resets_at: w.resets_at || null,
      note: w.note && w.note !== "None" ? w.note : null,
    }));
}

/** Splits `/api/v1/plans` items into `{ llm, usage, licenses }`. */
export function groupPlans(items = []) {
  const llm = [];
  const usage = [];
  const licenses = [];

  for (const item of items ?? []) {
    if (!item) continue;
    if (item.category === "llm_cli") {
      llm.push(item);
      continue;
    }
    const isUsageActive =
      (item.category === "api" || item.category === "scraping") &&
      (item.source === "live" || Number(item.used) > 0 || item.status === "warning" || item.status === "exhausted");
    if (isUsageActive) {
      usage.push(item);
    } else {
      licenses.push(item);
    }
  }

  llm.sort((a, b) => {
    const rankDiff = (SEVERITY_RANK[b.status] ?? 0) - (SEVERITY_RANK[a.status] ?? 0);
    if (rankDiff !== 0) return rankDiff;
    return (Number(b.percent_used) || 0) - (Number(a.percent_used) || 0);
  });

  usage.sort((a, b) => {
    const pctDiff = (Number(b.percent_used) || 0) - (Number(a.percent_used) || 0);
    if (pctDiff !== 0) return pctDiff;
    return (Number(b.used) || 0) - (Number(a.used) || 0);
  });

  licenses.sort((a, b) => {
    const feeDiff = (Number(b.monthly_fee) || 0) - (Number(a.monthly_fee) || 0);
    if (feeDiff !== 0) return feeDiff;
    return String(a.name || a.id || "").localeCompare(String(b.name || b.id || ""));
  });

  return { llm, usage, licenses };
}

/** Formats a single compact readout for API, scraping, or fixed license rows. */
export function formatUsageLine(item) {
  if (!item) return "";
  const used = Number(item.used) || 0;
  const limit = Number(item.limit) || 0;
  const unit = String(item.unit || "");

  if (item.source === "live") {
    if (limit > 0) {
      if (unit.startsWith("%")) return `${Math.round(Number(item.percent_used) || used)}%`;
      const unitShort = unit.replace(/\s*\/\s*mo$/i, "");
      return `${used.toLocaleString("en-US")} / ${limit.toLocaleString("en-US")}${unitShort ? ` ${unitShort}` : ""}`;
    }
    if (item.meters_spend || unit.startsWith("$") || unit.startsWith("USD")) {
      return `${formatMoney(used, item.currency || "USD")}/mo`;
    }
    if (used > 0) return `${used.toLocaleString("en-US")} ${unit}`.trim();
  }

  if (Number(item.monthly_fee) > 0) {
    return `${formatMoney(item.monthly_fee, item.currency || "USD")}/mo`;
  }
  return item.plan_name || (item.status === "unconfigured" ? "brak live" : item.status || "");
}

/** Maps plan or window status/percentage to semantic UI tone (`danger`, `warn`, `good`, `normal`, `muted`). */
export function statusTone(status, percent = null) {
  if (status === "exhausted" || (percent !== null && Number(percent) >= 95)) return "danger";
  if (status === "warning" || (percent !== null && Number(percent) >= 80)) return "warn";
  if (status === "surplus") return "good";
  if (status === "unconfigured") return "muted";
  return "normal";
}

/** Formats elapsed time since last fetch (`just now`, `18s`, `2m`). */
export function ageText(fetchedAt, nowMs = Date.now()) {
  if (!fetchedAt) return "";
  const secs = Math.max(0, Math.floor((nowMs - fetchedAt) / 1000));
  if (secs < 5) return "teraz";
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h`;
}

// Every text size of the panel from one number, the body text (px at zoom 1).
export function textSizes(body) {
  const n = Number(body) > 0 ? Number(body) : 14;
  return { body: n, small: n - 1.5, title: n + 2 };
}
