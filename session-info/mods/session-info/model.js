// Pure helpers for the Session Info panel: no host calls, tested with `node --test`.

export const DEFAULT_BUDGET = 500000; // tokens; the handoff hook warns at 60% of this
export const WARN_AT = 0.6;

// "3m", "2h", "4d" since `ts` (epoch ms), relative to `now`.
export function ago(ts, now) {
  if (!ts) return "";
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

// "1h 05m" or "3d 4h": how long something lasted.
export function span(ms) {
  if (!ms || ms < 0) return "";
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

// "2026-12-16 18:47" in local time, or "18:47" for today.
export function when(ts, now) {
  if (!ts) return "";
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = new Date(now);
  const same = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  return same ? hm : `${day} ${hm}`;
}

// 1234 -> "1.2k", 4853611 -> "4.9M".
export function tokens(n) {
  if (n == null) return "";
  if (n < 1000) return String(n);
  if (n < 1e6) return `${(n / 1000).toFixed(n < 1e4 ? 1 : 0)}k`;
  return `${(n / 1e6).toFixed(1)}M`;
}

// The price row for a model id: the longest key the id starts with ("claude-opus-5-5[1m]" -> "claude-opus-5-5").
export function priceFor(model, prices) {
  const id = String(model || "").replace(/\[.*\]$/, "");
  let best = null;
  for (const k of Object.keys(prices || {})) if (id.startsWith(k) && (!best || k.length > best.length)) best = k;
  return best ? prices[best] : null;
}

// API-equivalent USD for Claude usage by model: { total, known } (known=false when a model has no price).
export function cost(usage, prices) {
  let total = 0, known = true;
  for (const [model, u] of Object.entries(usage || {})) {
    const p = priceFor(model, prices);
    if (!p) { known = false; continue; }
    total += (u.input * p.input + u.cache_write_5m * p.cache_write_5m + u.cache_write_1h * p.cache_write_1h +
      u.cache_read * p.cache_read + u.output * p.output) / 1e6;
  }
  return { total, known };
}

// Summed token kinds across models.
export function totals(usage) {
  const t = { input: 0, cache_write: 0, cache_read: 0, output: 0 };
  for (const u of Object.values(usage || {})) {
    t.input += u.input; t.cache_write += u.cache_write_5m + u.cache_write_1h; t.cache_read += u.cache_read; t.output += u.output;
  }
  return t;
}

// Context use as a share of the budget, or null when unknown.
export function contextShare(info, budget) {
  const used = info?.context_tokens;
  const of = info?.app === "codex" ? info?.context_window : budget || DEFAULT_BUDGET;
  return used && of ? { used, of, share: used / of } : null;
}

export function isBypass(info) {
  return Boolean(info?.bypass) || info?.permission === "bypassPermissions";
}

// Warnings for the top of the panel, most serious first: { level: "error" | "warn", text }.
export function warnings(info, budget) {
  const out = [];
  if (!info) return out;
  if (isBypass(info)) out.push({ level: "error", text: "Permissions bypassed" });
  const c = contextShare(info, budget);
  if (c && c.share >= WARN_AT) out.push({ level: c.share >= 0.8 ? "error" : "warn", text: `Context ${Math.round(c.share * 100)}%: write a handoff` });
  const g = info.git;
  if (g && !g.worktree && ["main", "master", "develop"].includes(g.branch) && g.dirty > 0) {
    out.push({ level: "warn", text: `Uncommitted changes on ${g.branch} in the main checkout` });
  }
  if (info.hook_errors) out.push({ level: "warn", text: `${info.hook_errors} hook error${info.hook_errors > 1 ? "s" : ""}` });
  if (info.account?.mismatch) out.push({ level: "warn", text: "Config dir now logged in as another account" });
  return out;
}

// Machine of an address: "box/t6k" -> "box", "t1z6" -> null.
export function machineOf(address) {
  const i = String(address || "").lastIndexOf("/");
  return i > 0 ? address.slice(0, i) : null;
}

// "~/github/herdr" for a path under home.
export function tilde(path, home) {
  if (!path) return "";
  return home && (path === home || path.startsWith(home + "/")) ? "~" + path.slice(home.length) : path;
}

// "a.py" and "src/x" for "/r/src/x/a.py" relative to the repo top, else the parent folder.
export function splitPath(path, top) {
  const rel = top && path.startsWith(top + "/") ? path.slice(top.length + 1) : path;
  const i = rel.lastIndexOf("/");
  return i < 0 ? { name: rel, dir: "" } : { name: rel.slice(i + 1), dir: rel.slice(0, i) };
}

// Skill names by use, most used first: [["ship-issue", 2], ...].
export function ranked(counts) {
  return Object.entries(counts || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

// Subagents grouped by type with counts: [["reviewer", 3], ...].
export function agentTypes(agents) {
  const c = {};
  for (const a of agents || []) c[a.type] = (c[a.type] || 0) + 1;
  return ranked(c);
}

export const APPS = { "claude-code": "Claude Code", codex: "Codex", antigravity: "Antigravity" };

// The plan line under an account: "Ultra · subscription".
export function planLine(acc) {
  if (!acc) return "";
  const billing = { stripe_subscription: "subscription", chatgpt: "ChatGPT login", apikey: "API key" }[acc.billing] ?? acc.billing;
  return [acc.org?.trim(), acc.plan, billing].filter(Boolean).join(" · ");
}

// "19% of 5h · 12% of 7d" for Codex rate limits.
export function limitsLine(limits) {
  if (!limits) return "";
  const win = (m) => (m >= 1440 ? `${Math.round(m / 1440)}d` : `${Math.round(m / 60)}h`);
  return Object.values(limits).filter((l) => l?.used != null)
    .map((l) => `${Math.round(l.used)}% of ${win(l.window_min)}`).join(" · ");
}

// Text cut to `n` characters at a word boundary, with an ellipsis.
export function clip(text, n) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const sp = cut.lastIndexOf(" ");
  return (sp > n * 0.6 ? cut.slice(0, sp) : cut) + "…";
}

// Markdown emphasis and code ticks out, for plain one-line display.
export function plain(text) {
  return String(text || "").replace(/\*\*|__|`/g, "").replace(/^#+\s*/gm, "");
}

// The TODO list to show: the agent's own list, else the "Subtaski" lines of its TL;DR.
export function todoItems(info) {
  if (info?.todos?.length) return info.todos.map((t) => ({ text: t.text, done: t.status === "completed", active: t.status === "in_progress" }));
  const sub = info?.tldr?.subtasks;
  if (!sub) return [];
  return sub.split("\n").map((l) => l.replace(/^\s*[-*]\s*/, "").trim()).filter(Boolean).map((l) => ({
    text: plain(l),
    done: /\b(done|gotowe|zrobione)\b/i.test(l),
    active: /\b(in progress|w toku)\b/i.test(l),
  }));
}

// "workstation (this computer)" or "box" with the herdr machine name when it differs from the hostname.
export function hostLine(host, machine) {
  if (!machine) return host ? `${host} (this computer)` : "this computer";
  if (!host || host === machine) return machine;
  return `${host} (herdr: ${machine})`;
}

// Names the launcher gives new agent tabs ("claude:ai-tax", "claude · AI TAX"): automatic,
// though Herdr counts them as named.
const LAUNCHER_NAME = /^(claude|codex|agy|antigravity)(:| · )\S/;

// The name to give a tab for its session's title, or null to leave it: no title yet, the
// same name already, or a name someone else set (`ours`: tab id -> the name this mod set).
export function tabName(tab, title, ours) {
  const name = clip(title, 40);
  if (!name || name === tab.name) return null;
  return !tab.named || tab.name === ours[tab.id] || LAUNCHER_NAME.test(tab.name) ? name : null;
}

// Every text size of the panel from one number, the body text (px at zoom 1), and the label column's width.
export function textSizes(body) {
  const n = Number(body) > 0 ? Number(body) : 14;
  return { body: n, small: n - 1.5, title: n + 2, label: Math.round(n * 5.5) };
}

// Reference sections start collapsed; a section the person opened or closed keeps that.
const SHUT_AT_FIRST = ["account", "id"];
export function isShut(closed, id) {
  return closed?.[id] ?? SHUT_AT_FIRST.includes(id);
}

const LEVELS = { 1: "Must", 2: "Should", 3: "Active, not today", 4: "Unrelated" };
const SOURCES = { auto: "rated by model", manual: "set by you", tier: "from project tier" };

// The priority line for a terminal's labels (`prio`, `prio.src`, `prio.reason`, `cel`: the quarterly goal).
export function prioView(labels) {
  const level = Number(labels?.prio);
  if (!LEVELS[level]) return { level: null, title: "P–", note: "not rated yet", reason: "" };
  const src = labels["prio.src"];
  // The stored reason explains the model's rating, not one set by hand.
  const reason = src === "manual" ? labels["prio.why"] : labels["prio.reason"];
  return {
    level,
    title: `P${level} ${LEVELS[level]}`,
    note: [labels.cel && `goal ${labels.cel}`, SOURCES[src]].filter(Boolean).join(" · "),
    reason: reason || "",
  };
}
