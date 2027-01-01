import { dayISO } from "./model.js";

const TYPES = { claude: "Claude", "claude-code": "Claude", codex: "Codex", agy: "Antigravity", antigravity: "Antigravity", opencode: "OpenCode", pi: "Pi", gemini: "Gemini" };

function agentType(t) {
  const app = t.status?.app;
  if (app) return TYPES[app] ?? app;
  const program = t.argv?.[0]?.split(/[\\/]/).at(-1);
  const launcher = t.labels?.where?.split(" / ").at(-1)?.match(/^(claude|codex|agy|antigravity|opencode|pi|gemini)(?=:| · )/i)?.[1];
  return TYPES[program] ?? TYPES[launcher?.toLowerCase()] ?? (t.labels?.prio || t.labels?.["prio.src"] ? "Unknown agent" : null);
}

function by(rows, key) {
  const counts = new Map();
  for (const row of rows) {
    const value = key(row);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
}

const projectKey = (name) => String(name ?? "").normalize("NFC").trim().toLowerCase().replace(/[-_\s]+/g, "-");

function projectMatcher(projects) {
  const index = (names) => {
    const map = new Map();
    for (const project of projects) {
      for (const name of names(project).map(projectKey).filter(Boolean)) {
        map.set(name, map.has(name) && map.get(name) !== project ? null : project);
      }
    }
    return map;
  };
  const spaces = index((p) => p.spaces);
  const repos = index((p) => p.repos);
  const names = index((p) => [p.folder, p.name, ...p.aliases]);
  return (t) => {
    const space = projectKey(t.labels?.where?.split(" / ")[0]);
    const folders = (t.foreground?.cwd || t.cwd || "").split(/[\\/]/).filter(Boolean).map(projectKey).reverse();
    const repo = folders.find((folder) => repos.get(folder));
    if (repo) return repos.get(repo).id;
    if (space !== "~" && spaces.get(space)) return spaces.get(space).id;
    if (names.get(space)) return names.get(space).id;
    const folder = folders.find((part) => names.get(part));
    return (names.get(folder) ?? spaces.get(space))?.id ?? null;
  };
}

function projectStats(projects, live, onDay) {
  const match = projectMatcher(projects);
  const partition = (rows) => {
    const groups = new Map();
    for (const row of rows) {
      const id = match(row);
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(row);
    }
    return groups;
  };
  const liveGroups = partition(live);
  const dayGroups = partition(onDay);
  const summarize = (id) => {
    const current = liveGroups.get(id) ?? [];
    const sessions = current.map((t) => {
      const tab = t.labels?.where?.split(" / ").at(-1)?.trim();
      const title = t.title?.replace(/^[^\p{L}\p{N}]+/u, "").trim();
      const name = t.labels?.short?.trim() || (tab && !/^\d+$/.test(tab) ? tab : title) || t.name || t.address;
      const prio = /^[1-4]$/.test(t.labels?.prio) ? Number(t.labels.prio) : null;
      return { address: t.address, name, prio, status: t.status?.state };
    }).sort((a, b) => (a.prio ?? 5) - (b.prio ?? 5) || a.name.localeCompare(b.name) || a.address.localeCompare(b.address));
    return {
      live: current.length,
      present: dayGroups.get(id)?.length ?? 0,
      working: current.filter((t) => t.status?.state === "working").length,
      blocked: current.filter((t) => t.status?.state === "blocked").length,
      types: by(current, (t) => t.agent),
      sessions,
    };
  };
  const ranked = [...projects].sort((a, b) => (a.tier ?? Infinity) - (b.tier ?? Infinity)
    || Number(/^Q\d+-\d+$/.test(b.goal)) - Number(/^Q\d+-\d+$/.test(a.goal))
    || a.name.localeCompare(b.name));
  return {
    rows: ranked.map((p) => ({ ...p, ...summarize(p.id) })),
    unmapped: summarize(null),
  };
}

export function sessionStats(snapshot, day, projects = []) {
  const sessions = [...new Map(snapshot.terminals.filter((t) => t.address).map((t) => [t.address, t])).values()]
    .map((t) => ({ ...t, agent: agentType(t) })).filter((t) => t.agent);
  const live = sessions.filter((t) => t.state === "live");
  const onDay = sessions.filter((t) => t.created_ms != null && dayISO(t.created_ms) <= day
    && (t.finished_ms != null ? dayISO(t.finished_ms) >= day : t.state === "live"));
  const host = (t) => t.address.includes("/") ? t.address.split("/")[0] : "local";
  return {
    live: live.length,
    present: onDay.length,
    started: onDay.filter((t) => dayISO(t.created_ms) === day).length,
    finished: onDay.filter((t) => t.finished_ms != null && dayISO(t.finished_ms) === day).length,
    dailyTypes: by(onDay, (t) => t.agent),
    liveTypes: by(live, (t) => t.agent),
    hosts: by(live, host),
    spaces: by(live, (t) => t.labels?.where?.split(" / ")[0] || "No space"),
    states: by(live, (t) => t.status?.state ?? "unknown"),
    unavailable: (snapshot.machines ?? []).filter((m) => m.state !== "connected").map((m) => m.name),
    projects: projectStats(projects, live, onDay),
  };
}
