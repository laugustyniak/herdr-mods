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
  return clipStart(parts.slice(-n).join(" "), max);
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

// OpenCode's token count as it ends a status bar: at the line's start, after a column gap or a "·",
// with at most the cache share and the key hint behind it. A sentence with numbers is not one.
const TOKENS = /(?:^|\s{2,}|·\s*)\d+(?:\.\d+)?[KM] \((\d{1,3})%\)(?:\s*·\s*[\d.]+% cache)?(?:\s{2,}ctrl\+p commands)?$/;

// Status bars of agents' screens (Claude Code, OpenCode): model and speed, context, cache and cost.
const BARS = [
  /^[^\p{L}]*Build( auto)? · .*(Claude|GPT|Gemini|tok\/s)/u,
  /·\s*\d+(\.\d+)? tok\/s\W*$/,
  TOKENS,
  /·\s*[\d.]+% cache$/,
  /(^|\s{2,}|·\s*)ctrl\+p commands$/,
  /[✓○]\s+Server\s+[✓○]\s+UI\b/,
  /\bctx [\d ]+\/ [\d ]+ tok\b|\bctx ~?[\d ]+…/,
  /^S \d+(·\d+h)?\s+A \d+\s+M \d+/,
  /^\S+ @\S+ .*(MERGE-ONLY|\bno PR$|PR…$)/,
];

// A screen line without its frame and block art.
const bare = (line) => line.replace(/[▀-▟]+/g, "").replace(/^[\s│┃|]+|[\s│┃|]+$/g, "");

// How full the agent's context is, in percent, from the status bar at the bottom of its screen:
// "ctx 276 078 / 500 000 tok" or "339.6K (79%)". Null when it says neither.
export function contextOf(raw) {
  const lines = String(raw ?? "").trimEnd().split("\n").slice(-10).map(bare);
  const tail = lines.join("\n");
  const [, used, max] = /\bctx ([\d ]+?) \/ ([\d ]+?) tok\b/.exec(tail) ?? [];
  const percent = max ? (100 * Number(used.replaceAll(" ", ""))) / Number(max.replaceAll(" ", "")) : Number(lines.map((l) => TOKENS.exec(l)?.[1]).find(Boolean) ?? NaN);
  return Number.isFinite(percent) ? Math.min(100, Math.round(percent)) : null;
}

// What is left of a terminal's last lines without frames, prompts, status bars and blanks.
export function screenText(raw) {
  return String(raw ?? "")
    .split("\n")
    .map(bare)
    .filter((l) => l && !/^[\s─-▟]*$/.test(l) && !/^[❯>›$%#]/.test(l) && !/\? for shortcuts|bypass permissions|esc to interrupt/.test(l) && !BARS.some((bar) => bar.test(l)))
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

// `git rev-parse --path-format=absolute --git-common-dir --git-dir --show-toplevel` -> the repo, and
// the folder of the linked worktree (its git dir is not the common one), null in the main checkout.
export function placeOf(out, cwd = "") {
  const [common = "", own = "", top = ""] = String(out ?? "").split("\n").map((l) => l.trim());
  return { repo: repoOf(common, cwd), tree: top && own !== common ? repoOf("", top) : null };
}

// At most max characters, cut in the middle: a path's start and its folder both stay.
export function midCut(text, max) {
  if (text.length <= max) return text;
  const tail = Math.floor((max - 1) / 2);
  return `${text.slice(0, max - 1 - tail)}…${text.slice(text.length - tail)}`;
}

// A home folder of any machine as ~.
export const tilde = (path) => path.replace(/^(\/(home|Users)\/[^/]+|\/root)(?=\/|$)/, "~");

// The same value picks the same entry, on every run (FNV-1a, then stirred: the palette is small).
export function pick(palette, value) {
  let h = 0x811c9dc5;
  for (const c of String(value)) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return palette[((h ^ (h >>> 16)) >>> 0) % palette.length];
}

const rgb = (c) => /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(c ?? "")?.slice(1).map((x) => parseInt(x, 16));
const hex = (channels) => `#${channels.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

// Between two "#rrggbb" colours, `t` of the way from a to b: a surface, or a hue a theme has no slot for.
export function mix(a, b, t = 0.5) {
  const [x, y] = [rgb(a), rgb(b)];
  return x && y ? hex(x.map((v, i) => v + (y[i] - v) * t)) : a;
}

const luminance = (c) => rgb(c).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);

// The WCAG contrast ratio of two "#rrggbb" colours, 1..21.
export function contrast(a, b) {
  const [lo, hi] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (hi + 0.05) / (lo + 0.05);
}

// The colour, moved towards `toward` only as far as it takes to read at `min`:1 on bg.
export function readable(color, bg, toward, min = 4.5) {
  if (![color, bg, toward].every(rgb)) return color;
  let out = color;
  for (let t = 0.05; t <= 1.001 && contrast(out, bg) < min; t += 0.05) out = mix(color, toward, t);
  return out;
}

// A rated card's colours from its P pill's: the outline at 3:1 (a line, not text), the name text
// tinted towards it and still readable.
export function prioLook(color, surface, fg) {
  return { edge: readable(color, surface, fg, 3), name: readable(mix(fg, color, 0.35), surface, fg) };
}

// A card's border. Thick is the selection or a mark, thin the priority (edge; none when unrated):
// the accent is the hue of a P pill in some themes, so the width has to tell them apart.
export function cardBorder({ on, marked, edge, accent, half, surface, open = false }) {
  // The session open in the window: the thickest border, over the choice and the marks.
  if (open) return { width: 3, color: accent };
  if (on) return { width: 2, color: accent };
  if (marked) return { width: 2, color: half };
  return { width: 1, color: edge ?? surface };
}

// [under an hour, under a day, older or unknown]: the time of a reply fades with its age.
export function freshColor(since, now, [fresh, today, old]) {
  const age = since ? now - since : Infinity;
  return age < 3600000 ? fresh : age < 86400000 ? today : old;
}

// The hue of a "#rrggbb" colour in degrees (0 for a grey), null for anything else.
export function hueOf(color) {
  if (!rgb(color)) return null;
  const [r, g, b] = rgb(color).map((v) => v / 255);
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  return !d ? 0 : 60 * (max === r ? (g - b) / d + 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) % 360;
}

const hsl = (h, s, l) => hex([0, 8, 4].map((n) => {
  const k = (n + h / 30) % 12;
  return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
}));

// A plain colour of a hue, for shades() to make readable.
export const fromHue = (h) => hsl(h, 0.6, 0.7);

// n hues one after another, each as far round the circle as it can get from the taken ones.
export function farHues(taken, n) {
  const all = taken.filter((h) => h !== null);
  const room = (h) => Math.min(360, ...all.map((t) => Math.min(Math.abs(h - t), 360 - Math.abs(h - t))));
  return Array.from({ length: n }, () => {
    let best = 0;
    for (let h = 1; h < 360; h++) if (room(h) > room(best)) best = h;
    all.push(best);
    return best;
  });
}

// Three shades of one colour's hue, lighter on a dark background (darker on a light one), all at
// least 4.5:1 against it. Saturation has a floor, so pastel themes keep the hues apart (0: none).
export function shades(base, bg, floor = 0.6) {
  if (![base, bg].every((c) => /^#[0-9a-f]{6}$/i.test(c ?? ""))) return [base];
  const [r, g, b] = rgb(base).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  const s = Math.max(floor, d ? d / (1 - Math.abs(2 * l - 1)) : 0);
  const h = hueOf(base);
  const at = (light) => hsl(h, s, light);
  const way = luminance(bg) < 0.18 ? 1 : -1;
  // Short of the pale end, where hues look alike, but never where it cannot be read.
  let start = way > 0 ? Math.min(l - 0.12, 0.6) : Math.max(l + 0.12, 0.4);
  while (contrast(at(start), bg) < 4.5 && start > 0.02 && start < 0.98) start += 0.01 * way;
  return [0, 1, 2].map((i) => at(start + i * 0.0675 * way));
}

// The branch, and in a linked worktree its folder ("wt"), said once when the folder is the branch.
export function branchLabel(branch, tree) {
  if (!tree) return branch ?? "";
  if (tree === branch?.replaceAll("/", "-")) return `wt ${branch}`;
  return [`wt ${tree}`, branch].filter(Boolean).join(" · ");
}

// Where a session is, without saying a repo twice when the space is named after it.
export function spaceLine({ repo, space, tab }) {
  return { repo: String(repo).toLowerCase() === String(space).toLowerCase() ? null : repo, place: [space, tab].filter(Boolean).join(" / ") };
}

// At most max characters from the end of a report, cut at a word.
export function clipStart(text, max) {
  if (text.length <= max) return text;
  const out = text.slice(-(max - 1));
  const sp = out.indexOf(" ");
  return `…${sp >= 0 && sp < 24 ? out.slice(sp + 1) : out}`;
}

export const REPORT_LINES = 3;

// About how many characters of the report fit on a line of a panel `width` px wide: the paddings,
// borders and indent take 83 px, a 13px letter a little under 6.3.
export const charsPerLine = (width) => Math.max(30, Math.floor((width - 83) / 6.3));

// The persona's suggestion under the next line: its pick among the reply's options (outlined) and
// why, or that the answer is yours. Null when there is nothing to choose.
export function suggestionOf({ pick = "", persona = "", why = "", human = "" }) {
  if (human === "1") return { pick, line: "you decide" };
  return pick ? { pick, line: [persona, why].filter(Boolean).join(": ") } : null;
}

// How far "decide now" is, from the label herdr-decide --answer keeps ("<phase> <unix seconds> <text>"):
// { running, line }, or null. A sent one goes after half a minute; the reason nothing was sent stays ten,
// or until the session's state changes (since). One running for longer than it can has died.
const ANSWER = {
  writing: ["writing the answer…", 200], sending: ["sending", 200], sent: ["sent", 30], failed: ["not sent", 600],
};
export function answerOf(label, since, now) {
  const [, phase, at, text] = /^(\w+) (\d+) ?(.*)$/s.exec(String(label ?? "")) ?? [];
  const [word, lasts] = ANSWER[phase] ?? [];
  if (!word || now / 1000 - at > lasts || (phase === "failed" && since > (Number(at) + 1) * 1000)) return null;
  return { running: phase === "writing" || phase === "sending", line: `⚡ ${[word, text.trim()].filter(Boolean).join(": ")}` };
}

// The decide: token a row answers to. "auto" only when the labels say the pick needs no human.
export function decideOf({ pick = "", human = "" }) {
  return human === "1" ? "human" : pick && human === "0" ? "auto" : "";
}

// What a tile says under where it is. The next line (label `next`) leads; the report and the
// priority reason follow on the chosen tile and in comfortable density, and a compact tile without
// a next line shows one line of the report. `text` null: no report at all. Note and reason are the
// page's (the popup says the chosen row's reason in its footer). `wrap`: lines the next line takes.
export function tileParts(r, { compact, on = false, page = false }) {
  const { next = "", text = "", note = "", reason = "", ctx = null, answer = null } = r;
  const long = !compact || on;
  return {
    next, wrap: on ? 2 : 1,
    answer,
    suggest: answer ? null : suggestionOf(r),
    text: long ? (text || !next ? text : null) : next ? null : text,
    lines: long ? REPORT_LINES : 1,
    note: page ? note : "",
    reason: long && page ? reason : "",
    ctx,
  };
}

// Lines the next line takes, at most `wrap`. With slack: a sentence near the estimate may wrap, and
// its height is fixed, so the end would be cut without a sign.
export const nextLines = (next, wrap, perLine) => Math.min(wrap, Math.max(1, Math.ceil(next.length / Math.max(1, perLine - 12))));

// About how tall a card is: its border and padding (22), the name (23), the two lines of where it
// is (39), then the next line, the suggestion (or what "decide now" is doing in its place), the report, the note and the reason where shown, 5 px
// between each.
export function rowHeight({ next = "", wrap = 1, suggest = null, answer = null, text = "", note = "", reason = "", ctx = null }, perLine, reportLines = REPORT_LINES) {
  const lines = (s, max = Infinity) => Math.min(max, Math.max(1, Math.ceil(s.length / perLine)));
  return 22 + 23 + 39 + 5 + (next ? 5 + nextLines(next, wrap, perLine) * 19.5 : 0) + (suggest || answer ? 5 + 20 : 0) + (text == null ? 0 : 5 + lines(text, reportLines) * 19.5)
    + (note ? 5 + lines(note) * 20 : 0) + (reason ? 5 + 19 : 0) + (ctx == null ? 0 : 7);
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

// Status order of the "status" sort and grouping: what waits for you first.
const RANK = { blocked: 0, done: 1, idle: 2, working: 3 };
const byPrio = (a, b) => (a.prio ?? 9) - (b.prio ?? 9);
const need = (r) => (r.status === "blocked" ? 0 : 1);
// Each sort's first word; ties go newest reply first.
const SORTS = {
  triage: (a, b) => need(a) - need(b) || byPrio(a, b),
  prio: byPrio,
  recent: () => 0,
  oldest: (a, b) => (a.since || Infinity) - (b.since || Infinity) || 0,
  status: (a, b) => (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9) || byPrio(a, b),
};

export function order(rows, by) {
  return [...rows].sort((a, b) => SORTS[by](a, b) || (b.since ?? 0) - (a.since ?? 0));
}

// The local day as YYYY-MM-DD, plus an offset in days: the format of the triage.* labels, which compare as strings.
export function dayISO(ms, plus = 0) {
  const d = new Date(ms);
  d.setDate(d.getDate() + plus);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// A local time as the triage.snooze label keeps it: YYYY-MM-DDTHH:MM, comparable as a string.
export function stampISO(ms) {
  const d = new Date(ms);
  return `${dayISO(ms)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

// The moment a snooze label ends, in ms, or null. A date alone (the older label) ends as its day starts.
export function wakeAt(label) {
  const [, y, mo, d, h = 0, mi = 0] = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?$/.exec(String(label ?? "")) ?? [];
  return y ? new Date(y, mo - 1, d, h, mi).getTime() : null;
}

export const isSnoozed = (r, now) => (wakeAt(r.snooze) ?? -Infinity) > now;

// A timed snooze that is over: the row comes back, once (waking clears the label). A date-only
// one is from before the picker and just ends, without a reminder.
export const wakeDue = (r, now) => String(r.snooze ?? "").includes("T") && !isSnoozed(r, now);

// What the snooze picker takes, lowercase: 1 / 3 (hours), e (18:00, after it tomorrow 9:00),
// t (tomorrow 9:00), w (Monday 9:00), m (a week), a span (2h, 45m, 3d, 1w), a weekday (pn, śr, fri:
// the next one, 9:00), a clock time (today, else tomorrow), a date (9:00) or 0 / teraz (now). The
// moment, or null.
const WEEKDAYS = { nd: 0, nie: 0, ndz: 0, sun: 0, pn: 1, pon: 1, mon: 1, wt: 2, wto: 2, tue: 2, sr: 3, "śr": 3, wed: 3,
  cz: 4, czw: 4, thu: 4, pt: 5, pia: 5, "pią": 5, fri: 5, sb: 6, so: 6, sob: 6, sat: 6 };
export function snoozeUntil(text, now) {
  const w = String(text ?? "").trim().toLowerCase();
  // Now: back at once (the picker's way to end a snooze early).
  if (w === "0" || w === "teraz" || w === "now") return now;
  const day = (plus, h = 9, mi = 0) => {
    const d = new Date(now);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + plus, h, mi).getTime();
  };
  const weekday = (n) => day(((n - new Date(now).getDay() + 6) % 7) + 1);
  const [, n, unit = "h"] = /^(\d+)\s*([mhdw])?$/.exec(w) ?? [];
  if (n) return Number(n) > 0 ? now + n * UNIT[unit] : null;
  if (w === "e") return day(0, 18) > now ? day(0, 18) : day(1);
  if (w === "t") return day(1);
  if (w === "w") return weekday(1);
  if (w === "m") return now + UNIT.w;
  if (w in WEEKDAYS) return weekday(WEEKDAYS[w]);
  const [, h, mi] = /^(\d{1,2}):(\d\d)$/.exec(w) ?? [];
  if (h) return h < 24 && mi < 60 ? (day(0, +h, +mi) > now ? day(0, +h, +mi) : day(1, +h, +mi)) : null;
  const date = /^\d{4}-\d\d-\d\d$/.test(w) ? wakeAt(w) + 9 * UNIT.h : null;
  return date > now ? date : null;
}

// When a snoozed row comes back, short: the time today, else day.month and time.
export function wakeText(ms, now) {
  const [day, time] = stampISO(ms).split("T");
  return day === dayISO(now) ? time : `${day.slice(8)}.${day.slice(5, 7)} ${time}`;
}

// What the page shows: not done today, not snoozed (a date-only snooze: past today). now defaults to
// the start of today, which a date-only label compares with as before.
export function live(rows, today, now = wakeAt(today)) {
  return rows.filter((r) => r.done !== today && !isSnoozed(r, now));
}

// The page's rows: the live ones, or with st:snoozed only the snoozed ones.
export function visible(rows, filter, now) {
  return parseQuery(filter).snoozed ? rows.filter((r) => isSnoozed(r, now)) : live(rows, dayISO(now), now);
}

// The page's order: needs you, then P1..P4 (unrated last), then newest reply.
export function triage(rows, today) {
  return order(live(rows, today), "triage");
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

// What the tile says from the session's labels, as flat strings: `next` (herdr-prio), one sentence
// on what it needs; decide.* (herdr-decide), the persona's choice among the reply's options.
export function adviceOf(labels) {
  const at = (key) => String(labels?.[key] ?? "").replace(/\s+/g, " ").trim();
  return {
    next: at("next"),
    pick: /^[abc]$/.test(at("decide.pick")) ? at("decide.pick") : "",
    persona: at("decide.persona"),
    why: at("decide.reason"),
    human: at("decide.human"),
    // The persona's file the pick followed (herdr-decide), ~ for home.
    src: at("decide.src"),
  };
}

// A tier label ("1", "T1", 1) as 1..9, else null (as in deck).
export function tierOf(v) {
  const n = Number(String(v ?? "").replace(/^T/i, ""));
  return n >= 1 && n <= 9 && String(v ?? "").trim() !== "" ? n : null;
}

const TYPES = "(?:feat|fix|chore|docs|refactor|test)";

// The first issue or PR a row refers to, as "repo #n": a GitHub URL (its repo), "#n", or a branch
// name like feat/12-x, looked for in the branch, tab and short name; in the report only a URL,
// its other numbers are about other things. Null without one.
export function issueOf(r) {
  for (const field of ["branch", "tab", "short", "text"]) {
    const s = String(r[field] ?? "");
    const url = /github\.com\/[^/\s]+\/([\w.-]+)\/(?:issues|pull)\/(\d+)/.exec(s);
    if (url) return `${url[1]} #${url[2]}`;
    if (field === "text") continue;
    const n = /(?<![\w&#])#(\d{1,5})(?![\w-])/.exec(s)?.[1] ?? new RegExp(`(?<![\\w-])${TYPES}[/-](\\d{1,5})(?!\\w)`).exec(s)?.[1];
    if (n) return `${r.repo} #${n}`;
  }
  return null;
}

const GROUP = {
  worktree: (r) => (r.tree ? `${r.repo}/${r.tree}` : r.repo),
  issue: (r) => issueOf(r) ?? "no issue",
  topic: (r) => r.topic || "no topic",
  repo: (r) => r.repo,
  space: (r) => r.space,
  priority: (r) => (r.prio == null ? "unrated" : `P${r.prio}`),
  status: (r) => STATUS[r.status] ?? r.status,
  none: () => "",
};

// Rows already in order -> [{ repo, rows }], `repo` being the group's heading whatever it groups by.
// Priorities and statuses are ordered by their own rank, the other groups by their best (first) row.
export function groups(rows, by = "repo") {
  const ranked = by === "priority" ? order(rows, "prio") : by === "status" ? order(rows, "status") : rows;
  const m = new Map(ranked.map((r) => [GROUP[by](r), []]));
  for (const r of rows) m.get(GROUP[by](r)).push(r);
  return [...m].map(([repo, rs]) => ({ repo, rows: rs }));
}

// Working sessions need nothing from you, so where the status decides, they start folded into one line.
const startsFolded = (by, key) => (by === "none" || by === "status") && key === "working";

// The groups with their folded state (folds: "grouping:group" -> folded, as set by hand). The flat
// list has the working ones as a group of their own, on top. Under a filter nothing starts folded
// (what was searched for is shown); a fold set by hand holds. A folded group keeps the chosen
// session (`selected`, an address) in sight: a change of status must not move the choice, and the
// keys, to another one. Whoever folds by hand drops the choice first.
export function sections(rows, by, { folds = new Map(), filtered = false, selected = null } = {}) {
  const folded = (key) => folds.get(`${by}:${key}`) ?? (!filtered && startsFolded(by, key));
  const kept = (list) => list.filter((r) => r.address === selected);
  if (by !== "none") return groups(rows, by).map((g) => ({ ...g, folded: folded(g.repo), kept: kept(g.rows) }));
  const working = rows.filter((r) => r.status === "working");
  if (filtered || !working.length) return [{ repo: "", rows, folded: false }];
  const rest = rows.filter((r) => r.status !== "working");
  const shut = folded("working");
  return [{ repo: "working", rows: working, folded: shut, kept: kept(working) }, ...(rest.length ? [{ repo: shut ? "" : "other", rows: rest, folded: false }] : [])];
}

// Each card's place in the list as drawn (#N): groups in order, folded rows counted. Map address -> n.
export function ranks(list) {
  return new Map(list.flatMap((g) => g.rows).map((r, i) => [r.address, i + 1]));
}

// Rows back from a snooze (label triage.woke) as a group of their own on top of any grouping, until
// opened or settled. Folds by hand like any group.
export const WOKEN = "⏰ wróciły";
export function pinWoken(rows, by, opts = {}) {
  const woken = rows.filter((r) => r.woke);
  const list = sections(rows.filter((r) => !r.woke), by, opts);
  if (!woken.length) return list;
  const folded = opts.folds?.get(`${by}:${WOKEN}`) ?? false;
  return [{ repo: WOKEN, rows: woken, folded, kept: woken.filter((r) => r.address === opts.selected) }, ...list.filter((g) => g.rows.length)];
}

// The fold key: opens every folded group, else folds the chosen row's (flat list: the working one).
export function foldKey(folds, list, by, chosen) {
  const out = new Map(folds);
  const shut = list.filter((g) => g.folded);
  for (const g of shut) out.set(`${by}:${g.repo}`, false);
  if (!shut.length) {
    const g = by === "none" ? list.find((g) => g.repo === "working") : list.find((g) => g.rows.includes(chosen));
    if (g) out.set(`${by}:${g.repo}`, true);
  }
  return out;
}

export const HIGHLIGHT_MS = 3000;

// Records each agent's status in `seen` (address -> { status, at }); true when one changed since
// last looked. The first sight of an agent is no change.
export function noteStatus(seen, agents, now) {
  let any = false;
  for (const { address, status } of agents) {
    const was = seen.get(address);
    if (was?.status === status) continue;
    seen.set(address, { status, at: was ? now : 0 });
    any ||= Boolean(was);
  }
  return any;
}

// Which agents a round reads in full. `reads` (address -> { sig, changed, at }) is what the last rounds
// saw; `sig(agent)` is what the app already knows of an agent, without asking. An agent is read when that
// changed (and for SETTLE_MS after, a transcript is written a moment later), while it works in view, and
// otherwise every STALE_MS. Agents that are gone are dropped.
export const SETTLE_MS = 12000;
export const STALE_MS = 60000;
export function dueReads(reads, agents, sig, near, now) {
  const here = new Set(agents.map((a) => a.address));
  for (const address of [...reads.keys()]) if (!here.has(address)) reads.delete(address);
  return agents.filter((a) => {
    const s = sig(a);
    const r = reads.get(a.address) ?? { sig: null, changed: 0, at: 0 };
    if (r.sig !== s) Object.assign(r, { sig: s, changed: now });
    reads.set(a.address, r);
    return now - r.changed < SETTLE_MS || (a.status === "working" && near.has(a.address)) || now - r.at >= STALE_MS;
  });
}

export const justChanged = (seen, address, now) => now - (seen.get(address)?.at || -Infinity) < HIGHLIGHT_MS;

// The list as drawn: each named group's heading, then its rows.
export function listItems(groups) {
  return groups.flatMap((group) => [
    ...(group.repo ? [{ group, folded: Boolean(group.folded) }] : []),
    ...(group.folded ? group.kept ?? [] : group.rows).map((row) => ({ row, group })),
  ]);
}

// The first item to draw: `first`, moved so that item `at` ends within `limit` (size(i): item i's
// height). A window starting inside a group has its heading stuck above, of the height of item 0.
export function scrollTo(items, first, at, size, limit) {
  let top = at;
  while (top > 0 && !items[top - 1].row) top--;
  let from = Math.max(0, Math.min(first, top));
  const height = (f) => {
    let h = items[f]?.row && items[f].group.repo ? size(0) : 0;
    for (let i = f; i <= at; i++) h += size(i);
    return h;
  };
  while (from < at && height(from) > limit) from++;
  return from;
}

// Damerau-Levenshtein distance (neighbours swapped count as one typo).
function typos(a, b) {
  let before, prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], before[j - 2] + 1);
    }
    [before, prev] = [prev, cur];
  }
  return prev[b.length];
}

// The words a typo is measured against: whole ones, their hyphen parts and runs of parts
// ("12-ai-tax-etl" holds "ai-tax").
function wordsOf(hay) {
  const out = new Set();
  for (const word of hay.split(/[^\p{L}\p{N}_-]+/u)) {
    const parts = word.split(/[-_]/);
    for (let i = 0; i < parts.length; i++)
      for (let j = i + 1; j <= parts.length; j++) out.add(parts.slice(i, j).join("-"));
  }
  out.delete("");
  return [...out];
}

// Every word of the filter is in the row, or nearly: one typo in a word of 4-7 letters, two from 8,
// none in a word with digits.
export function matches(r, filter) {
  const asked = String(filter ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!asked.length) return true;
  const hay = [r.repo, r.space, r.tab, r.branch, r.text, r.short, r.topic, r.next].join(" ").toLowerCase();
  let words;
  return asked.every((w) => {
    if (hay.includes(w)) return true;
    // A number one digit off is another number.
    const max = /\d/.test(w) ? 0 : w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0;
    return max > 0 && (words ??= wordsOf(hay)).some((h) => Math.abs(h.length - w.length) <= max && typos(w, h) <= max);
  });
}

// Saved views (prop views replaces them): a filter box text, a sort and a grouping.
const VIEWS = [
  { name: "all" },
  { name: "decide", filter: "st:blocked p:1,2" },
  { name: "cleanup", filter: "st:idle,done age:>1d", sort: "oldest" },
  { name: "here", filter: "s:. -working" },
  { name: "snoozed", filter: "st:snoozed" },
];

// The views with every field filled: no sort or group, or one not known here, is the mode's own.
export function viewsOf(list, sorts, groupings, group) {
  return (Array.isArray(list) && list.length ? list : VIEWS).map((v, i) => ({
    name: String(v?.name || `view ${i + 1}`),
    filter: String(v?.filter ?? ""),
    sort: sorts.includes(v?.sort) ? v.sort : sorts[0],
    group: groupings.includes(v?.group) ? v.group : group,
  }));
}

// Whether to run the topics command now: the list has stayed grouped by topic (1.5 s, so cycling
// past does nothing), no row has a topic, and the last try is over 10 minutes old.
export function dueTopics({ group, since, rows, running, tried }, now) {
  return group === "topic" && now - since >= 1500 && !running && now - tried >= 600000 && !rows.some((r) => r.topic);
}

// fn over the items, at most 8 running at once (each is a process or a request); results in order.
export async function pooled(items, fn) {
  const out = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, items.length) }, worker));
  return out;
}

// Ends a session as deck does: keep off (else core brings a shell back), then kill; its pane goes
// with it. "" when done, else why not, with keep put back as it was.
export async function endSession(hc, address) {
  const run = (args) => hc(args).catch((e) => ({ code: 1, stdout: "", stderr: String(e) }));
  const got = await run(["get", address, "--json"]);
  let kept = false;
  try { kept = got.code === 0 && JSON.parse(got.stdout).keep === true; } catch {}
  await run(["keep", address, "--off"]);
  const x = await run(["kill", address]);
  if (x.code === 0) return "";
  if (kept) await run(["keep", address]);
  return x.stderr.trim().slice(-200) || `exit ${x.code}`;
}

// What a key acts on: the marked rows among those shown, or the selected one when none is marked.
// A row the filter hides is never acted on.
export function targetsOf(shown, marks, selected) {
  return marks.size ? shown.filter((r) => marks.has(r.address)) : selected ? [selected] : [];
}

// A session whose end would lose something: it is working, or it waits for you.
export const busy = (r) => r.status === "working" || r.status === "blocked";

export function closeWarning(rows) {
  const count = (s) => rows.filter((r) => r.status === s).length;
  const [working, blocked] = [count("working"), count("blocked")];
  const said = [working && `${working} working`, blocked && `${blocked} needs you`].filter(Boolean).join(", ");
  return said && `${said}: closing ends that work.`;
}

// A close left unanswered is dropped: the page block lives forever.
export const ASK_MS = 15000;

// The close question, one event at a time: "ask" (rows: what a key would act on), "confirm" (rows:
// all there are now), "cancel", "expire". asking is null or { addrs, warned, at }; close: what to end.
export function closeStep(asking, event, rows, now) {
  const open = asking && now - asking.at <= ASK_MS ? asking : null;
  const question = (list) => ({ addrs: list.map((r) => r.address), warned: new Set(list.filter(busy).map((r) => r.address)), at: now });
  const no = { asking: null, close: [] };
  if (event === "cancel") return no;
  if (event === "expire") return { asking: open, close: [] };
  // Asked already: the key again is a repeat, not an answer.
  if (event === "ask") return { asking: open ?? (rows.length ? question(rows) : null), close: [] };
  const there = open ? rows.filter((r) => open.addrs.includes(r.address)) : [];
  if (!there.length) return no;
  // One started working or asking since the list was shown: show it and ask again.
  if (there.some((r) => busy(r) && !open.warned.has(r.address))) return { asking: { ...question(there), addrs: open.addrs }, close: [] };
  return { asking: null, close: there };
}

// Where the chosen agent (by address) is in the list; gone: the row nearest to where it was.
export function indexOf(rows, address, was = 0) {
  const i = rows.findIndex((r) => r.address === address);
  return i >= 0 ? i : Math.max(0, Math.min(was, rows.length - 1));
}

// The row d places from the chosen one, held at the ends. Counted from the address, not from the
// place at the last draw, so two presses before a redraw move two rows.
export function neighbour(rows, address, was, d) {
  return rows[Math.max(0, Math.min(rows.length - 1, indexOf(rows, address, was) + d))];
}

const UNIT = { m: 60000, h: 3600000, d: 86400000, w: 604800000 };
const STATUSES = Object.keys(RANK);

const CHIP_KEYS = { "s:.": "alt-s", "-working": "alt-w" };

// What a chip reads; "−work" negated is just the working ones.
export const chipLabel = (token, label, not) => (!not ? label : token === "-working" ? "working" : `¬ ${label}`);

// What a chip's hover says.
export function chipTip(token) {
  const other = negate(token);
  return [token, CHIP_KEYS[token], other ? `alt/right-click: ${other}` : "click for the next age"].filter(Boolean).join(" · ");
}

// Chips used less than the rest, folded behind "+N more" on a narrow panel.
const RARE = /^(t:|tp:|p:[34-]$|st:(idle|done)$)/;

// The chip groups to show, and how many are folded away. One that is on (or negated) always shows.
export function foldChips(groups, { narrow, more, filter }) {
  const on = (token) => hasToken(filter, token) || Boolean(negate(token) && hasToken(filter, negate(token)));
  const rare = (token) => narrow && RARE.test(token) && !on(token);
  const hidden = groups.flat().filter(([token]) => rare(token)).length;
  return { groups: more ? groups : groups.map((g) => g.filter(([token]) => !rare(token))), hidden };
}

// A topic as one word of the filter box.
export const topicSlug = (topic) => String(topic ?? "").toLowerCase().split(/[\s,]+/).filter(Boolean).join("-");

// The n most used topics, as [slug, name]; ties by name.
export function topTopics(rows, n) {
  const seen = new Map();
  for (const { topic } of rows) {
    const slug = topicSlug(topic);
    if (slug) seen.set(slug, { name: topic, count: (seen.get(slug)?.count ?? 0) + 1 });
  }
  return [...seen].sort(([a, x], [b, y]) => y.count - x.count || a.localeCompare(b)).slice(0, n).map(([slug, { name }]) => [slug, name]);
}

// The filter box's text -> the tokens (s: p: t: st: tp: decide: -status age:) and the free text left over.
// A token half typed or wrong is dropped, so the list doesn't empty while it is being written.
export function parseQuery(filter) {
  const q = { text: "", spaces: [], prio: [], tier: [], status: [], not: [], age: 0, noSpaces: [], noPrio: [], noTier: [], topics: [], noTopics: [], decide: [], noDecide: [] };
  const rest = [];
  for (const word of String(filter ?? "").split(/\s+/).filter(Boolean)) {
    const w = word.toLowerCase();
    const [, no, key, value] = /^(-?)(s|p|t|st|age|tp|decide):(.*)$/.exec(w) ?? [];
    const values = value?.split(",").filter(Boolean);
    if (key === "s") (no ? q.noSpaces : q.spaces).push(...values);
    else if (key === "p") (no ? q.noPrio : q.prio).push(...values.filter((v) => /^[1-4-]$/.test(v)));
    else if (key === "t") (no ? q.noTier : q.tier).push(...values.map((v) => (v === "-" ? v : String(tierOf(v) ?? ""))).filter(Boolean));
    else if (key === "tp") (no ? q.noTopics : q.topics).push(...values);
    else if (key === "decide") (no ? q.noDecide : q.decide).push(...values.filter((v) => v === "auto" || v === "human"));
    // A status is negated as -done; -st: and -age: mean nothing.
    else if (no) continue;
    else if (key === "st") {
      q.status.push(...STATUSES.filter((s) => values.some((v) => s.startsWith(v))));
      // st:snoozed (from st:sn): the page's snoozed rows, which it otherwise hides.
      if (values.some((v) => v.length > 1 && "snoozed".startsWith(v))) q.snoozed = true;
    }
    else if (key === "age") {
      const [, n, unit] = /^>(\d+)([mhdw])$/.exec(value) ?? [];
      if (n) q.age = n * UNIT[unit];
    } else if (w[0] === "-" && STATUSES.some((s) => s.startsWith(w.slice(1)))) {
      if (STATUSES.includes(w.slice(1))) q.not.push(w.slice(1));
    }
    else rest.push(word);
  }
  q.text = rest.join(" ");
  return q;
}

// The rows the filter box lets through. here: the current space's id (s:.), unknown = no limit.
// A row with no known reply time is never "older than".
export function select(rows, filter, { here = null, now = 0 } = {}) {
  const q = parseQuery(filter);
  // With the current space unknown, "." limits nothing: not itself, not its negation.
  const inSpace = (r, s) => (s === "." ? !here || r.spaceId === here : String(r.space ?? "").toLowerCase().startsWith(s));
  const out = (r, s) => !(s === "." && !here) && inSpace(r, s);
  return rows.filter((r) =>
    (!q.spaces.length || q.spaces.some((s) => inSpace(r, s))) &&
    (!q.prio.length || q.prio.includes(String(r.prio ?? "-"))) &&
    (!q.tier.length || q.tier.includes(String(r.tier ?? "-"))) &&
    (!q.status.length || q.status.includes(r.status)) &&
    !q.not.includes(r.status) &&
    !q.noSpaces.some((s) => out(r, s)) &&
    !q.noPrio.includes(String(r.prio ?? "-")) &&
    !q.noTier.includes(String(r.tier ?? "-")) &&
    (!q.topics.length || q.topics.includes(topicSlug(r.topic))) &&
    !q.noTopics.includes(topicSlug(r.topic)) &&
    (!q.decide.length || q.decide.includes(decideOf(r))) &&
    !q.noDecide.includes(decideOf(r)) &&
    (!q.age || (r.since > 0 && now - r.since > q.age)) &&
    (!q.snoozed || isSnoozed(r, now)) &&
    matches(r, q.text));
}

// The kind of a chip's token that only one value of counts at a time, if any.
// Kinds whose values add up share one word (p:1,2); age and space take one chip at a time.
const UNION = { "p:": "prio", "t:": "tier", "st:": "status", "-p:": "noPrio", "-t:": "noTier", "tp:": "topics", "-tp:": "noTopics" };
const unionOf = (token) => Object.keys(UNION).find((k) => token.startsWith(k));
const kindOf = (token) => unionOf(token) ?? ["age:", "s:"].find((k) => token.startsWith(k));
const ofKind = (word, token) => (kindOf(token) ? word.toLowerCase().startsWith(kindOf(token)) : word.toLowerCase() === token);

const AGES = ["age:>1h", "age:>1d", "age:>7d"];

// The age: token in the box, else null.
export const ageToken = (filter) => String(filter ?? "").toLowerCase().split(/\s+/).findLast((w) => w.startsWith("age:") && parseQuery(w).age) ?? null;

// The box's text after a click on the age chip: >1h, >1d, >7d, off.
export function cycleAge(filter) {
  const now = ageToken(filter);
  const next = now ? AGES[AGES.indexOf(now) + 1 || AGES.length] : AGES[0];
  const words = String(filter ?? "").split(/\s+/).filter((w) => w && !w.toLowerCase().startsWith("age:"));
  return [...words, ...(next ? [next] : [])].join(" ");
}

export const hasFilter = (filter) => String(filter ?? "").trim() !== "";

// The token that filters the opposite, or null (an age has none). A status is negated as -done.
export function negate(token) {
  if (token.startsWith("age:")) return null;
  if (token.startsWith("st:")) return `-${token.slice(3)}`;
  if (STATUSES.includes(token.slice(1)) && token[0] === "-") return `st:${token.slice(1)}`;
  return token[0] === "-" ? token.slice(1) : `-${token}`;
}

// How many rows each chip would show: its token in place of its kind's, the other filters as they are.
export function chipCounts(rows, filter, tokens, opts) {
  const { text } = parseQuery(filter);
  // The free text is matched once, not once per chip.
  const hits = rows.filter((r) => matches(r, text));
  const free = new Set(text.split(" "));
  const words = String(filter ?? "").split(/\s+/).filter((w) => w && !free.has(w)).join(" ");
  return tokens.map((token) => {
    // Negations of other values stay; only this token's opposite goes.
    const other = negate(token);
    const kept = (other && hasToken(words, other) ? toggleToken(words, other) : words).split(" ")
      .filter((w) => w && (token[0] === "-" || !ofKind(w, token)));
    return select(hits, [...kept, token].join(" "), opts).length;
  });
}

// The colour of what a chip filters, as the cards show it; muted (`old`) where they show none.
export function chipHue(token, { prio, status, here, tier, recent, old }) {
  const [, key, value] = /^(\w+):(.*)$/.exec(token) ?? [];
  if (key === "p") return prio[value - 1] ?? old;
  if (key === "st") return status[value] ?? old;
  if (key === "s") return here;
  if (key === "t") return tier;
  if (key === "age") return value === ">1h" ? recent : old;
  return status[token.slice(1)] ?? old;
}

// Whether a chip's token is in the filter text.
export function hasToken(filter, token) {
  const kind = unionOf(token);
  if (kind) return parseQuery(filter)[UNION[kind]].includes(token.slice(kind.length));
  return String(filter ?? "").toLowerCase().split(/\s+/).includes(token);
}

// The filter text with a chip's token switched. Priorities, tiers and statuses share one p:, t: and
// st:, there is one age:, and the "here" chip replaces other spaces (only the current one).
export function toggleToken(filter, token) {
  const other = negate(token);
  return flip(other && hasToken(filter, other) ? flip(filter, other) : filter, token);
}

function flip(filter, token) {
  const on = hasToken(filter, token);
  const kind = kindOf(token);
  const words = String(filter ?? "").split(/\s+/).filter(Boolean).filter((w) => !ofKind(w, token));
  if (unionOf(token)) {
    const v = token.slice(kind.length);
    const set = parseQuery(filter)[UNION[kind]].filter((x) => x !== v);
    if (!on) set.push(v);
    if (set.length) words.push(kind + [...new Set(set)].sort().join(","));
  } else if (!on) words.push(token);
  return words.join(" ");
}

// Flow: after a reply in the session opened from Feed, open the next one. follow = { address, was, at }:
// the session opened, its status then, when. flowStep watches for it to turn working while it still has
// the keyboard, within FLOW_WINDOW_MS; userSentSince says whether that was the user's doing; flowBlock is
// asked again right before the jump. busy: a field of Feed has the keyboard or a close waits, so not now.
// agents carry focused = whether the session has the keyboard (holds()).
// -> { go: address } | { done: true } | { stop: why } | null (keep waiting).
export const FLOW_WINDOW_MS = 10 * 60 * 1000;
export function flowStep(follow, agents, shown, { now, busy = false } = {}) {
  if (!follow) return null;
  const a = agents.find((x) => x.address === follow.address);
  if (!a) return { stop: "gone" };
  if (follow.was === "working") return { stop: "working" };
  // One turn is watched: once it ended (or its jump was called off), a later one isn't a reply.
  if (follow.over || (follow.worked && a.status !== "working")) return { stop: "over" };
  // agent.focus is applied after go() returns: a look right after opening finds the keyboard still elsewhere.
  if (!a.focused) return now - follow.at < 1000 ? null : { stop: "switched" };
  if (now - follow.at > FLOW_WINDOW_MS) return { stop: "late" };
  if (a.status !== "working" || busy) return null;
  const next = flowNext(shown, follow.address);
  return next ? { go: next.address } : { done: true };
}

// The row flow opens: the first that isn't working, isn't the one left and wasn't just settled (skip:
// their labels are read again only later).
export function flowNext(shown, from, skip = []) {
  return shown.find((r) => r.status !== "working" && r.address !== from && !skip.includes(r.address));
}

// Why flow must not jump away from `from` right now, else null. A jump moves the keyboard, so keys
// meant for one session would land in another. settle: alt-d / alt-p, pressed in Feed itself, so a
// field has the keyboard there and no reply is involved. focused is the host's focused(), which still
// names the terminal underneath while a mod's field has the keyboard: only `typing` tells that.
export function flowBlock({ flow, asking, noting, typing, active, focused, from, status, userSentSince, draft, settle = false }) {
  if (!flow) return "off";
  if (asking) return "asking";
  if (noting) return "noting";
  if (!active) return "inactive";
  if (!holds(focused, from)) return "switched";
  if (settle) return null;
  if (typing) return "typing";
  if (status !== "working") return "not working";
  if (!userSentSince) return "no message";
  // Unknown (null) counts as unsent text.
  return draft === false ? null : "draft";
}

// Whether the keyboard's terminal is this one, by the full address ("machine/t7" is not "t7"). A shown
// replacement takes the pane's place. focused().agent says nothing: it names some agent even on a shell.
export function holds(f, address) {
  return (f?.shown ?? f?.terminal) === address;
}

// Whether a Claude Code transcript (jsonl tail) holds a message a person wrote after `at` (ms). Task
// notifications, hooks, tool results and other agents' `hc send` are not one; without `origin` neither.
export function userSentSince(tail, at) {
  return String(tail ?? "").split("\n").some((line) => {
    if (!line.includes('"human"')) return false;
    let o;
    try { o = JSON.parse(line); } catch { return false; }
    if (o?.type !== "user" || o.origin?.kind !== "human" || o.isMeta || o.isSidechain || o.isCompactSummary) return false;
    const c = o.message?.content;
    if (Array.isArray(c) && c.some((p) => p?.type === "tool_result")) return false;
    const text = typeof c === "string" ? c : (c ?? []).filter((p) => p?.type === "text").map((p) => p.text).join("\n");
    return Boolean(text.trim()) && !/^\s*<hc[\s>]/.test(text) && Date.parse(o.timestamp) > at;
  });
}

// After when the user's message has to be written: the follow, and the working spell on now (since:
// when the agent's state last changed; the host's hook may run a little after the message is written).
// A turn too short to be seen leaves the watch on, so its message must not count for a later one.
const SPELL_SLACK_MS = 10000;
export const proofFrom = (followAt, since) => Math.max(followAt, (since ?? 0) - SPELL_SLACK_MS);

// inputDraft of a screen that took `took` ms to read; a slow one misses what was typed meanwhile.
export const DRAFT_FRESH_MS = 300;
export const draftOf = (screen, took) => (took > DRAFT_FRESH_MS ? null : inputDraft(screen));

// Whether Claude Code's input box, "❯ …" between two rules on its screen, holds unsent text (a greyed
// suggestion reads as text too). Null when there is no whole box to look at.
const RULE = /^\s*─{3,}/;
export function inputDraft(screen) {
  const lines = String(screen ?? "").split("\n");
  for (let i = lines.length - 1; i > 0; i--) {
    if (!lines[i].startsWith("❯") || !RULE.test(lines[i - 1])) continue;
    const end = lines.findIndex((l, j) => j > i && RULE.test(l));
    if (end < 0) return null;
    return Boolean([lines[i].slice(1), ...lines.slice(i + 1, end)].join("").trim());
  }
  return null;
}
