import test from "node:test";
import assert from "node:assert/strict";
import { answerOf, plain, clipSentences, lastAssistantText, screenText, repoOf, ago, order, groups, matches, indexOf, neighbour, dayISO, triage, focusWords, focusHit, live, parseQuery, select, toggleToken, hasToken, tierOf, chipCounts, placeOf, issueOf, viewsOf, targetsOf, busy, closeWarning, midCut, tilde, pick, mix, branchLabel, contrast, shades, closeStep, ASK_MS, dueTopics, pooled, endSession, readable, freshColor, hueOf, farHues, fromHue, spaceLine, clipStart, charsPerLine, rowHeight, listItems, scrollTo, sections, foldKey, contextOf, noteStatus, justChanged, HIGHLIGHT_MS, chipHue, negate, cycleAge, ageToken, hasFilter, topicSlug, topTopics, foldChips, chipTip, chipLabel, tileParts, adviceOf, suggestionOf, decideOf, nextLines, prioLook, cardBorder, draftOf, proofFrom, userSentSince, flowStep, stampISO, wakeAt, snoozeUntil, isSnoozed, wakeDue, visible, wakeText, pinWoken, WOKEN, ranks, dueReads, SETTLE_MS, STALE_MS } from "../mods/feed/model.js";

test("plain strips markdown", () => {
  assert.equal(plain("## Title\n- **bold** and `code`\n```js\nx()\n```\nSee [docs](http://x)."), "Title. bold and code. See docs.");
});

test("clipSentences keeps the last n sentences", () => {
  assert.equal(clipSentences("One. Two. Three. Four?", 3), "Two. Three. Four?");
  assert.equal(clipSentences("Edit main.js now. Done.", 3), "Edit main.js now. Done.");
});

test("clipSentences clamps from the front", () => {
  const out = clipSentences("word ".repeat(200) + "End.", 3, 50);
  assert.ok(out.length <= 51 && out.startsWith("…") && out.endsWith("End."));
});

test("lastAssistantText takes the last assistant entry with text, tolerating a cut first line", () => {
  const tail = ['cut off {"x":', JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "old" }] } }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "new answer" }, { type: "tool_use" }] } }),
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use" }] } }),
    JSON.stringify({ type: "user", message: { content: "hi" } })].join("\n");
  assert.equal(lastAssistantText(tail), "new answer");
  assert.equal(lastAssistantText("nothing"), "");
});

test("screenText drops frames, prompts and blanks", () => {
  assert.equal(screenText("╭────╮\n│ Hello there │\n\n❯ prompt\n⏵⏵ bypass permissions on\nReal line"), "Hello there\nReal line");
});

test("repoOf groups worktrees with their repo", () => {
  assert.equal(repoOf("/home/u/github/herdr-mods/.git\n"), "herdr-mods");
  assert.equal(repoOf("/home/u/github/herdr-mods/.git"), "herdr-mods");
  assert.equal(repoOf("", "/home/u/Documents/notes/"), "notes");
});

test("ago", () => {
  const now = 10_000_000;
  assert.equal(ago(now - 30_000, now), "just now");
  assert.equal(ago(now - 4 * 60_000, now), "4m ago");
  assert.equal(ago(now - 3 * 3600_000, now), "3h ago");
  assert.equal(ago(now - 50 * 3600_000, now), "2d ago");
  assert.equal(ago(0, now), "");
});

const rows = [
  { repo: "a", prio: null, since: 5 },
  { repo: "b", prio: 2, since: 1 },
  { repo: "a", prio: 1, since: 2 },
  { repo: "b", prio: 2, since: 9 },
];

test("order by priority: P1 first, unrated last, ties newest first", () => {
  assert.deepEqual(order(rows, "prio").map((r) => [r.prio, r.since]), [[1, 2], [2, 9], [2, 1], [null, 5]]);
  assert.deepEqual(order(rows, "recent").map((r) => r.since), [9, 5, 2, 1]);
});

test("groups ordered by their best row", () => {
  const g = groups(order(rows, "prio"));
  assert.deepEqual(g.map((x) => [x.repo, x.rows.length]), [["a", 2], ["b", 2]]);
  assert.deepEqual(groups(order([rows[1], rows[3], rows[2]], "prio")).map((x) => x.repo), ["a", "b"]);
});

test("matches repo, space, tab, text, short", () => {
  const r = { repo: "herdr", space: "work", tab: "t1", text: "Fix the parser", short: "parser", branch: "main" };
  for (const f of ["HERD", "work", "t1", "parser", ""]) assert.ok(matches(r, f), f);
  assert.ok(!matches(r, "zzz"));
});

test("indexOf: the chosen address survives a reorder, a vanished one falls back to the nearest row", () => {
  const a = [{ address: "t1" }, { address: "t2" }, { address: "t3" }];
  assert.equal(indexOf(a, "t2", 1), 1);
  assert.equal(indexOf([a[2], a[0], a[1]], "t2", 1), 2);
  assert.equal(indexOf([a[0], a[2]], "t2", 1), 1);
  assert.equal(indexOf([a[0]], "t2", 2), 0);
  assert.equal(indexOf([], null, 0), 0);
});

test("neighbour: the next row by address, held at the ends", () => {
  const a = [{ address: "t1" }, { address: "t2" }, { address: "t3" }];
  assert.equal(neighbour(a, "t1", 0, 1).address, "t2");
  // A second press before a redraw: the old place is still 0.
  assert.equal(neighbour(a, "t2", 0, 1).address, "t3");
  assert.equal(neighbour(a, "t3", 2, 1).address, "t3");
  assert.equal(neighbour(a, "t1", 0, -1).address, "t1");
  assert.equal(neighbour([], null, 0, 1), undefined);
});

test("dayISO is the local day, with an offset in days", () => {
  const d = new Date(2026, 11, 31, 23, 30).getTime();
  assert.equal(dayISO(d), "2026-12-31");
  assert.equal(dayISO(d, 1), "2027-01-01");
});

test("triage orders needs-you first, then prio with unrated last, ties newest first", () => {
  const rows = [
    { address: "a", status: "working", prio: 1, since: 1 },
    { address: "b", status: "blocked", prio: 3, since: 1 },
    { address: "c", status: "idle", prio: null, since: 9 },
    { address: "d", status: "idle", prio: 2, since: 5 },
    { address: "e", status: "idle", prio: 2, since: 7 },
    { address: "f", status: "blocked", prio: 1, since: 1 },
  ];
  assert.deepEqual(triage(rows, "2026-12-11").map((r) => r.address), ["f", "b", "a", "e", "d", "c"]);
});

test("triage hides done today and snoozed past today, keeps older done and expired snooze", () => {
  const rows = [
    { address: "done-today", done: "2026-12-11" },
    { address: "done-yesterday", done: "2026-12-10" },
    { address: "snoozed", snooze: "2026-12-12" },
    { address: "snooze-today", snooze: "2026-12-11" },
    { address: "snooze-expired", snooze: "2026-12-10" },
    { address: "plain" },
  ];
  assert.deepEqual(triage(rows, "2026-12-11").map((r) => r.address).sort(), ["done-yesterday", "plain", "snooze-expired", "snooze-today"]);
});

test("focusWords keeps distinct words of 4+ letters, lowercase, without filler", () => {
  assert.deepEqual(focusWords("Dziś herdr: szybki re-ranking, PR #288 i AI-Tax herdr"), ["herdr", "szybki", "re-ranking", "#288", "ai-tax"]);
  assert.deepEqual(focusWords(""), []);
});

test("focusHit matches a focus word in name, repo, branch, space or report", () => {
  const r = { name: "focus view", repo: "herdr-mods", branch: "feat/1-x", space: "herdr", text: "Fixed the AI-Tax ETL." };
  assert.equal(focusHit(r, ["ai-tax"]), true);
  assert.equal(focusHit(r, ["herdr"]), true);
  assert.equal(focusHit(r, ["juddges"]), false);
  assert.equal(focusHit({ name: "x", repo: "y", branch: null, space: null, text: "" }, ["null"]), false);
  assert.equal(focusHit(r, []), false);
});

test("parseQuery takes the tokens out and leaves the free text", () => {
  const q = parseQuery("fix s:herdr p:1,2 p:- st:blocked,idle -working age:>2d parser");
  assert.equal(q.text, "fix parser");
  assert.deepEqual(q.spaces, ["herdr"]);
  assert.deepEqual(q.prio, ["1", "2", "-"]);
  assert.deepEqual(q.status, ["blocked", "idle"]);
  assert.deepEqual(q.not, ["working"]);
  assert.equal(q.age, 2 * 86400_000);
});

test("parseQuery ignores half-typed tokens and keeps unknown -words as text", () => {
  for (const f of ["s:", "p:", "st:", "age:", "age:>", "age:>1", "p:9"]) {
    const q = parseQuery(f);
    assert.deepEqual([q.text, q.spaces, q.prio, q.status, q.age], ["", [], [], [], 0], f);
  }
  assert.deepEqual(parseQuery("st:blo").status, ["blocked"]);
  assert.equal(parseQuery("re-rank -foo").text, "re-rank -foo");
  // A negation half typed (a status's start) is dropped, not taken as text.
  assert.deepEqual([parseQuery("-wor").text, parseQuery("-wor").not], ["", []]);
  assert.equal(parseQuery("age:>30m").age, 1800_000);
});

const NOW = 10 * 86400_000;
const some = [
  { address: "a", spaceId: "s1", space: "herdr", status: "working", prio: 1, since: NOW - 1000 },
  { address: "b", spaceId: "s2", space: "Herdr Mods", status: "blocked", prio: null, since: NOW - 3 * 86400_000 },
  { address: "c", spaceId: "s2", space: "tax", status: "idle", prio: 2, since: 0, text: "parser" },
];
const picked = (f, here) => select(some, f, { here, now: NOW }).map((r) => r.address).join("");

test("select filters by space prefix, current space, priority, status, age and text", () => {
  assert.equal(picked(""), "abc");
  assert.equal(picked("s:herdr"), "ab");
  assert.equal(picked("s:.", "s2"), "bc");
  assert.equal(picked("s:.", null), "abc");
  assert.equal(picked("p:1,2"), "ac");
  assert.equal(picked("p:-"), "b");
  assert.equal(picked("st:blocked,idle"), "bc");
  assert.equal(picked("-working"), "bc");
  assert.equal(picked("age:>1d"), "b");
  assert.equal(picked("-working parser"), "c");
});

test("toggleToken adds and removes a chip's token, priorities share one p:", () => {
  assert.equal(toggleToken("parser", "-working"), "parser -working");
  assert.equal(toggleToken("-working parser", "-working"), "parser");
  assert.equal(toggleToken("p:1 x", "p:2"), "x p:1,2");
  assert.equal(toggleToken("p:1,2", "p:1"), "p:2");
  assert.equal(toggleToken("p:2", "p:2"), "");
  assert.equal(toggleToken("age:>3d", "age:>1d"), "age:>1d");
  assert.equal(toggleToken("s:.", "s:."), "");
  assert.equal(toggleToken("s:tax x", "s:."), "x s:.");
  assert.ok(hasToken("p:1,2 x", "p:2") && hasToken("-working", "-working") && hasToken("s:.", "s:."));
  assert.ok(!hasToken("p:1", "p:2") && !hasToken("age:>3d", "age:>1d"));
});

test("live hides done today and snoozed past today without reordering", () => {
  const r = [{ address: "x" }, { address: "y", done: "2026-12-11" }, { address: "z", snooze: "2026-12-12" }, { address: "w" }];
  assert.deepEqual(live(r, "2026-12-11").map((x) => x.address), ["x", "w"]);
});

test("order: oldest reply puts unknown last, status is needs you, done, idle, working", () => {
  assert.deepEqual(order(some, "oldest").map((r) => r.address), ["b", "a", "c"]);
  const r = ["working", "idle", "done", "blocked"].map((status) => ({ status }));
  assert.deepEqual(order(r, "status").map((x) => x.status), ["blocked", "done", "idle", "working"]);
  assert.deepEqual(order(some, "triage").map((r) => r.address), ["b", "a", "c"]);
});

test("groups by space, priority, status, none", () => {
  const sorted = order(some, "recent");
  const keys = (by) => groups(sorted, by).map((g) => g.repo);
  assert.deepEqual(keys("space"), ["herdr", "Herdr Mods", "tax"]);
  assert.deepEqual(keys("priority"), ["P1", "P2", "unrated"]);
  assert.deepEqual(keys("status"), ["needs you", "idle", "working"]);
  assert.deepEqual(groups(sorted, "none").map((g) => g.rows.length), [3]);
  assert.deepEqual(groups([], "none"), []);
});

test("matches tolerates typos by word length, every word has to match", () => {
  const r = { repo: "herdr-mods", space: "work", tab: "t1", branch: "feat/12-ai-tax-etl", text: "Migracja bazy gotowa.", topic: "billing" };
  for (const f of ["hedr", "migarcja", "ai-txa", "migracj bazy", "billnig", "etl work"]) assert.ok(matches(r, f), f);
  // Under four letters there is no tolerance; over it one typo, over seven two.
  for (const f of ["wrk", "hxdx", "migarcja zzz", "mxgxxcja"]) assert.ok(!matches(r, f), f);
  assert.ok(matches({ text: "deployment" }, "depolymnet"));
});

test("tier: label forms, t: token, t:- for none, half typed ignored", () => {
  assert.deepEqual(["1", 1, "T2", "t3", "", null, "x", "0"].map(tierOf), [1, 1, 2, 3, null, null, null, null]);
  const r = [{ address: "a", tier: 1 }, { address: "b", tier: 2 }, { address: "c", tier: null }, { address: "d", tier: 3 }];
  const got = (f) => select(r, f).map((x) => x.address).join("");
  assert.equal(got("t:1,2"), "ab");
  assert.equal(got("t:T1"), "a");
  assert.equal(got("t:-"), "c");
  assert.equal(got("t:"), "abcd");
  assert.deepEqual(parseQuery("t:1 x").text, "x");
});

test("chipCounts: each chip alone in its kind, under the other filters", () => {
  const count = (f, here) => chipCounts(some, f, ["s:.", "p:1", "p:2", "p:-", "-working", "age:>1d"], { here, now: NOW });
  assert.deepEqual(count("", "s2"), [2, 1, 1, 1, 2, 1]);
  // p:1 on: the other priority chips still count their own rows, the rest count within P1.
  assert.deepEqual(count("p:1", "s2"), [0, 1, 1, 1, 0, 0]);
  assert.deepEqual(count("-working parser", "s2"), [1, 0, 1, 0, 1, 0]);
});

test("placeOf: repo of the git dirs, and the folder of a linked worktree only", () => {
  const main = "/h/r/.git\n/h/r/.git\n/h/r\n";
  assert.deepEqual(placeOf(main, "/h/r/sub"), { repo: "r", tree: null });
  assert.deepEqual(placeOf("/h/r/.git\n/h/r/.git/worktrees/feat-1\n/h/r/.worktrees/feat-1\n", "/h/r/.worktrees/feat-1"), { repo: "r", tree: "feat-1" });
  assert.deepEqual(placeOf("", "/h/notes"), { repo: "notes", tree: null });
});

test("issueOf takes the first ref from branch, tab, short, text", () => {
  const of = (x) => issueOf({ repo: "m", ...x });
  assert.equal(of({ branch: "feat/123-add-x", text: "see #9" }), "m #123");
  assert.equal(of({ branch: "main", tab: "fix-45-crash" }), "m #45");
  assert.equal(of({ short: "review #7" }), "m #7");
  assert.equal(of({ text: "Opened https://github.com/o/other-repo/pull/30 today, closes #2." }), "other-repo #30");
  // The report mentions other numbers: only a URL counts there.
  assert.equal(of({ text: "Merged fix/8-thing, see #12." }), null);
  assert.equal(of({ branch: "release-2026-12", text: "colour #123456, a#3, &#39; and step test-1" }), null);
});

test("groups by worktree, issue, topic", () => {
  const r = [
    { repo: "m", tree: "feat-1", branch: "feat/1-a", topic: "billing" },
    { repo: "m", tree: null, branch: "main" },
  ];
  const keys = (by) => groups(r, by).map((g) => g.repo);
  assert.deepEqual(keys("worktree"), ["m/feat-1", "m"]);
  assert.deepEqual(keys("issue"), ["m #1", "no issue"]);
  assert.deepEqual(keys("topic"), ["billing", "no topic"]);
});

test("viewsOf: built-ins, a prop replaces them, unknown sort and group fall back", () => {
  const sorts = ["prio", "oldest"], groupings = ["repo", "none"];
  const built = viewsOf(undefined, sorts, groupings, "repo");
  assert.deepEqual(built.map((v) => v.name), ["all", "decide", "cleanup", "here", "snoozed"]);
  assert.deepEqual(built[0], { name: "all", filter: "", sort: "prio", group: "repo" });
  assert.equal(built[2].sort, "oldest");
  const own = viewsOf([{ name: "x", filter: "p:1", sort: "triage", group: "nope" }, {}], sorts, groupings, "none");
  assert.deepEqual(own, [{ name: "x", filter: "p:1", sort: "prio", group: "none" }, { name: "view 2", filter: "", sort: "prio", group: "none" }]);
  // What the built-ins let through.
  const rows = [
    { address: "a", status: "blocked", prio: 1, since: NOW, spaceId: "s2" },
    { address: "b", status: "idle", prio: 3, since: NOW - 2 * 86400_000, spaceId: "s2" },
    { address: "c", status: "working", prio: 2, since: NOW, spaceId: "s1" },
    { address: "d", status: "done", prio: null, since: NOW, spaceId: "s1" },
  ];
  const got = (name) => select(rows, built.find((v) => v.name === name).filter, { here: "s1", now: NOW }).map((r) => r.address).join("");
  assert.deepEqual(["decide", "cleanup", "here"].map(got), ["a", "b", "d"]);
});

test("targetsOf: the marked rows among the shown, else the selected one", () => {
  const shown = [{ address: "a" }, { address: "b" }, { address: "c" }];
  const got = (marks, sel) => targetsOf(shown, new Set(marks), sel).map((r) => r.address).join("");
  assert.equal(got([], shown[1]), "b");
  assert.equal(got(["c", "a"], shown[1]), "ac");
  assert.equal(got(["a", "hidden"], shown[1]), "a");
  // Marks all hidden: nothing, never the selected row in their place.
  assert.equal(got(["hidden"], shown[1]), "");
  assert.equal(got([], undefined), "");
});

test("closeWarning says which sessions about to be closed are working or need you", () => {
  const r = (...s) => s.map((status) => ({ status }));
  assert.equal(closeWarning(r("idle", "done")), "");
  assert.equal(closeWarning(r("working", "idle")), "1 working: closing ends that work.");
  assert.equal(closeWarning(r("blocked", "working", "working")), "2 working, 1 needs you: closing ends that work.");
  assert.deepEqual(["working", "blocked", "idle", "done"].map((status) => busy({ status })), [true, true, false, false]);
});

test("midCut keeps both ends within the budget", () => {
  assert.equal(midCut("short", 10), "short");
  assert.equal(midCut("~/github/herdr/herdr-mods/.worktrees/feat-31", 20), "~/github/h…s/feat-31");
  assert.equal(midCut("abcdef", 5), "ab…ef");
});

test("tilde shortens any machine's home", () => {
  assert.deepEqual(["/home/u/a", "/Users/u", "/root/x", "/srv/home/u", "/rooted", ""].map(tilde), ["~/a", "~", "~/x", "/srv/home/u", "/rooted", ""]);
});

test("pick: stable per value, hosts and repos land apart, a field's name sets it apart too", () => {
  const palette = ["a", "b", "c", "d", "e"];
  const of = (field, v) => pick(palette, `${field}:${v}`);
  assert.equal(of("host", "asus-ascent"), of("host", "asus-ascent"));
  assert.equal(new Set(["local", "lukasz-workstation", "asus-ascent"].map((v) => of("host", v))).size, 3);
  const repos = ["ai-tax", "data_stack", "remonty-kalisz", "herdr-mods", "herdr", "my-phd", "second-brain", "thealy"];
  assert.ok(new Set(repos.map((v) => of("repo", v))).size >= 4);
  assert.ok(repos.some((v) => of("repo", v) !== of("space", v)));
});

test("mix blends two theme colours, else keeps the first", () => {
  assert.equal(mix("#ff0000", "#00ff00"), "#808000");
  assert.equal(mix("#ff0000ff", undefined), "#ff0000ff");
});

test("contrast is the WCAG ratio", () => {
  assert.equal(contrast("#ffffff", "#000000"), 21);
  assert.equal(contrast("#777777", "#777777"), 1);
});

// The WCAG hue angle of "#rrggbb", for telling the families apart.
const hue = (c) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  return ((max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d) * 60 + 360) % 360;
};

test("shades: three readable shades of one hue on a dark and a light panel", () => {
  for (const [base, bg] of [["#b5a2ce", "#2c2e31"], ["#458588", "#32302f"], ["#cc241d", "#1d2021"], ["#8250df", "#ffffff"], ["#bad5a2", "#ffffff"]]) {
    const out = shades(base, bg);
    assert.equal(new Set(out).size, 3, `${base} on ${bg}: ${out}`);
    for (const c of out) {
      assert.ok(contrast(c, bg) >= 4.5, `${c} on ${bg}`);
      assert.ok(Math.abs(hue(c) - hue(base)) < 4, `${c} is off ${base}`);
      // Not so pale that the hue is lost.
      const ch = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
      assert.ok(Math.max(...ch) - Math.min(...ch) >= 50, `${c} from ${base} is washed out`);
    }
  }
});

test("shades: the kinds of the ink theme stay apart in hue", () => {
  const [ansi2, ansi3, ansi4, ansi5, ansi6] = ["#a6bd91", "#d8be87", "#96b2d7", "#b5a2ce", "#8cbdc3"];
  const hues = [mix(ansi6, mix(ansi6, ansi2)), ansi5, ansi3, ansi2, ansi4].map((c) => hue(shades(c, "#2c2e31")[1])).sort((a, b) => a - b);
  for (let i = 1; i < hues.length; i++) assert.ok(hues[i] - hues[i - 1] >= 35, `${hues}`);
});

test("shades: without the saturation floor the directory stays steel, apart from the done status", () => {
  const chroma = (c) => { const ch = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); return Math.max(...ch) - Math.min(...ch); };
  for (const c of shades("#96b2d7", "#2c2e31", 0)) {
    assert.ok(contrast(c, "#2c2e31") >= 4.5, c);
    assert.ok(chroma("#76a8ff") - chroma(c) >= 40, `${c} reads as done`);
  }
});

test("shades keeps a colour it cannot read", () => {
  assert.deepEqual(shades("#ffffff18", "#000000"), ["#ffffff18"]);
  assert.deepEqual(shades("#96b2d7", undefined), ["#96b2d7"]);
});

test("branchLabel names the worktree folder, once when it is the branch", () => {
  assert.equal(branchLabel("main", null), "main");
  assert.equal(branchLabel("feat/1-x", "feat-1-x"), "wt feat/1-x");
  assert.equal(branchLabel("feat/1-x", "review"), "wt review · feat/1-x");
  assert.equal(branchLabel(null, "review"), "wt review");
  assert.equal(branchLabel(null, null), "");
});

const two = () => [{ address: "a", status: "idle" }, { address: "b", status: "idle" }];
const asked = (rows = two(), at = 1000) => closeStep(null, "ask", rows, at).asking;

test("closeStep: ask, then confirm closes what was asked about and is still there", () => {
  const q = asked();
  assert.deepEqual(q.addrs, ["a", "b"]);
  const out = closeStep(q, "confirm", [...two().slice(1), { address: "new", status: "idle" }], 2000);
  assert.deepEqual([out.asking, out.close.map((r) => r.address)], [null, ["b"]]);
});

test("closeStep: nothing to ask about or nothing left closes nothing", () => {
  assert.deepEqual(closeStep(null, "ask", [], 0), { asking: null, close: [] });
  assert.deepEqual(closeStep(asked(), "confirm", [], 2000), { asking: null, close: [] });
  assert.deepEqual(closeStep(null, "confirm", two(), 2000), { asking: null, close: [] });
});

test("closeStep: cancel, expiry, and alt-x again is no answer", () => {
  const q = asked();
  assert.equal(closeStep(q, "cancel", [], 2000).asking, null);
  assert.deepEqual(closeStep(q, "ask", two().slice(0, 1), 2000), { asking: q, close: [] });
  assert.equal(closeStep(q, "expire", [], 1000 + ASK_MS).asking, q);
  assert.equal(closeStep(q, "expire", [], 1001 + ASK_MS).asking, null);
  assert.deepEqual(closeStep(q, "confirm", two(), 1001 + ASK_MS), { asking: null, close: [] });
  // An expired question is asked anew.
  assert.equal(closeStep(q, "ask", two(), 1001 + ASK_MS).asking.at, 1001 + ASK_MS);
});

test("closeStep: one that became busy since the list was shown is asked about again", () => {
  const now = [{ address: "a", status: "working" }, { address: "b", status: "idle" }];
  const again = closeStep(asked(), "confirm", now, 9000);
  assert.deepEqual([again.close, [...again.asking.warned], again.asking.at], [[], ["a"], 9000]);
  assert.equal(closeStep(again.asking, "confirm", now, 9500).close.length, 2);
  // Busy already when asked: warned then, so one answer is enough.
  assert.equal(closeStep(asked(now), "confirm", now, 2000).close.length, 2);
});

test("dueTopics: stayed on topic grouping, no row has one, not running, one try per 10 min", () => {
  const due = (x) => dueTopics({ group: "topic", since: 1000, running: false, tried: 0, rows: [{}], ...x }, x.now ?? 1_000_000);
  assert.ok(due({}));
  assert.ok(!due({ group: "repo" }));
  assert.ok(!due({ now: 2000, tried: -1e6 }) && due({ now: 2500, tried: -1e6 }));
  assert.ok(!due({ running: true }));
  assert.ok(!due({ rows: [{}, { topic: "billing" }] }));
  assert.ok(!due({ tried: 500_000 }) && due({ tried: 400_000 }));
});

test("pooled: at most 8 at once, results in order", async () => {
  let running = 0, most = 0;
  const out = await pooled([...Array(30).keys()], async (i) => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 30 - i));
    running--;
    return i * 2;
  });
  assert.equal(most, 8);
  assert.deepEqual(out, [...Array(30).keys()].map((i) => i * 2));
});

// hc answering get with the keep flag and kill with a code.
const fake = (keep, code) => {
  const calls = [];
  const hc = async ([cmd, ...args]) => {
    calls.push([cmd, ...args].join(" "));
    if (cmd === "get") return { code: 0, stdout: JSON.stringify({ keep }) };
    return { code: cmd === "kill" ? code : 0, stdout: "", stderr: cmd === "kill" && code ? "machine away\n" : "" };
  };
  return { hc, calls };
};

test("endSession: keep off, then kill; a failed kill puts keep back", async () => {
  const ok = fake(true, 0);
  assert.equal(await endSession(ok.hc, "t1"), "");
  assert.deepEqual(ok.calls, ["get t1 --json", "keep t1 --off", "kill t1"]);
  const kept = fake(true, 1);
  assert.equal(await endSession(kept.hc, "t1"), "machine away");
  assert.equal(kept.calls.at(-1), "keep t1");
  // One that was not kept is left that way.
  const plain = fake(false, 1);
  await endSession(plain.hc, "t1");
  assert.equal(plain.calls.at(-1), "kill t1");
  assert.equal(await endSession(async () => { throw new Error("gone"); }, "t1"), "Error: gone");
  // An answer to get that is not JSON leaves keep unknown; the session still ends.
  assert.equal(await endSession(async () => ({ code: 0, stdout: "" }), "t1"), "");
});

test("words with digits match only as written", () => {
  const r = { text: "Release 2025 of api-v12, see ticket 4711a." };
  for (const f of ["2025", "v12", "4711a", "relaese"]) assert.ok(matches(r, f), f);
  for (const f of ["2026", "v13", "4711b", "api-v13"]) assert.ok(!matches(r, f), f);
});

test("screenText drops the status bars of agents' screens", () => {
  const bars = [
    "▣  Build · Claude Opus 5.6 · 32.3s · 229.3 tok/s █",
    "Build auto · Claude Opus 5.6 Claude Agent · medium",
    "~/github/org/repo:main        339.6K (79%) · 99.8% cache",
    "ctrl+p commands",
    "✓ Server ○ UI Theme Tools Experiments",
    "✓ Server   ○ UI   Theme   Tools   Experiments",
    "me@example.com · team Opus 5.6·high ctx 276 078 / 500 000 tok $9.64 43h4m 03:18",
    "S 143·3h  A 14  M 42/51  mem 26",
  ];
  for (const bar of bars) assert.equal(screenText(`Real line.\n${bar}`), "Real line.", bar);
});

test("screenText keeps prose that only sounds like a status bar, and cuts a cursor block", () => {
  const prose = [
    "The disk is 79% full.",
    "That costs 3000 tokens, about $0.02.",
    "Claude Opus 5.6 wrote the first draft.",
    "Build · test · deploy are the three steps.",
    "Press ctrl+p to print.",
    "The server runs 40 tok/s now.",
  ];
  assert.equal(screenText(prose.join("\n")), prose.join("\n"));
  assert.equal(screenText("It still works. █"), "It still works.");
  assert.equal(screenText(" ▐▛███▜▌   Claude Code v2"), "Claude Code v2");
});

// The live colours of the two themes the panel is checked on.
const THEMES = {
  ink: { popover: "#1f252d", fg: "#eeeeef", muted: "#96989c", dim: "#65696f", status: ["#f0705f", "#e5c07b", "#76a8ff", "#e58c9a", "#d9be82"] },
  gruvbox: { popover: "#1d2021", fg: "#ebdbb2", muted: "#a89984", dim: "#665c54", status: ["#fabd2f", "#83a598", "#b8bb26", "#cc241d", "#d79921", "#458588"] },
};
const apart = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

test("mix takes a ratio", () => {
  assert.equal(mix("#000000", "#ffffff", 0.2), "#333333");
  assert.equal(mix("#000000", "#ffffff"), "#808080");
});

test("readable lifts a grey to 4.5:1 on the selected card, and leaves a readable one", () => {
  for (const { popover, fg, muted, dim } of Object.values(THEMES)) {
    const card = mix(popover, fg, 0.095);
    for (const c of [muted, dim]) assert.ok(contrast(readable(c, card, fg), card) >= 4.5, c);
    assert.equal(readable(fg, card, fg), fg);
  }
});

test("freshColor: under an hour, under a day, older", () => {
  const steps = ["new", "today", "old"], now = 100 * 3600000;
  assert.equal(freshColor(now - 59 * 60000, now, steps), "new");
  assert.equal(freshColor(now - 3600000, now, steps), "today");
  assert.equal(freshColor(now - 24 * 3600000, now, steps), "old");
  assert.equal(freshColor(0, now, steps), "old");
});

test("farHues keeps every kind away from the status colours and from each other", () => {
  for (const [name, { status }] of Object.entries(THEMES)) {
    const avoid = status.map(hueOf);
    const out = farHues(avoid, 4);
    for (const [i, h] of out.entries())
      for (const other of [...avoid, ...out.slice(0, i)]) assert.ok(apart(h, other) >= 30, `${name}: ${h} by ${other}`);
    // The repo, picked first, is the farthest: well off the working amber and the P2 pill.
    for (const taken of avoid) assert.ok(apart(out[0], taken) >= 60, `${name}: repo ${out[0]} by ${taken}`);
  }
});

test("fromHue makes a colour of that hue", () => {
  for (const h of [0, 100, 215, 300]) assert.ok(apart(hueOf(fromHue(h)), h) < 2, `${h}: ${fromHue(h)}`);
});

test("spaceLine leaves out a repo that is the space's name", () => {
  assert.deepEqual(spaceLine({ repo: "ai-tax", space: "ai-tax", tab: "x" }), { repo: null, place: "ai-tax / x" });
  assert.deepEqual(spaceLine({ repo: "Herdr", space: "herdr", tab: "" }), { repo: null, place: "herdr" });
  assert.deepEqual(spaceLine({ repo: "ai-tax", space: "work", tab: "x" }), { repo: "ai-tax", place: "work / x" });
});

test("clipStart keeps the end, where the question is", () => {
  assert.equal(clipStart("short", 20), "short");
  const out = clipStart(`${"word ".repeat(30)}Merge it?`, 40);
  assert.ok(out.startsWith("…word") && out.endsWith("Merge it?") && out.length <= 40, out);
});

test("rowHeight counts the report up to 3 lines, the note and the reason", () => {
  const per = charsPerLine(486);
  assert.ok(per > 45 && per < 70, `${per}`);
  const h = (x) => rowHeight({ text: "x", ...x }, per);
  assert.equal(h({ text: "x".repeat(per * 10) }) - h({}), 2 * 19.5);
  assert.equal(h({ reason: "why" }) - h({}), 5 + 19);
  assert.equal(h({ note: "y".repeat(per * 2) }) - h({}), 5 + 2 * 20);
});

test("rowHeight in compact density: one report line", () => {
  const per = charsPerLine(486), long = { text: "x".repeat(per * 10) };
  assert.equal(rowHeight(long, per) - rowHeight(long, per, 1), 2 * 19.5);
});

const rowsOf = (items) => items.map((i) => (i.row ? i.row.address : `#${i.group.repo}${i.folded ? "+" : ""}`));
const two2 = [{ repo: "a", rows: [{ address: "1" }, { address: "2" }] }, { repo: "b", rows: [{ address: "3" }] }];

test("listItems: a heading per group, then its rows", () => {
  assert.deepEqual(rowsOf(listItems(two2)), ["#a", "1", "2", "#b", "3"]);
  assert.deepEqual(rowsOf(listItems([{ repo: "", rows: two2[0].rows }])), ["1", "2"]);
});

test("scrollTo keeps the chosen item in sight, with room for the stuck heading", () => {
  const items = listItems(two2), size = () => 10;
  assert.equal(scrollTo(items, 0, 2, size, 30), 0);
  // From a row on, its heading is stuck on top and takes room too.
  assert.equal(scrollTo(items, 0, 4, size, 30), 3);
  assert.equal(scrollTo(items, 0, 2, size, 20), 2);
  // Scrolling up shows the heading above the first row of a group.
  assert.equal(scrollTo(items, 4, 1, size, 30), 0);
});

const mixed = [{ address: "w", status: "working" }, { address: "i", status: "idle" }];
const shownOf = (items) => items.filter((i) => i.row).map((i) => i.row.address);
const fold = (rows, by, opts) => listItems(sections(rows, by, opts));

test("sections: working folds into one line in the flat list and by status", () => {
  assert.deepEqual(rowsOf(fold(mixed, "none")), ["#working+", "i"]);
  assert.deepEqual(rowsOf(fold(mixed, "status")), ["#idle", "i", "#working+"]);
  assert.deepEqual(shownOf(fold([mixed[1]], "none")), ["i"]);
});

test("sections: unfolded by hand, or by a filter; other groupings start open", () => {
  const open = new Map([["none:working", false]]);
  assert.deepEqual(rowsOf(fold(mixed, "none", { folds: open })), ["#working", "w", "#other", "i"]);
  assert.deepEqual(rowsOf(fold(mixed, "none", { filtered: true })), ["w", "i"]);
  assert.deepEqual(shownOf(fold(mixed.map((r) => ({ ...r, repo: "working" })), "repo")), ["w", "i"]);
  const shut = new Map([["repo:a", true]]);
  assert.deepEqual(rowsOf(fold([{ address: "1", repo: "a" }], "repo", { folds: shut })), ["#a+"]);
});

test("foldKey: unfolds everything, else folds the chosen row's group", () => {
  const next = (folds, by, rows, chosen) => [...foldKey(folds, sections(rows, by, { folds }), by, chosen)];
  assert.deepEqual(next(new Map(), "none", mixed, mixed[1]), [["none:working", false]]);
  assert.deepEqual(next(new Map([["none:working", false]]), "none", mixed, mixed[1]), [["none:working", true]]);
  const rows = [{ address: "1", repo: "a" }, { address: "2", repo: "b" }];
  assert.deepEqual(next(new Map(), "repo", rows, rows[1]), [["repo:b", true]]);
});

test("contextOf reads the percentage off the agent's status bar", () => {
  assert.equal(contextOf("text\n  me · Opus 5.6·high ctx 395 000 / 500 000 tok $9.64"), 79);
  assert.equal(contextOf("│ ~/repo:main   339.6K (81%) · 99.8% cache │\nctrl+p commands"), 81);
  assert.equal(contextOf("The disk is 79% full."), null);
  assert.equal(contextOf("ctx 1 000 / 0 tok"), null);
  // Only the bars at the bottom count, not one quoted higher up.
  assert.equal(contextOf(`ctx 1 / 2 tok\n${"line\n".repeat(12)}`), null);
});

test("rowHeight makes room for the context bar", () => {
  const per = charsPerLine(486);
  assert.equal(rowHeight({ text: "x", ctx: 0 }, per) - rowHeight({ text: "x" }, per), 7);
  assert.equal(rowHeight({ text: "x", ctx: null }, per), rowHeight({ text: "x" }, per));
});

test("noteStatus marks a change of status, not the first sight of a session", () => {
  const seen = new Map(), at = (status, now) => noteStatus(seen, [{ address: "a", status }], now);
  assert.equal(at("working", 1000), false);
  assert.ok(!justChanged(seen, "a", 1000));
  assert.equal(at("done", 5000), true);
  assert.equal(at("done", 6000), false);
  assert.ok(justChanged(seen, "a", 5000 + HIGHLIGHT_MS - 1));
  assert.ok(!justChanged(seen, "a", 5000 + HIGHLIGHT_MS));
  assert.ok(!justChanged(seen, "b", 0));
});

test("chipHue: each chip the colour of what it filters", () => {
  const hues = { prio: ["p1", "p2", "p3", "p4"], status: { blocked: "b", working: "w", done: "d", idle: "i" }, here: "h", tier: "t", recent: "r", old: "o" };
  const of = (token) => chipHue(token, hues);
  assert.deepEqual(["p:1", "p:4", "p:-"].map(of), ["p1", "p4", "o"]);
  assert.deepEqual(["st:blocked", "st:done", "st:idle", "-working"].map(of), ["b", "d", "i", "w"]);
  assert.deepEqual(["s:.", "t:2", "age:>1h", "age:>1d", "tp:x"].map(of), ["h", "t", "r", "o", "o"]);
});

test("status and tier chips add up like the priorities", () => {
  assert.equal(toggleToken("st:idle x", "st:done"), "x st:done,idle");
  assert.equal(toggleToken("st:done,idle", "st:done"), "st:idle");
  assert.equal(toggleToken("t:1", "t:2"), "t:1,2");
  assert.ok(hasToken("st:done,idle", "st:idle") && hasToken("t:1,2", "t:2") && !hasToken("t:1", "t:2"));
  const rows = [{ status: "idle", tier: 1 }, { status: "done", tier: 2 }];
  assert.deepEqual(chipCounts(rows, "st:idle", ["st:idle", "st:done"], { now: NOW }), [1, 1]);
  assert.deepEqual(chipCounts(rows, "t:1", ["t:1", "t:2"], { now: NOW }), [1, 1]);
});

test("negate: each chip token and its opposite", () => {
  for (const [a, b] of [["p:1", "-p:1"], ["t:2", "-t:2"], ["s:.", "-s:."], ["st:done", "-done"], ["st:working", "-working"]]) {
    assert.equal(negate(a), b);
    assert.equal(negate(b), a);
  }
  assert.equal(negate("p:-"), "-p:-");
  assert.equal(negate("age:>1d"), null);
});

test("negated tokens filter rows out, apart from p:- which is the unrated", () => {
  const q = parseQuery("-p:1,2 -t:1 -s:tax -p: x");
  assert.deepEqual([q.noPrio, q.noTier, q.noSpaces, q.prio, q.text], [["1", "2"], ["1"], ["tax"], [], "x"]);
  const ids = (f, here) => select(some, f, { here, now: NOW }).map((r) => r.address);
  assert.deepEqual(ids("-p:1"), ["b", "c"]);
  assert.deepEqual(ids("-p:-"), ["a", "c"]);
  assert.deepEqual(ids("-s:.", "s2"), ["a"]);
  assert.deepEqual(ids("-s:."), ["a", "b", "c"]);
});

test("toggleToken: a token and its negation replace each other", () => {
  assert.equal(toggleToken("p:1,2", "-p:1"), "p:2 -p:1");
  assert.equal(toggleToken("p:2 -p:1", "p:1"), "p:1,2");
  assert.equal(toggleToken("-p:1", "-p:2"), "-p:1,2");
  assert.equal(toggleToken("-done x", "st:done"), "x st:done");
  assert.equal(toggleToken("st:done x", "-done"), "x -done");
  assert.equal(toggleToken("-working", "st:working"), "st:working");
  assert.equal(toggleToken("s:.", "-s:."), "-s:.");
  assert.ok(hasToken("-p:1,2", "-p:2") && !hasToken("-p:1", "p:1"));
});

test("chipCounts counts a negated chip as what it leaves", () => {
  assert.deepEqual(chipCounts(some, "-p:1", ["p:1", "-p:1", "-p:2"], { now: NOW }), [1, 2, 1]);
});

test("cycleAge: over an hour, a day, a week, off; the chip shows the one set", () => {
  assert.equal(cycleAge("x"), "x age:>1h");
  assert.equal(cycleAge("x age:>1h"), "x age:>1d");
  assert.equal(cycleAge("age:>1d x"), "x age:>7d");
  assert.equal(cycleAge("x age:>7d"), "x");
  // One typed by hand is turned off.
  assert.equal(cycleAge("age:>3d"), "");
  assert.equal(ageToken("x AGE:>7d"), "age:>7d");
  assert.equal(ageToken("x"), null);
});

test("hasFilter: anything in the box, spaces aside", () => {
  assert.ok(hasFilter("p:1") && hasFilter(" x "));
  assert.ok(!hasFilter("") && !hasFilter("  "));
});

test("topics: a name with spaces or commas is one tp: word, through parse, toggle and count", () => {
  assert.equal(topicSlug(" GapQ paper, v2 "), "gapq-paper-v2");
  const rows = [{ topic: "gapq paper" }, { topic: "gapq paper" }, { topic: "billing" }, { topic: "" }, {}];
  assert.deepEqual(topTopics(rows, 4), [["gapq-paper", "gapq paper"], ["billing", "billing"]]);
  assert.equal(topTopics(rows, 1).length, 1);
  assert.deepEqual(select(rows, "tp:gapq-paper"), rows.slice(0, 2));
  assert.deepEqual(select(rows, "-tp:gapq-paper"), rows.slice(2));
  assert.equal(toggleToken("tp:billing", "tp:gapq-paper"), "tp:billing,gapq-paper");
  assert.ok(hasToken("tp:billing,gapq-paper", "tp:gapq-paper"));
  assert.deepEqual(chipCounts(rows, "tp:billing", ["tp:gapq-paper", "tp:billing"], { now: NOW }), [2, 1]);
});

test("foldChips: a narrow panel hides the rare ones, never one that is on", () => {
  const groups = [[["s:.", "here"], ["t:1", "T1"]], [["p:1", "P1"], ["p:3", "P3"]], [["tp:x", "x"]]];
  const shown = (x) => foldChips(groups, { narrow: true, more: false, filter: "", ...x });
  assert.deepEqual(shown({}), { groups: [[["s:.", "here"]], [["p:1", "P1"]], []], hidden: 3 });
  assert.deepEqual(shown({ filter: "-p:3 tp:x" }).groups.flat().map(([t]) => t), ["s:.", "p:1", "p:3", "tp:x"]);
  assert.deepEqual(shown({ more: true }), { groups, hidden: 3 });
  assert.deepEqual(shown({ narrow: false }), { groups, hidden: 0 });
});

test("chipTip: the token, and its key or how to negate it", () => {
  assert.equal(chipTip("s:."), "s:. · alt-s · alt/right-click: -s:.");
  assert.equal(chipTip("-working"), "-working · alt-w · alt/right-click: st:working");
  assert.equal(chipTip("age:>7d"), "age:>7d · click for the next age");
});

test("sections: a fold set by hand holds under a filter too; the filtered flat list has none", () => {
  const shut = new Map([["repo:a", true]]);
  assert.deepEqual(rowsOf(fold([{ address: "1", repo: "a" }], "repo", { folds: shut, filtered: true })), ["#a+"]);
  const flat = sections(mixed, "none", { filtered: true });
  assert.deepEqual([...foldKey(new Map(), flat, "none", mixed[0])], []);
});

test("screenText drops the status bars a narrow terminal cuts short", () => {
  for (const bar of [
    "feat/1-x @main ~2 ?2 MERGE-ONLY! #1 PR…",
    "me@example.com · team Opus 5.6·medium ctx ~49 73…",
    "S 110  A 27  M 19/27  mem 39 │ me@example.com",
  ]) assert.equal(screenText(`Real line.\n${bar}`), "Real line.", bar);
  assert.equal(screenText("Ask @anna ~5 min before."), "Ask @anna ~5 min before.");
});

test("sections: a session that starts working stays visible while it is the chosen one", () => {
  const rows = [{ address: "a", status: "idle" }, { address: "b", status: "working" }, { address: "w", status: "working" }, { address: "c", status: "idle" }];
  for (const by of ["none", "status"]) {
    const shown = shownOf(listItems(sections(rows, by, { selected: "b" })));
    assert.ok(shown.includes("b") && !shown.includes("w"), `${by}: ${shown}`);
    assert.equal(shown[indexOf(shown.map((address) => ({ address })), "b", 1)], "b");
  }
  // One folded by hand earlier keeps it too: only the folding itself may move the choice.
  const shut = new Map([["none:working", true]]);
  assert.ok(shownOf(listItems(sections(rows, "none", { folds: shut, selected: "b" }))).includes("b"));
});

const PROSE = ["Processed 4M (92%) of the rows. Should I continue?", "Deduplicated 12K (30%) entries, merge it?", "Throughput is now 85 tok/s."];

test("screenText keeps prose with token counts, percentages and speeds", () => {
  for (const line of [...PROSE, "The hit rate is 99% cache", "Type ctrl+p commands to open the list."]) assert.equal(screenText(line), line);
  for (const bar of ["32.3s · 229.3 tok/s", "339.6K (79%)  ctrl+p commands", "339.6K (79%) · 99.8% cache"])
    assert.equal(screenText(`Real line.\n${bar}`), "Real line.", bar);
});

test("contextOf reads no context from prose", () => {
  for (const line of [...PROSE, "Kept 3K (45%) of them.", "  ⏵⏵ bypass permissions on"]) assert.equal(contextOf(line), null, line);
  assert.equal(contextOf("  339.6K (79%)  ctrl+p commands   "), 79);
});

test("hueOf is null for a colour that is not #rrggbb, and farHues is not asked about it", () => {
  for (const c of ["red", "#fff", undefined]) assert.equal(hueOf(c), null);
  assert.deepEqual(farHues([hueOf("red"), 0], 1), [180]);
});

test("chipLabel: ¬ for a negated chip, but not a second minus on -working", () => {
  assert.equal(chipLabel("p:1", "P1", true), "¬ P1");
  assert.equal(chipLabel("-working", "−work", true), "working");
  assert.equal(chipLabel("-working", "−work", false), "−work");
});

const tile = { text: "Long report.", next: "Say whether to merge.", note: "n", reason: "why", ctx: 50 };
const partsOf = (opts, r = tile) => {
  const p = tileParts(r, opts);
  return [p.next, p.text, p.lines, p.note, p.reason];
};

test("tileParts: compact shows only the next line, the chosen tile and comfortable the long form", () => {
  assert.deepEqual(partsOf({ compact: true, page: true }), ["Say whether to merge.", null, 1, "n", ""]);
  const long = ["Say whether to merge.", "Long report.", 3, "n", "why"];
  assert.deepEqual(partsOf({ compact: true, on: true, page: true }), long);
  assert.deepEqual(partsOf({ compact: false, page: true }), long);
  // Note and reason are the page's; the popup says the reason in its footer.
  assert.deepEqual(partsOf({ compact: false }), ["Say whether to merge.", "Long report.", 3, "", ""]);
});

test("tileParts: without a next line the report stands in", () => {
  const r = { text: "Long report." };
  assert.deepEqual(partsOf({ compact: true }, r), ["", "Long report.", 1, "", ""]);
  assert.deepEqual(partsOf({ compact: false }, { text: "" }), ["", "", 3, "", ""]);
  // Long form with a next line and nothing said: no empty "…" under it.
  assert.deepEqual(partsOf({ compact: false }, { next: "x" }), ["x", null, 3, "", ""]);
});

test("rowHeight: the next line is one line, two on the chosen tile", () => {
  const per = charsPerLine(486), next = "x".repeat(per + 5);
  const h = (x) => rowHeight(x, per);
  assert.equal(h({ next, text: null }), h({ text: "x" }));
  assert.equal(h({ next, text: "x" }) - h({ text: "x" }), 5 + 19.5);
  assert.equal(h({ next, wrap: 2, text: "x" }) - h({ text: "x" }), 5 + 2 * 19.5);
});

const labels = { next: " Say a or b. ", "decide.pick": "b", "decide.reason": "cheapest", "decide.persona": "founder", "decide.human": "0", "decide.conf": "high" };

test("adviceOf: line breaks and runs of space in a label become one space", () => {
  assert.equal(adviceOf({ next: " a\n b\t c ", "decide.reason": "x\ny" }).next, "a b c");
  assert.equal(adviceOf({ "decide.reason": "x\ny" }).why, "x y");
});

test("adviceOf: labels as flat strings; only a, b or c is a pick", () => {
  assert.deepEqual(adviceOf(labels), { next: "Say a or b.", pick: "b", persona: "founder", why: "cheapest", human: "0", src: "" });
  assert.deepEqual(adviceOf(undefined), { next: "", pick: "", persona: "", why: "", human: "", src: "" });
  for (const bad of ["none", "d", "ab"]) assert.equal(adviceOf({ "decide.pick": bad }).pick, "", bad);
});

test("suggestionOf: the pick and the persona's line, or 'you decide'; nothing without a pick", () => {
  assert.deepEqual(suggestionOf(adviceOf(labels)), { pick: "b", line: "founder: cheapest" });
  assert.deepEqual(suggestionOf(adviceOf({ ...labels, "decide.human": "1" })), { pick: "b", line: "you decide" });
  assert.deepEqual(suggestionOf(adviceOf({ "decide.pick": "none", "decide.human": "1" })), { pick: "", line: "you decide" });
  assert.deepEqual(suggestionOf(adviceOf({ "decide.pick": "a", "decide.reason": "why" })), { pick: "a", line: "why" });
  assert.equal(suggestionOf(adviceOf({ "decide.pick": "none", "decide.reason": "no options" })), null);
  assert.equal(suggestionOf({}), null);
});

test("decide: tokens: auto is a pick the persona may take, human one for you", () => {
  const rows = [
    { address: "auto", ...adviceOf(labels) },
    { address: "human", ...adviceOf({ ...labels, "decide.human": "1" }) },
    { address: "unsaid", ...adviceOf({ "decide.pick": "a" }) },
    { address: "plain" },
  ];
  assert.deepEqual(rows.map(decideOf), ["auto", "human", "", ""]);
  const ids = (f) => select(rows, f).map((r) => r.address);
  assert.deepEqual(ids("decide:auto"), ["auto"]);
  assert.deepEqual(ids("decide:human"), ["human"]);
  assert.deepEqual(ids("decide:auto,human"), ["auto", "human"]);
  assert.deepEqual(ids("-decide:human"), ["auto", "unsaid", "plain"]);
  // Half typed: dropped, neither a filter nor free text.
  for (const f of ["decide:", "decide:au"]) assert.deepEqual([parseQuery(f).text, ids(f).length], ["", 4], f);
});

test("the suggestion is a row of its own, counted in the height", () => {
  const per = charsPerLine(486), parts = tileParts({ text: "x", pick: "a" }, { compact: true });
  assert.deepEqual(parts.suggest, { pick: "a", line: "" });
  assert.equal(rowHeight(parts, per, 1) - rowHeight({ ...parts, suggest: null }, per, 1), 5 + 20);
});

test("nextLines: the chosen tile takes the second line before the estimate is full", () => {
  // Words wrap early and letters differ in width: a sentence just under a line's estimate may not fit.
  assert.equal(nextLines("x".repeat(75), 2, 80), 2);
  assert.equal(nextLines("x".repeat(68), 2, 80), 1);
  assert.equal(nextLines("x".repeat(90), 2, 50), 2);
  // The others are one line, cut with "…".
  assert.equal(nextLines("x".repeat(90), 1, 80), 1);
});

test("flowStep: a reply in the session opened from Feed moves to the first waiting row", async () => {
  const { flowStep, FLOW_WINDOW_MS } = await import("../mods/feed/model.js");
  const shown = [{ address: "a", status: "blocked" }, { address: "b", status: "working" }, { address: "c", status: "idle" }];
  const follow = { address: "a", was: "blocked", at: 1000 };
  const live = (status, focused = true) => [{ address: "a", status, focused }];
  assert.deepEqual(flowStep(follow, live("working"), shown, { now: 2000 }), { go: "c" });
  // Right after opening, the host may not have moved the keyboard there yet.
  assert.equal(flowStep(follow, live("blocked", false), shown, { now: 1004 }), null);
  // Still waiting: nothing yet.
  assert.equal(flowStep(follow, live("blocked"), shown, { now: 2000 }), null);
  // Moved to another terminal, a field has the keyboard, too late, nothing followed, gone: stop following.
  assert.deepEqual(flowStep(follow, live("working", false), shown, { now: 2000 }), { stop: "switched" });
  assert.equal(flowStep(follow, live("working"), shown, { now: 2000, busy: true }), null);
  assert.deepEqual(flowStep(follow, live("working"), shown, { now: 1000 + FLOW_WINDOW_MS + 1 }), { stop: "late" });
  assert.equal(flowStep(null, live("working"), shown, { now: 2000 }), null);
  assert.deepEqual(flowStep(follow, [], shown, { now: 2000 }), { stop: "gone" });
  // Opened while already working: not a reply.
  assert.deepEqual(flowStep({ ...follow, was: "working" }, live("working"), shown, { now: 2000 }), { stop: "working" });
  // Nothing left to answer.
  assert.deepEqual(flowStep(follow, live("working"), [shown[0], shown[1]], { now: 2000 }), { done: true });
});

test("holds: the keyboard's terminal is exactly this address", async () => {
  const { holds } = await import("../mods/feed/model.js");
  assert.equal(holds({ terminal: "t5", shown: null }, "t5"), true);
  assert.equal(holds({ terminal: "lukasz-workstation/t7z" }, "lukasz-workstation/t7z"), true);
  assert.equal(holds({ terminal: "t6" }, "t5"), false);
  assert.equal(holds(null, "t5"), false);
  // The same id on two machines is two sessions.
  assert.equal(holds({ terminal: "t60" }, "lukasz-workstation/t60"), false);
  assert.equal(holds({ terminal: "lukasz-workstation/t60" }, "t60"), false);
  // A shown replacement has the keyboard, not the pane's own terminal.
  assert.equal(holds({ terminal: "t5", shown: "t9" }, "t5"), false);
  assert.equal(holds({ terminal: "t5", shown: "t9" }, "t9"), true);
  // `agent` names some agent even when the keyboard is elsewhere.
  assert.equal(holds({ terminal: "t6", agent: "t5" }, "t5"), false);
  assert.equal(holds({ terminal: null, agent: "t5" }, "t5"), false);
});

test("flowBlock: each input alone keeps flow from jumping", async () => {
  const { flowBlock } = await import("../mods/feed/model.js");
  const ok = { flow: true, asking: false, noting: false, typing: false, active: true, focused: { terminal: "t5" }, from: "t5", status: "working", userSentSince: true, draft: false };
  assert.equal(flowBlock(ok), null);
  const cases = [
    [{ flow: false }, "off"], [{ asking: true }, "asking"], [{ noting: true }, "noting"], [{ typing: true }, "typing"],
    [{ active: false }, "inactive"], [{ focused: { terminal: "t6" } }, "switched"], [{ focused: null }, "switched"],
    [{ status: "blocked" }, "not working"], [{ status: undefined }, "not working"], [{ userSentSince: false }, "no message"],
    [{ draft: true }, "draft"], [{ draft: null }, "draft"],
  ];
  for (const [change, why] of cases) assert.equal(flowBlock({ ...ok, ...change }), why);
  // alt-d / alt-p: pressed in Feed, on a session in any state.
  const settle = { ...ok, settle: true, typing: true, status: "idle", userSentSince: false, draft: null };
  assert.equal(flowBlock(settle), null);
  for (const [change, why] of cases.slice(0, 3)) assert.equal(flowBlock({ ...settle, ...change }), why);
  assert.equal(flowBlock({ ...settle, active: false }), "inactive");
  assert.equal(flowBlock({ ...settle, focused: { terminal: "t6" } }), "switched");
});

test("flowNext: the first row not working, not the one left, not just settled", async () => {
  const { flowNext } = await import("../mods/feed/model.js");
  const shown = [{ address: "a", status: "idle" }, { address: "b", status: "working" }, { address: "c", status: "done" }, { address: "d", status: "idle" }];
  assert.equal(flowNext(shown, "a").address, "c");
  assert.equal(flowNext(shown, "a", ["a", "c"]).address, "d");
  assert.equal(flowNext(shown, "a", ["a", "c", "d"]), undefined);
});

test("userSentSince: only what a person wrote after the session was opened", async () => {
  const { userSentSince } = await import("../mods/feed/model.js");
  const at = Date.parse("2026-12-31T10:00:00.000Z");
  const entry = (more) => JSON.stringify({ type: "user", origin: { kind: "human" }, timestamp: "2026-12-31T10:00:05.000Z", message: { content: "go on" }, ...more });
  assert.equal(userSentSince(`cut {"x\n${entry({})}`, at), true);
  assert.equal(userSentSince(entry({ message: { content: [{ type: "text", text: "see this" }] } }), at), true);
  for (const no of [
    { timestamp: "2026-12-31T09:59:59.000Z" },
    { origin: { kind: "task-notification" }, message: { content: "<task-notification>x" } },
    { origin: undefined },
    { isMeta: true },
    { isSidechain: true },
    { isCompactSummary: true },
    { message: { content: [{ type: "tool_result", content: "yes" }] } },
    { message: { content: '<hc from="t1">do it' } },
    { message: { content: "  " } },
    { type: "assistant" },
  ]) assert.equal(userSentSince(entry(no), at), false, JSON.stringify(no));
  assert.equal(userSentSince("", at), false);
});

test("inputDraft: whether Claude Code's input box holds unsent text", async () => {
  const { inputDraft } = await import("../mods/feed/model.js");
  const screen = (...box) => ["❯ an earlier message", "working…", "──────────── b (Branch 2) ─", ...box, "────────────", "  main @main"].join("\n");
  assert.equal(inputDraft(screen("❯\u00a0")), false);
  assert.equal(inputDraft(screen("❯\u00a0and one more thing")), true);
  assert.equal(inputDraft(screen("❯ ", "  second line")), true);
  // No box (a permission dialog, another program), or cut off: not known.
  assert.equal(inputDraft("Do you want to proceed?\n❯ 1. Yes\n  2. No"), null);
  assert.equal(inputDraft("────\n❯ typed"), null);
  assert.equal(inputDraft(""), null);
});

test("prioLook: on ink and gruvbox the edge reads at 3:1 and the name at 4.5:1", () => {
  // P1..P3 are ansi1, ansi3, ansi4 (prio.js), P4 the dim grey.
  const pills = { ink: ["#e58c9a", "#d9be82", "#91b6ee"], gruvbox: ["#cc241d", "#d79921", "#458588"] };
  for (const [theme, { popover, fg, dim }] of Object.entries(THEMES)) {
    // The chosen card, the lightest of the three surfaces: what reads there reads on all.
    const card = mix(popover, fg, 0.095);
    for (const color of [...pills[theme], dim]) {
      const { edge, name } = prioLook(color, card, fg);
      assert.ok(contrast(edge, card) >= 3, `${theme} edge ${color}: ${edge}`);
      assert.ok(contrast(name, card) >= 4.5, `${theme} name ${color}: ${name}`);
      assert.notEqual(name, fg);
    }
  }
});

test("cardBorder: selection and marks are thicker than a priority, unrated stays neutral", () => {
  const c = { edge: "#111111", accent: "#222222", half: "#333333", surface: "#444444" };
  assert.deepEqual(cardBorder({ ...c, on: true, marked: true }), { width: 2, color: c.accent });
  assert.deepEqual(cardBorder({ ...c, on: false, marked: true }), { width: 2, color: c.half });
  assert.deepEqual(cardBorder({ ...c, on: false, marked: false }), { width: 1, color: c.edge });
  assert.deepEqual(cardBorder({ ...c, edge: undefined, on: false, marked: false }), { width: 1, color: c.surface });
});

test("draftOf: a screen that took too long to arrive says nothing about the input box", () => {
  const empty = "────\n❯ \n────";
  assert.equal(draftOf(empty, 20), false);
  // Keys typed while it was on its way aren't on it.
  assert.equal(draftOf(empty, 8000), null);
  assert.equal(draftOf(empty, 301), null);
});

test("flowStep: the watch for a reply ends with the first working turn", () => {
  const shown = [{ address: "b", status: "idle" }];
  const follow = { address: "a", was: "idle", at: 1000, worked: true };
  const live = (status) => [{ address: "a", status, focused: true }];
  assert.deepEqual(flowStep(follow, live("done"), shown, { now: 9000 }), { stop: "over" });
  // Latched: a later self-wake finds it over, so does a cancelled proof.
  assert.deepEqual(flowStep({ ...follow, worked: false, over: true }, live("working"), shown, { now: 60000 }), { stop: "over" });
  assert.deepEqual(flowStep(follow, live("working"), shown, { now: 9000 }), { go: "b" });
});

test("proofFrom: the message must belong to the working spell on now", () => {
  const at = Date.parse("2026-12-31T10:00:00.000Z");
  const sent = JSON.stringify({ type: "user", origin: { kind: "human" }, timestamp: "2026-12-31T10:00:05.000Z", message: { content: "go" } });
  // The reply's own turn: working since about the moment it was sent.
  assert.equal(userSentSince(sent, proofFrom(at, at + 5400)), true);
  // A turn too short to be seen, then a background task wakes the agent minutes later.
  assert.equal(userSentSince(sent, proofFrom(at, at + 180000)), false);
  // No time from the host: from when it was opened.
  assert.equal(proofFrom(at, null), at);
});

// Snooze: a local time label, a picker's text, waking, the woken on top.
const at = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();

test("stampISO and wakeAt: local minutes, a date alone is the start of its day", () => {
  assert.equal(stampISO(at(2027, 1, 5, 9, 7)), "2027-01-05T09:07");
  assert.equal(wakeAt("2027-01-05T09:07"), at(2027, 1, 5, 9, 7));
  assert.equal(wakeAt("2027-01-05"), at(2027, 1, 5));
  assert.equal(wakeAt(""), null);
  assert.equal(wakeAt("soon"), null);
});

test("snoozeUntil: presets, spans, weekdays, a clock time, a date; anything else is null", () => {
  const fri = at(2027, 1, 1, 10, 30); // a Friday
  assert.equal(snoozeUntil("1", fri), at(2027, 1, 1, 11, 30));
  assert.equal(snoozeUntil("3", fri), at(2027, 1, 1, 13, 30));
  assert.equal(snoozeUntil("e", fri), at(2027, 1, 1, 18));
  assert.equal(snoozeUntil("e", at(2027, 1, 1, 19)), at(2027, 1, 2, 9));
  assert.equal(snoozeUntil("t", fri), at(2027, 1, 2, 9));
  assert.equal(snoozeUntil("w", fri), at(2027, 1, 4, 9));
  assert.equal(snoozeUntil("w", at(2027, 1, 4, 8)), at(2027, 1, 11, 9));
  assert.equal(snoozeUntil("m", fri), at(2027, 1, 8, 10, 30));
  assert.equal(snoozeUntil("2h", fri), at(2027, 1, 1, 12, 30));
  assert.equal(snoozeUntil("45m", fri), at(2027, 1, 1, 11, 15));
  assert.equal(snoozeUntil("3d", fri), at(2027, 1, 4, 10, 30));
  assert.equal(snoozeUntil(" PN ", fri), at(2027, 1, 4, 9));
  assert.equal(snoozeUntil("śr", fri), at(2027, 1, 6, 9));
  assert.equal(snoozeUntil("pt", fri), at(2027, 1, 8, 9));
  assert.equal(snoozeUntil("15:30", fri), at(2027, 1, 1, 15, 30));
  assert.equal(snoozeUntil("9:00", fri), at(2027, 1, 2, 9));
  assert.equal(snoozeUntil("2027-01-15", fri), at(2027, 1, 15, 9));
  for (const now of ["0", "teraz", "now"]) assert.equal(snoozeUntil(now, fri), fri, now);
  for (const bad of ["", "x", "0h", "25:00", "2026-12-01", "h"]) assert.equal(snoozeUntil(bad, fri), null, bad);
});

test("isSnoozed and wakeDue: a timed label wakes once due; a date-only one hides by day and never wakes", () => {
  const now = at(2027, 1, 1, 12);
  assert.equal(isSnoozed({ snooze: "2027-01-01T13:00" }, now), true);
  assert.equal(isSnoozed({ snooze: "2027-01-01T11:00" }, now), false);
  assert.equal(isSnoozed({ snooze: "2027-01-02" }, now), true);
  assert.equal(isSnoozed({ snooze: "2027-01-01" }, now), false);
  assert.equal(isSnoozed({}, now), false);
  assert.equal(wakeDue({ snooze: "2027-01-01T11:00" }, now), true);
  assert.equal(wakeDue({ snooze: "2027-01-01T13:00" }, now), false);
  assert.equal(wakeDue({ snooze: "2026-12-20" }, now), false);
  assert.equal(wakeDue({}, now), false);
});

test("live hides a timed snooze until its minute", () => {
  const r = [{ address: "later", snooze: "2027-01-01T13:00" }, { address: "past", snooze: "2027-01-01T11:00" }];
  assert.deepEqual(live(r, "2027-01-01", at(2027, 1, 1, 12)).map((x) => x.address), ["past"]);
});

test("visible: the page hides snoozed rows; st:snoozed shows only them", () => {
  const now = at(2027, 1, 1, 12);
  const rows = [{ address: "a" }, { address: "z", snooze: "2027-01-01T18:00" }, { address: "d", done: "2027-01-01" }];
  assert.deepEqual(visible(rows, "", now).map((r) => r.address), ["a"]);
  assert.deepEqual(visible(rows, "st:snoozed", now).map((r) => r.address), ["z"]);
  assert.deepEqual(visible(rows, "st:sn", now).map((r) => r.address), ["z"]);
  assert.equal(parseQuery("st:snoozed").snoozed, true);
  // The popup has no page filter: select itself keeps only the snoozed.
  assert.deepEqual(select(rows, "st:snoozed", { now }).map((r) => r.address), ["z"]);
  assert.deepEqual(parseQuery("st:snoozed").status, []);
});

test("wakeText: the time today, else day.month and time", () => {
  const now = at(2027, 1, 1, 12);
  assert.equal(wakeText(at(2027, 1, 1, 18), now), "18:00");
  assert.equal(wakeText(at(2027, 1, 4, 9, 5), now), "04.01 09:05");
});

test("pinWoken puts the woken rows in a group on top of any grouping", () => {
  const rows = [{ address: "a", repo: "r", status: "idle" }, { address: "w", repo: "r", status: "idle", woke: "2027-01-01T12:00" }];
  const flat = pinWoken(rows, "none");
  assert.deepEqual(flat.map((g) => [g.repo, g.rows.map((r) => r.address)]), [[WOKEN, ["w"]], ["", ["a"]]]);
  assert.deepEqual(pinWoken(rows, "repo").map((g) => g.repo), [WOKEN, "r"]);
  assert.deepEqual(pinWoken([rows[0]], "none").map((g) => g.repo), [""]);
  assert.equal(pinWoken(rows, "none", { folds: new Map([[`none:${WOKEN}`, true]]) })[0].folded, true);
});

test("dueReads reads what changed, what works in view, and the rest once a minute", () => {
  const reads = new Map();
  const at = (now, agents, near = []) => {
    const due = dueReads(reads, agents, (a) => `${a.status}|${a.title ?? ""}`, new Set(near), now).map((a) => a.address);
    for (const a of due) reads.get(a).at = now;
    return due;
  };
  const t0 = 1_000_000;
  const idle = { address: "a", status: "idle" };
  const busy = { address: "b", status: "working" };
  assert.deepEqual(at(t0, [idle, busy]), ["a", "b"], "first sight");
  assert.deepEqual(at(t0 + 5000, [idle, busy]), ["a", "b"], "still settling");
  const t1 = t0 + SETTLE_MS;
  assert.deepEqual(at(t1, [idle, busy]), [], "nothing new");
  assert.deepEqual(at(t1, [idle, busy], ["a", "b"]), ["b"], "working and in view");
  assert.deepEqual(at(t1 + 5000, [idle, { ...busy, status: "done" }]), ["b"], "status changed");
  assert.deepEqual(at(t1 + 5000, [{ ...idle, title: "x" }]), ["a"], "what it shows changed");
  assert.equal(reads.has("b"), false, "a closed agent is forgotten");
  assert.deepEqual(at(t1 + 5000 + STALE_MS, [{ ...idle, title: "x" }]), ["a"], "once a minute");
});

test("dueReads asks again next round after a failed read", () => {
  const reads = new Map();
  const due = (now) => dueReads(reads, [{ address: "a", status: "idle" }], () => "same", new Set(), now).length;
  due(1_000_000);
  assert.equal(due(1_000_000 + SETTLE_MS), 1);
});

test("adviceOf carries the persona's file (decide.src)", () => {
  assert.equal(adviceOf({ "decide.src": " ~/.config/herdr/personas/coder.md " }).src, "~/.config/herdr/personas/coder.md");
  assert.equal(adviceOf({}).src, "");
});

test("cardBorder: the focused session's card wins with the thickest accent border", () => {
  const base = { on: false, marked: true, edge: "#e", accent: "#a", half: "#h", surface: "#s" };
  assert.deepEqual(cardBorder({ ...base, open: true }), { width: 3, color: "#a" });
  assert.deepEqual(cardBorder({ ...base, on: true }), { width: 2, color: "#a" });
});

test("ranks: #N in the order drawn, folded groups counted, woken first", () => {
  const list = [{ repo: WOKEN, rows: [{ address: "w" }] }, { repo: "working", folded: true, rows: [{ address: "x" }, { address: "y" }] }, { repo: "", rows: [{ address: "a" }] }];
  assert.deepEqual([...ranks(list)], [["w", 1], ["x", 2], ["y", 3], ["a", 4]]);
});

test("answerOf: how far decide now is, and for how long the card says it", () => {
  const now = 1000 * 1000, line = (label, after = 0, since = 0) => answerOf(label, since, now + after * 1000)?.line ?? null;
  for (const none of [undefined, "", "junk", "other 1000 x"]) assert.equal(answerOf(none, 0, now), null);
  assert.deepEqual(answerOf("writing 1000", 0, now), { running: true, line: "⚡ writing the answer…" });
  assert.deepEqual(answerOf("sending 1000 a, and test", 0, now), { running: true, line: "⚡ sending: a, and test" });
  assert.deepEqual(answerOf("sent 1000 a", 0, now), { running: false, line: "⚡ sent: a" });
  assert.equal(line("writing 1000", 201), null);
  assert.equal(line("sent 1000 a", 31), null);
  assert.equal(line("failed 1000 merge", 590), "⚡ not sent: merge");
  assert.equal(line("failed 1000 merge", 601), null);
  // The session worked or ended a turn since.
  assert.equal(line("failed 1000 merge", 60, now + 30000), null);
});

test("the answer's line takes the suggestion's place and height", () => {
  const row = { next: "n", pick: "a", human: "0", text: "t" };
  const plain = tileParts(row, { compact: false });
  const answer = { running: false, line: "⚡ sent: a" };
  const answered = tileParts({ ...row, answer }, { compact: false });
  assert.deepEqual([answered.suggest, answered.answer], [null, answer]);
  assert.equal(rowHeight(answered, 80), rowHeight(plain, 80));
});
