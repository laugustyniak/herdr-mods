import test from "node:test";
import assert from "node:assert/strict";
import { plain, clipSentences, lastAssistantText, screenText, repoOf, ago, order, groups, matches, indexOf, dayISO, triage, focusWords, focusHit } from "../mods/feed/model.js";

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
