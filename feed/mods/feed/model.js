// Pure helpers of the feed: no Herdr imports, so `node --test` runs them.

// Markdown out, one line per sentence-ish, whitespace collapsed.
export function plain(text) {
  return String(text ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .split("\n")
    .map((l) => l.replace(/^\s{0,3}(#{1,6}|[-*+>]|\d+[.)])\s+/, "").replace(/\*+|`+|~~|__/g, "").trim())
    .filter(Boolean)
    .map((l) => (/[.!?…:;]$/.test(l) ? l : `${l}.`))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

// The last n sentences, at most max characters (the end is kept: it is where the question is).
export function clipSentences(text, n = 3, max = 320) {
  const s = plain(text);
  const parts = s.split(/(?<=[.!?…])\s+(?=[\p{Lu}\p{N}"'(\[])/u);
  let out = parts.slice(-n).join(" ");
  if (out.length > max) {
    out = out.slice(-(max - 1));
    const sp = out.indexOf(" ");
    out = `…${sp > 0 && sp < 24 ? out.slice(sp + 1) : out}`;
  }
  return out;
}

// The last assistant message with text in the tail of a Claude Code transcript (jsonl).
export function lastAssistantText(tail) {
  const lines = String(tail ?? "").split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"assistant"')) continue;
    let o;
    try { o = JSON.parse(lines[i]); } catch { continue; }
    if (o?.type !== "assistant") continue;
    const c = o.message?.content;
    const text = typeof c === "string" ? c : (c ?? []).filter((p) => p?.type === "text").map((p) => p.text).join("\n");
    if (text.trim()) return text;
  }
  return "";
}

// What is left of a terminal's last lines without frames, prompts and blanks.
export function screenText(raw) {
  return String(raw ?? "")
    .split("\n")
    .map((l) => l.replace(/^[\s│┃|]+|[\s│┃|]+$/g, ""))
    .filter((l) => l && !/^[\s─-▟]*$/.test(l) && !/^[❯>›$%#]/.test(l) && !/\? for shortcuts|bypass permissions|esc to interrupt/.test(l))
    .slice(-8)
    .join("\n");
}

// Repo name from `git rev-parse --path-format=absolute --git-common-dir`: the folder holding .git,
// so a worktree groups with its repo. Without a git dir: the folder's own name.
export function repoOf(commonDir, cwd = "") {
  const base = (p) => p.replace(/\/+$/, "").split("/").pop();
  const dir = (commonDir ?? "").trim().replace(/\/+$/, "");
  if (dir) return base(dir.slice(0, dir.lastIndexOf("/"))) || base(dir);
  return base(cwd) || "?";
}

export function ago(ms, now) {
  if (!ms) return "";
  const m = Math.floor((now - ms) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

export const STATUS = { blocked: "needs you", working: "working", done: "done", idle: "idle" };

// by "prio": P1 first, unrated last; by "recent": newest reply first. Ties: newest first.
export function order(rows, by) {
  return [...rows].sort((a, b) => (by === "prio" ? (a.prio ?? 9) - (b.prio ?? 9) : 0) || (b.since ?? 0) - (a.since ?? 0));
}

// The local day as YYYY-MM-DD, plus an offset in days: the format of the triage.* labels, which compare as strings.
export function dayISO(ms, plus = 0) {
  const d = new Date(ms);
  d.setDate(d.getDate() + plus);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// The page's order: needs you, then P1..P4 (unrated last), then newest reply; done today and snoozed past today are hidden.
export function triage(rows, today) {
  const rank = (r) => (r.status === "blocked" ? 0 : 1);
  return rows
    .filter((r) => r.done !== today && !(r.snooze && r.snooze > today))
    .sort((a, b) => rank(a) - rank(b) || (a.prio ?? 9) - (b.prio ?? 9) || (b.since ?? 0) - (a.since ?? 0));
}

// The focus prompt's words a row can mention: 4+ letters, lowercase, without filler.
const FILLER = new Set(["dziś", "dzisiaj", "teraz", "tylko", "oraz", "today", "only", "with"]);
export function focusWords(text) {
  return [...new Set(text.toLowerCase().match(/[\p{L}\p{N}#-]{4,}/gu) ?? [])].filter((w) => !FILLER.has(w));
}

// Whether a row mentions a focus word in its name, repo, branch, space or latest report.
export function focusHit(r, words) {
  const hay = [r.name, r.repo, r.branch, r.space, r.text].filter(Boolean).join(" ").toLowerCase();
  return words.some((w) => hay.includes(w));
}

// Rows already in order -> [{ repo, rows }], groups ordered by their best (first) row.
export function groups(rows) {
  const m = new Map();
  for (const r of rows) {
    if (!m.has(r.repo)) m.set(r.repo, []);
    m.get(r.repo).push(r);
  }
  return [...m].map(([repo, rs]) => ({ repo, rows: rs }));
}

export function matches(r, filter) {
  const f = (filter ?? "").trim().toLowerCase();
  return !f || [r.repo, r.space, r.tab, r.branch, r.text, r.short].join(" ").toLowerCase().includes(f);
}

// Where the chosen agent (by address) is in the list; gone: the row nearest to where it was.
export function indexOf(rows, address, was = 0) {
  const i = rows.findIndex((r) => r.address === address);
  return i >= 0 ? i : Math.max(0, Math.min(was, rows.length - 1));
}
