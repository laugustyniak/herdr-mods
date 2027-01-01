import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sessionStats } from "../mods/feed/stats.js";

const at = (day, h = 12) => new Date(`${day}T${String(h).padStart(2, "0")}:00:00`).getTime();
const term = (address, more = {}) => ({ address, state: "live", created_ms: at("2027-01-01"), status: { app: "claude", state: "idle" }, ...more });
const project = (id, more = {}) => ({ id, name: id, folder: id, tier: null, status: "active", goal: "", spaces: [], repos: [], aliases: [], ...more });
const stats = (terminals, projects = [], day = "2027-01-01") => sessionStats({ terminals }, day, projects);

test("only terminals that run an agent count, each once", () => {
  const s = stats([term("t1"), term("t1"), term("t2", { status: null, argv: ["/usr/bin/codex"] }), term("t3", { status: null, argv: ["zsh"] })]);
  assert.equal(s.live, 2);
  assert.deepEqual(s.liveTypes, [["Claude", 1], ["Codex", 1]]);
});

test("a day counts sessions that started by then and had not finished before it", () => {
  const rows = [
    term("running", { created_ms: at("2026-12-30") }),
    term("ended-before", { state: "exited", created_ms: at("2026-12-30"), finished_ms: at("2026-12-31") }),
    term("ended-that-day", { state: "exited", created_ms: at("2026-12-30"), finished_ms: at("2027-01-01") }),
    term("started-that-day"),
    term("later", { created_ms: at("2027-01-02") }),
  ];
  const s = stats(rows);
  assert.deepEqual([s.live, s.present, s.started, s.finished], [3, 3, 1, 1]);
});

test("a repo folder beats the space; a name two projects share matches neither", () => {
  const projects = [project("a", { repos: ["my_repo"] }), project("b", { spaces: ["work"] }), project("c", { aliases: ["dup"] }), project("d", { aliases: ["dup"] })];
  const s = stats([
    term("t1", { cwd: "/home/x/my-repo/src", labels: { where: "work / tab" } }),
    term("t2", { cwd: "/home/x", labels: { where: "work / tab" } }),
    term("t3", { cwd: "/home/x/dup", labels: { where: "other / tab" } }),
  ], projects).projects;
  const live = Object.fromEntries(s.rows.map((p) => [p.id, p.live]));
  assert.deepEqual(live, { a: 1, b: 1, c: 0, d: 0 });
  assert.equal(s.unmapped.live, 1);
});

test("projects go by tier, their sessions by priority", () => {
  const s = stats([
    term("t1", { cwd: "/p/a", labels: { short: "low", prio: "3" } }),
    term("t2", { cwd: "/p/a", labels: { short: "none" } }),
    term("t3", { cwd: "/p/a", labels: { short: "top", prio: "1" }, status: { app: "claude", state: "blocked" } }),
  ], [project("z"), project("a", { tier: 2 }), project("m", { tier: 1 })]).projects;
  assert.deepEqual(s.rows.map((p) => p.id), ["m", "a", "z"]);
  assert.deepEqual(s.rows[1].sessions.map((r) => r.name), ["top", "low", "none"]);
  assert.equal(s.rows[1].blocked, 1);
});

test("servers that are not connected are named", () => {
  const s = sessionStats({ terminals: [term("box/t1")], machines: [{ name: "box", state: "connected" }, { name: "mac", state: "unreachable" }] }, "2027-01-01");
  assert.deepEqual(s.hosts, [["box", 1]]);
  assert.deepEqual(s.unavailable, ["mac"]);
});

test("stats-projects.py reads the frontmatter of MOC files only", () => {
  const root = mkdtempSync(join(tmpdir(), "feed-stats-"));
  try {
    mkdirSync(join(root, "shop"));
    writeFileSync(join(root, "shop", "MOC-Shop.md"), '---\ntitle: "MOC - Shop"\ntier: 1\nstatus: active\nherdr: [shop, "shop dev"]\nrepo:\n  - shop-api\n---\ntext\n');
    writeFileSync(join(root, "shop", "MOC-Plain.md"), "no frontmatter\n");
    writeFileSync(join(root, "shop", "note.md"), "---\ntitle: Note\n---\n");
    const script = new URL("../mods/feed/stats-projects.py", import.meta.url).pathname;
    const out = JSON.parse(execFileSync("python3", [script], { env: { ...process.env, HERDR_PRIO_PROJECTS: root } }));
    assert.equal(out.length, 1);
    assert.deepEqual(out[0], { id: "shop/MOC-Shop.md", name: "Shop", folder: "shop", tier: 1, status: "active", goal: "", spaces: ["shop", "shop dev"], repos: ["shop-api"], aliases: [] });
  } finally {
    rmSync(root, { recursive: true });
  }
});
