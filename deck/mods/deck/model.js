// Pure helpers of the deck: no Herdr imports, so `node --test` runs them.
// plain, clipSentences, lastAssistantText, screenText, repoOf, ago and dayISO are copies of feed's
// model.js (mods cannot import from each other): change one, copy it to the other.
// ask() follows extract() of flow-herdr-watch's watch.py (claude-arsenal), so both read the TL;DR alike.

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

// The local day as YYYY-MM-DD, plus an offset in days: the format of the triage.* labels, which compare as strings.
export function dayISO(ms, plus = 0) {
  const d = new Date(ms);
  d.setDate(d.getDate() + plus);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const FIELD = /^(\s*)(?:[-*]\s+)?\*\*([^*]+?):?\*\*:?\s*(.*)$/;
// An option is a bulleted, bold or "a)" letter: "- a …", "- **b** …", "c) …", "**d** …".
const OPTION = /^\s*(?:[-*]\s+\**([a-e])\**|\**([a-e])\**\)|\*\*([a-e])\*\*)[\s:.)]+\s*(.*)$/;
const NOTHING = /^\W*(nic|brak|none)(\W|$)/i;

// Text of a field: the rest of its line plus the lines that follow, up to a blank line, a rule
// or the next field at the same depth.
function block(lines, i, indent, rest) {
  const parts = rest ? [rest] : [];
  for (const line of lines.slice(i + 1)) {
    const m = FIELD.exec(line);
    if (!line.trim() || line.trim() === "---" || (m && m[1].length <= indent && !OPTION.test(line))) break;
    parts.push(line);
  }
  return parts;
}

// `Czeka (Ty)`, `Rekomendacje` (letters a-e, one marked "(polecane)") and `Stan` of the TL;DR the
// agent ends its reply with. czeka is null when missing or "nic".
export function ask(text) {
  const lines = String(text ?? "").split("\n");
  const found = {};
  lines.forEach((line, i) => {
    const m = FIELD.exec(line);
    if (!m) return;
    const name = m[2].trim().toLowerCase();
    for (const [key, prefix] of [["czeka", "czeka (ty)"], ["rek", "rekomendacje"], ["stan", "stan"]]) {
      if (name.startsWith(prefix)) found[key] = block(lines, i, m[1].length, m[3].trim());
    }
  });
  const flat = (parts = []) => parts.map((p) => p.replace(/^\s*[-*]\s+/, "")).join(" ").replace(/\s+/g, " ").trim();
  let czeka = flat(found.czeka) || null;
  if (czeka && NOTHING.test(czeka)) czeka = null;
  const options = [];
  // Letters in order only (a, then b…): a line that merely starts with "a " or "e.g." is text.
  for (const part of found.rek ?? []) {
    const m = OPTION.exec(part);
    const letter = m && (m[1] ?? m[2] ?? m[3]);
    if (!m || letter !== "abcde"[options.length]) continue;
    // "(polecane)", also with extras: "(polecane, ~5 min):".
    const marked = /\(\s*polecane\b/i.test(m[4]);
    const text = m[4].replace(/\s*\(\s*polecane\b[^)]*\)\s*:?\s*/i, " ").replace(/\*\*/g, "").trim();
    options.push({ letter, text, recommended: marked });
  }
  return { czeka, options, stan: flat(found.stan) || null };
}

// The text in a Claude Code / Codex input box, or null when it is empty or a placeholder
// (inventory.py's draft(), same rule).
export function draftOf(screen) {
  const lines = String(screen ?? "").split("\n").slice(-12).reverse();
  for (const line of lines) {
    const m = /^[\s│]*[❯›>]\s?(.*?)[\s│]*$/.exec(line);
    if (!m) continue;
    const t = m[1].trim();
    return !t || t.startsWith("Ask Codex") || /^Try "[^"]*"$/.test(t) ? null : t;
  }
  return null;
}

// What a session wants from you, most urgent first; working sessions want nothing.
export const NEEDS = ["blocked", "decision", "draft", "review"];
export const NEED_LABEL = { blocked: "needs you", decision: "decision", draft: "unsent draft", review: "finished", working: "working" };

export function needOf(r) {
  if (r.status === "blocked") return "blocked";
  if (r.status === "working") return "working";
  if (r.draft) return "draft";
  if (r.czeka) return "decision";
  return "review";
}

// A tier label ("1", "T1", 1) as 1..3, else null.
export function tierOf(v) {
  const n = Number(String(v ?? "").replace(/^T/i, ""));
  return n >= 1 && n <= 9 && String(v ?? "").trim() !== "" ? n : null;
}

// Whether a row is in today's deck: not working, not done today, not snoozed past today.
export function eligible(r, today) {
  return needOf(r) !== "working" && r.done !== today && !(r.snooze && r.snooze > today);
}

// The deck's order: what it needs (blocked, decision, draft, finished), project tier (T1 first,
// unknown last), priority (P1 first, unrated last), then the longest wait first.
export function rank(rows, today) {
  const k = (r) => [NEEDS.indexOf(needOf(r)), tierOf(r.tier) ?? 9, r.prio ?? 9, r.since || Infinity];
  return rows
    .filter((r) => eligible(r, today))
    .sort((a, b) => {
      const x = k(a), y = k(b);
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
      return 0;
    });
}

// One line: why this card is where it is.
export function reason(r, now) {
  const parts = [NEED_LABEL[needOf(r)]];
  const t = tierOf(r.tier);
  if (t) parts.push(r.cel ? `T${t} · ${r.cel}` : `T${t}`);
  if (r.prio) parts.push(`P${r.prio}`);
  const w = ago(r.since, now);
  if (w) parts.push(`waiting since ${w.replace(/ ago$/, "")}`);
  return parts.join(" · ");
}

// A frozen queue for one pass: what was there stays in place; a newcomer that needs you
// (blocked or decision) goes right after the card on screen, the rest at the end.
export function merge(queue, pos, ranked) {
  const have = new Set(queue);
  const urgent = [], later = [];
  for (const r of ranked) {
    if (have.has(r.address)) continue;
    (["blocked", "decision"].includes(needOf(r)) ? urgent : later).push(r.address);
  }
  const at = Math.min(queue.length, pos + 1);
  return { queue: [...queue.slice(0, at), ...urgent, ...queue.slice(at), ...later], added: urgent.length + later.length };
}

// Answers that need a second press: they push, deploy, delete, pay or touch secrets.
const RISKY = /\b(push|force|deploy|prod|release|publish|delete|remove|drop|rm\b|reset --hard|migrat|payment|płatn|zapła|pay\b|secret|sekret|token|merge|usu[nń]|wdr[oó]|kasuj|wypchn|overwrite|kill)/i;
export function risky(text) {
  return RISKY.test(String(text ?? ""));
}

// A finished gesture as one move: "next" (up), "prev" (down), "left" or "right", or null when it
// is too short. dx, dy are how far the content would move (negative y = fingers up, as in feed).
export function swipeOf(dx, dy, min = 90) {
  const [ax, ay] = [Math.abs(dx), Math.abs(dy)];
  if (Math.max(ax, ay) < min) return null;
  if (ax > ay * 1.3) return dx < 0 ? "left" : "right";
  if (ay > ax * 1.3) return dy < 0 ? "next" : "prev";
  return null;
}

// The scroll-gesture state machine: (state, event, now) -> { state, move }. A mouse wheel reports
// lines: one notch is one card. A trackpad reports pixels: one gesture is the events until a pause
// of over `pause` ms; it fires once, past `min` px on its dominant axis; then its momentum is
// ignored for `cool` ms. state = { g: { dx, dy, t, fired } | null, cool, lines }. The trackpad's x
// is negated: the app reports the opposite sign of the finger on x (tested on the real device), so a
// left swipe is "left" here as it is for a drag.
export function wheelStep(state, e, now, { min = 110, pause = 250, cool = 450 } = {}) {
  const s = { g: state?.g ? { ...state.g } : null, cool: state?.cool ?? 0, lines: state?.lines ?? 0 };
  if (e.delta_lines) {
    s.lines += e.delta_lines.y;
    if (Math.abs(s.lines) < 1) return { state: s, move: null };
    const move = s.lines < 0 ? "next" : "prev";
    s.lines = 0;
    return { state: s, move };
  }
  if (now < s.cool) return { state: s, move: null };
  if (e.touch_phase === "started" || !s.g || now - s.g.t > pause) s.g = { dx: 0, dy: 0, t: now, fired: false };
  s.g.t = now;
  s.g.dx -= e.delta?.x ?? 0;
  s.g.dy += e.delta?.y ?? 0;
  let move = null;
  if (!s.g.fired) {
    move = swipeOf(s.g.dx, s.g.dy, min);
    if (move) (s.g.fired = true), (s.cool = now + cool);
  }
  if (e.touch_phase === "ended" && !s.g.fired) s.g = null;
  return { state: s, move };
}
