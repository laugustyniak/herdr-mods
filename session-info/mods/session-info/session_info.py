#!/usr/bin/env python3
"""What one agent session is: prints one JSON object for the Session Info panel.

    session_info.py --app claude-code --pid 123 --cwd /repo [--argv '["claude"]']

Claude Code: foreground pid (or a child of it) -> <config dir>/sessions/<pid>.json
-> sessionId -> <config dir>/projects/*/<sessionId>.jsonl. Codex: the rollout file
the process holds open, else the newest rollout for the same cwd. Antigravity keeps
its conversations in protobufs, so only its account is read.

Transcripts reach tens of MB, so each one is parsed once and then only the bytes
appended since: accumulators are cached per file in ~/.cache/herdr-session-info.
The module runs from a file or from `python3 -c`, locally or on another machine,
with the standard library only.
"""
import argparse
import base64
import glob
import hashlib
import json
import os
import re
import shlex
import socket
import subprocess
import time

VERSION = 7
HOME = os.path.expanduser("~")
CACHE = os.environ.get("HERDR_SESSION_INFO_CACHE", os.path.join(HOME, ".cache", "herdr-session-info"))
LIMIT_FILES = 200

# --- small helpers -----------------------------------------------------------


def clip(text, n):
    text = text if isinstance(text, str) else ("" if text is None else str(text))
    text = text.strip()
    return text if len(text) <= n else text[: n - 1] + "…"


def read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def iso_ms(ts):
    """'2026-12-16T18:47:36.176Z' -> epoch ms, None when absent or malformed."""
    if not ts or not isinstance(ts, str):
        return None
    try:
        main, _, frac = ts.rstrip("Z").partition(".")
        t = time.strptime(main, "%Y-%m-%dT%H:%M:%S")
        ms = int((frac + "000")[:3]) if frac else 0
        import calendar

        return calendar.timegm(t) * 1000 + ms
    except ValueError:
        return None


def children(pid):
    out = []
    for stat in glob.glob("/proc/[0-9]*/stat"):
        try:
            with open(stat) as f:
                fields = f.read().rsplit(")", 1)[1].split()
            if int(fields[1]) == pid:
                out.append(int(stat.split("/")[2]))
        except (OSError, ValueError, IndexError):
            pass
    return out


def pid_tree(pid):
    """The pid first, then its descendants (an agent can run under a shell wrapper)."""
    seen, todo = [], [pid]
    while todo and len(seen) < 64:
        p = todo.pop(0)
        if p in seen:
            continue
        seen.append(p)
        todo.extend(children(p))
    return seen


def run(args, cwd, timeout=5):
    try:
        r = subprocess.run(args, cwd=cwd, capture_output=True, text=True, timeout=timeout)
        return r.stdout.strip() if r.returncode == 0 else None
    except (OSError, subprocess.SubprocessError):
        return None


# --- the incremental reader ----------------------------------------------------


def parse_incremental(path, kind, new_acc, feed):
    """Feed every complete JSONL line of `path` to `feed(acc, entry)`, starting where the
    cached accumulators stopped. A shrunk or replaced file is parsed from the start."""
    st = os.stat(path)
    key = hashlib.sha1(path.encode()).hexdigest()[:20]
    with open(path, "rb") as f:
        head = hashlib.sha1(f.readline(4096)).hexdigest()[:16]  # an in-place rewrite changes the first entry
    cache_path = os.path.join(CACHE, key + ".json")
    cached = read_json(cache_path)
    if (
        cached
        and cached.get("version") == VERSION
        and cached.get("kind") == kind
        and cached.get("ino") == st.st_ino
        and cached.get("head") == head
        and cached.get("offset", 0) <= st.st_size
    ):
        acc, offset = cached.get("acc") or new_acc(), cached.get("offset", 0)
    else:
        acc, offset = new_acc(), 0
    if offset < st.st_size:
        with open(path, "rb") as f:
            f.seek(offset)
            data = f.read()
        end = data.rfind(b"\n") + 1  # a half-written last line waits for the next call
        for raw in data[:end].splitlines():
            if not raw.strip() or raw.startswith(b'{"type":"api-request') or raw.startswith(b'{"type":"data-flow'):
                continue
            try:
                entry = json.loads(raw)
            except ValueError:
                continue
            if isinstance(entry, dict):
                try:
                    feed(acc, entry)
                except Exception:  # one odd entry must not stop the panel for this session
                    continue
        offset += end
        try:
            os.makedirs(CACHE, mode=0o700, exist_ok=True)
            tmp = "%s.%d.tmp" % (cache_path, os.getpid())
            with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
                json.dump({"version": VERSION, "kind": kind, "ino": st.st_ino, "head": head, "offset": offset, "acc": acc}, f)
            os.replace(tmp, cache_path)
        except OSError:
            pass
    return acc


# --- Claude Code -----------------------------------------------------------------

NOISE_PREFIXES = ("<task-notification>", "<local-command", "<system-reminder>", "<bash-", "Caveat:", "[Request interrupted")
COMMAND_RE = re.compile(r"<command-name>(.*?)</command-name>(?:.*?<command-args>(.*?)</command-args>)?", re.S)
# Session housekeeping, not instructions: never a "first instruction" or a user turn.
BUILTIN_COMMANDS = {"/clear", "/compact", "/resume", "/model", "/config", "/exit", "/login", "/logout", "/cost", "/context",
                    "/status", "/help", "/effort", "/fast", "/permissions", "/mcp", "/memory", "/doctor", "/hooks", "/agents",
                    "/plugin", "/ide", "/theme", "/usage", "/rename", "/export", "/rewind", "/add-dir", "/statusline"}
LAUNCH_ID_RE = re.compile(r"(?:\bID|agentId|task_id|shell_id)\s*[:=]\s*([A-Za-z0-9_-]{4,})")
STALE_MS = 24 * 3600 * 1000
NOTIFY_RE = re.compile(r"<tool-use-id>(.*?)</tool-use-id>.*?<status>(.*?)</status>", re.S)


def claude_acc():
    return {
        "first": None, "last_user": None, "last_agent": None, "user_turns": 0,
        "first_ts": None, "last_ts": None, "title": None, "model": None, "effort": None,
        "permission": None, "away": None, "compactions": 0, "hook_errors": 0, "hook_error": None,
        "cur_id": None, "cur_usage": None, "cur_model": None, "usage": {}, "context": None,
        "skills": {}, "agents": [], "open": {}, "files": [], "todos": None, "tools": 0,
        "skills_available": None, "agents_available": [], "mcp": [], "owner": None, "cwd": None,
    }


def human_text(entry):
    """The words a person typed in a user entry, or None for tool results and injected text."""
    if entry.get("isMeta") or entry.get("isCompactSummary") or entry.get("isVisibleInTranscriptOnly"):
        return None
    origin = entry.get("origin")
    if isinstance(origin, dict) and origin.get("kind") not in (None, "human"):
        return None
    msg = entry.get("message") if isinstance(entry.get("message"), dict) else {}
    content = msg.get("content")
    if isinstance(content, list):
        if any(isinstance(b, dict) and b.get("type") == "tool_result" for b in content):
            return None
        content = "\n".join(b.get("text") or "" for b in content if isinstance(b, dict) and b.get("type") == "text" and isinstance(b.get("text"), str))
    if not isinstance(content, str):
        return None
    text = content.strip()
    m = COMMAND_RE.search(text)
    if m and text.startswith("<command-"):
        name = m.group(1).strip()
        if name in BUILTIN_COMMANDS:
            return None
        return ("%s %s" % (name, (m.group(2) or "").strip())).strip()
    if not text or text.startswith(NOISE_PREFIXES):
        return None
    return text


def num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else 0


def add_usage(acc, model, usage, sign):
    if not usage:
        return
    t = acc["usage"].setdefault(model or "?", {"input": 0, "cache_write_5m": 0, "cache_write_1h": 0, "cache_read": 0, "output": 0})
    cc = usage.get("cache_creation") if isinstance(usage.get("cache_creation"), dict) else {}
    c1h = cc.get("ephemeral_1h_input_tokens")
    c5m = cc.get("ephemeral_5m_input_tokens")
    if c1h is None and c5m is None:
        c5m, c1h = num(usage.get("cache_creation_input_tokens")), 0
    t["input"] += sign * (num(usage.get("input_tokens")))
    t["cache_write_5m"] += sign * num(c5m)
    t["cache_write_1h"] += sign * num(c1h)
    t["cache_read"] += sign * (num(usage.get("cache_read_input_tokens")))
    t["output"] += sign * (num(usage.get("output_tokens")))


def touch_file(acc, path, ts):
    files = [f for f in acc["files"] if f["path"] != path]
    files.append({"path": path, "ts": ts})
    acc["files"] = files[-LIMIT_FILES:]


def user_message(acc, text, ts):
    msg = {"text": clip(text, 1500), "ts": ts}
    acc["first"] = acc["first"] or msg
    acc["last_user"] = msg
    acc["user_turns"] += 1


def close_notified(acc, text):
    for tid, _status in NOTIFY_RE.findall(text):
        acc["open"].pop(tid.strip(), None)


def claude_feed(acc, e):
    t = e.get("type")
    ts = iso_ms(e.get("timestamp"))
    if ts and not e.get("isSidechain"):
        acc["first_ts"] = acc["first_ts"] or ts
        acc["last_ts"] = ts
        if e.get("cwd"):
            acc["cwd"] = e["cwd"]  # the agent's working folder moves with its `cd`s
    if t == "permission-mode":
        acc["permission"] = e.get("permissionMode")
    elif t == "ai-title":
        acc["title"] = e.get("aiTitle")
    elif t == "session-owner":
        acc["owner"] = {"account": e.get("accountUuid"), "org": e.get("organizationUuid")}
    elif t == "system":
        sub = e.get("subtype")
        if sub == "compact_boundary":
            acc["compactions"] += 1
        elif sub == "away_summary":
            acc["away"] = {"text": clip(e.get("content"), 600), "ts": ts}
        elif sub == "stop_hook_summary" and isinstance(e.get("hookErrors"), list) and e["hookErrors"]:
            acc["hook_errors"] += len(e["hookErrors"])
            acc["hook_error"] = clip(str(e["hookErrors"][-1]), 300)
    elif t == "attachment":
        a = e.get("attachment") if isinstance(e.get("attachment"), dict) else {}
        at = a.get("type")
        if at == "skill_listing":
            n = a.get("skillCount")
            if n is None:
                n = sum(1 for line in (a.get("content") or "").splitlines() if line.startswith("- "))
            acc["skills_available"] = n if a.get("isInitial", True) or acc["skills_available"] is None else acc["skills_available"] + n
        elif at == "agent_listing_delta":
            have = [x for x in acc["agents_available"] if x not in (a.get("removedTypes") or [])]
            acc["agents_available"] = have + [x for x in (a.get("addedTypes") or []) if x not in have]
        elif at == "mcp_instructions_delta":
            have = [x for x in acc["mcp"] if x not in (a.get("removedNames") or [])]
            acc["mcp"] = have + [x for x in (a.get("addedNames") or []) if x not in have]
        elif at == "queued_command":
            prompt = a.get("prompt")
            if isinstance(prompt, list):
                prompt = "\n".join(b.get("text", "") for b in prompt if isinstance(b, dict))
            prompt = prompt if isinstance(prompt, str) else ""
            if "<task-notification>" in prompt:
                close_notified(acc, prompt)
            elif prompt.strip() and (a.get("origin") or {}).get("kind") in (None, "human") and not e.get("isSidechain"):
                user_message(acc, prompt.strip(), ts)
        elif at == "hook_non_blocking_error" or at == "hook_error_during_execution":
            acc["hook_errors"] += 1
            acc["hook_error"] = clip(a.get("stderr") or a.get("content") or a.get("hookName"), 300)
    elif t == "user" and not e.get("isSidechain"):
        msg = e.get("message") if isinstance(e.get("message"), dict) else {}
        content = msg.get("content")
        blocks = content if isinstance(content, list) else [{"type": "text", "text": content if isinstance(content, str) else ""}]
        for b in blocks:
            if not isinstance(b, dict):
                continue
            if b.get("type") == "tool_result" and b.get("tool_use_id") in acc["open"]:
                task = acc["open"][b["tool_use_id"]]
                if task.get("fg"):
                    acc["open"].pop(b["tool_use_id"], None)
                else:  # a background launch answers with the id TaskStop will name
                    content = b.get("content")
                    if isinstance(content, list):
                        content = " ".join(x.get("text") or "" for x in content if isinstance(x, dict))
                    m = LAUNCH_ID_RE.search(content if isinstance(content, str) else "")
                    if m:
                        task["task"] = m.group(1)
            text = b.get("text") if b.get("type") == "text" else None
            if isinstance(text, str) and "<task-notification>" in text:
                close_notified(acc, text)
        text = human_text(e)
        if text:
            user_message(acc, text, ts)
    elif t == "assistant" and not e.get("isSidechain"):
        m = e.get("message") if isinstance(e.get("message"), dict) else {}
        mid, model = m.get("id"), m.get("model")
        if model and model != "<synthetic>":
            acc["model"] = model
        if e.get("effort"):
            acc["effort"] = e["effort"]
        usage = m.get("usage") if isinstance(m.get("usage"), dict) else None
        if usage and model != "<synthetic>":
            if mid and mid == acc["cur_id"]:
                add_usage(acc, acc["cur_model"], acc["cur_usage"], -1)
            add_usage(acc, model, usage, 1)
            acc["cur_id"], acc["cur_usage"], acc["cur_model"] = mid, usage, model
            acc["context"] = (num(usage.get("input_tokens"))) + (usage.get("cache_creation_input_tokens") or 0) + (num(usage.get("cache_read_input_tokens")))
        for b in m.get("content") or []:
            if not isinstance(b, dict):
                continue
            if b.get("type") == "text" and isinstance(b.get("text"), str) and b["text"].strip():
                prev = acc["last_agent"]
                text = b["text"].strip()
                if prev and prev.get("id") == mid and mid:
                    text = prev["full"] + "\n\n" + text
                acc["last_agent"] = {"id": mid, "full": text[-8000:], "ts": ts}
            elif b.get("type") == "tool_use":
                acc["tools"] += 1
                name, inp, tid = b.get("name"), b.get("input") or {}, b.get("id")
                if name == "Skill" and inp.get("skill"):
                    acc["skills"][inp["skill"]] = acc["skills"].get(inp["skill"], 0) + 1
                elif name in ("Agent", "Task"):
                    bg = bool(inp.get("run_in_background"))
                    acc["agents"].append({"type": inp.get("subagent_type") or "general-purpose", "desc": clip(inp.get("description"), 80), "ts": ts, "bg": bg})
                    acc["agents"] = acc["agents"][-100:]
                    acc["open"][tid] = {"kind": "agent", "desc": clip(inp.get("description") or inp.get("subagent_type"), 80), "ts": ts, "fg": not bg}
                elif (name == "Bash" and inp.get("run_in_background")) or name == "Monitor":
                    acc["open"][tid] = {"kind": "monitor" if name == "Monitor" else "bash", "desc": clip(inp.get("description") or inp.get("command"), 80), "ts": ts, "fg": False}
                elif name in ("TaskStop", "KillShell"):
                    stop = inp.get("task_id") or inp.get("shell_id")
                    if stop:
                        for k in [k for k, v in acc["open"].items() if v.get("task") == stop]:
                            acc["open"].pop(k)
                elif name in ("Edit", "Write", "NotebookEdit", "MultiEdit") and (inp.get("file_path") or inp.get("notebook_path")):
                    touch_file(acc, inp.get("file_path") or inp.get("notebook_path"), ts)
                elif name == "TodoWrite" and isinstance(inp.get("todos"), list):
                    acc["todos"] = [{"text": clip(x.get("content") or x.get("activeForm"), 120), "status": x.get("status")} for x in inp["todos"] if isinstance(x, dict)]


def claude_session(pid, argv):
    """(config dir, sessions json, transcript path) for a Claude Code process, any of them None."""
    for p in pid_tree(pid):
        for f in glob.glob(os.path.join(HOME, ".claude*", "sessions", "%d.json" % p)):
            meta = read_json(f)
            if not meta or not meta.get("sessionId"):
                continue
            cfg = os.path.dirname(os.path.dirname(f))
            hits = glob.glob(os.path.join(cfg, "projects", "*", meta["sessionId"] + ".jsonl"))
            return cfg, meta, (max(hits, key=os.path.getmtime) if hits else None)
    # No pid file: a session id given with --resume on the command line.
    argv = argv or []
    for i, a in enumerate(argv):
        if a in ("--resume", "-r") and i + 1 < len(argv):
            hits = glob.glob(os.path.join(HOME, ".claude*", "projects", "*", argv[i + 1] + ".jsonl"))
            if hits:
                path = max(hits, key=os.path.getmtime)
                return os.path.dirname(os.path.dirname(os.path.dirname(path))), {"sessionId": argv[i + 1]}, path
    return None, None, None


def claude_account(cfg, owner):
    data = None
    for p in (os.path.join(cfg, ".claude.json"), os.path.join(HOME, ".claude.json") if cfg == os.path.join(HOME, ".claude") else ""):
        if p and os.path.exists(p):
            data = read_json(p)
            if data:
                break
    oa = (data or {}).get("oauthAccount") or {}
    acc = {
        "config_dir": cfg.replace(HOME, "~", 1),
        "email": oa.get("emailAddress"),
        "org": oa.get("organizationName"),
        "plan": oa.get("planDisplayName") or oa.get("seatTier"),
        "billing": oa.get("billingType"),
    }
    if owner and oa.get("accountUuid") and owner.get("account") and owner["account"] != oa["accountUuid"]:
        acc["mismatch"] = True  # the config dir is now logged in as someone else than the session
    return acc


# --- TL;DR in the last reply -----------------------------------------------------

TLDR_KEYS = {"stan": "state", "cel": "goal", "gdzie": "where", "czeka (ty)": "waiting", "czeka (agenci)": "agents",
             "rekomendacje": "recs", "subtaski": "subtasks", "zrobione": "done", "niezweryfikowane": "unverified"}
FIELD_RE = re.compile(r"^\s*[-*]?\s*\*\*([^*]+?):?\*\*:?\s*(.*)$")


def tldr(text):
    """The `**Stan:** ...` style fields of a reply, with their following indented lines."""
    out, cur = {}, None
    for line in (text or "").splitlines():
        m = FIELD_RE.match(line)
        if m and m.group(1).strip().lower() in TLDR_KEYS:
            cur = TLDR_KEYS[m.group(1).strip().lower()]
            out[cur] = m.group(2).strip()
            continue
        if cur and line.strip() and (line.startswith((" ", "\t")) or re.match(r"^\s*([-*]|[a-z]\)|\d+\.)\s", line)):
            out[cur] = (out[cur] + "\n" + line.strip()).strip()
        elif cur and not line.strip():
            continue
        else:
            cur = None
    recs = []
    for line in out.get("recs", "").splitlines():
        m = re.match(r"^\s*[-*]?\s*\**\(?([a-e])\)?[).:]?\**\s+(.*)$", line)
        if m:
            text = re.sub(r"\*\*\(?polecane\)?\*\*|\(polecane\)", "", m.group(2)).replace("**", "").strip().lstrip(":").strip()
            recs.append({"letter": m.group(1), "text": clip(text, 240), "best": "polecane" in m.group(2)})
    if recs:
        out["recs"] = recs
    elif "recs" in out:
        out["recs"] = [{"letter": "", "text": clip(out["recs"], 240), "best": False}]
    return out


# --- Codex ---------------------------------------------------------------------

CODEX_NOISE = ("<codex_internal_context", "# AGENTS.md", "<environment_context", "<user_instructions", "<INSTRUCTIONS")


def codex_acc():
    return {"first": None, "goal": None, "last_user": None, "last_agent": None, "user_turns": 0, "first_ts": None,
            "last_ts": None, "id": None, "model": None, "effort": None, "approval": None, "sandbox": None,
            "usage": None, "context": None, "window": None, "limits": None, "plan": None, "agents": [], "tools": 0,
            "files": [], "cli": None}


def codex_feed(acc, e):
    t, p = e.get("type"), e.get("payload") if isinstance(e.get("payload"), dict) else {}
    ts = iso_ms(e.get("timestamp"))
    if ts:
        acc["first_ts"] = acc["first_ts"] or ts
        acc["last_ts"] = ts
    pt = p.get("type")
    if t == "session_meta":
        acc["id"] = p.get("id") or p.get("session_id")
        acc["cli"] = p.get("cli_version")
    elif t == "turn_context":
        acc["model"] = p.get("model") or acc["model"]
        acc["effort"] = p.get("effort") or acc["effort"]
        acc["approval"] = p.get("approval_policy") or acc["approval"]
        acc["sandbox"] = (p.get("sandbox_policy") or {}).get("type") or acc["sandbox"]
    elif t == "event_msg" and pt == "thread_goal_updated":
        goal = (p.get("goal") or {}).get("objective")
        if goal and goal != (acc["goal"] or {}).get("text"):
            acc["goal"] = {"text": clip(goal, 1500), "ts": ts}
            user_message(acc, goal, ts)
    elif t == "event_msg" and pt == "token_count":
        info = p.get("info") or {}
        if info.get("total_token_usage"):
            acc["usage"] = info["total_token_usage"]
        last = info.get("last_token_usage") or {}
        if last:
            acc["context"] = last.get("input_tokens")
        acc["window"] = info.get("model_context_window") or acc["window"]
        rl = p.get("rate_limits") or {}
        if rl:
            acc["limits"] = {k: {"used": (rl.get(k) or {}).get("used_percent"), "window_min": (rl.get(k) or {}).get("window_minutes"),
                                 "resets": (rl.get(k) or {}).get("resets_at")} for k in ("primary", "secondary") if rl.get(k)}
            acc["plan"] = rl.get("plan_type") or acc["plan"]
    elif t == "event_msg" and pt == "task_complete" and p.get("last_agent_message"):
        acc["last_agent"] = {"full": p["last_agent_message"][-8000:], "ts": ts}
    elif t == "response_item" and pt == "message":
        text = "\n".join(b.get("text") for b in p.get("content") or [] if isinstance(b, dict) and isinstance(b.get("text"), str)).strip()
        if p.get("role") == "user" and text:
            if not text.startswith(CODEX_NOISE):
                user_message(acc, text, ts)
        elif p.get("role") == "assistant" and text:
            acc["last_agent"] = {"full": text[-8000:], "ts": ts}
    elif t == "response_item" and pt in ("function_call", "custom_tool_call"):
        acc["tools"] += 1
        if p.get("name") == "spawn_agent":
            try:
                args = json.loads(p.get("arguments") or "{}")
            except (ValueError, TypeError):
                args = {}
            args = args if isinstance(args, dict) else {}
            acc["agents"].append({"type": args.get("agent_type") or args.get("name") or "agent", "desc": clip(args.get("task_name") or args.get("message") or args.get("prompt"), 80), "ts": ts, "bg": True})
            acc["agents"] = acc["agents"][-100:]
        if p.get("name") == "apply_patch":
            patch = p.get("input") or p.get("arguments") or ""
            for path in re.findall(r"\*\*\* (?:Update|Add) File: (.+)", patch if isinstance(patch, str) else ""):
                touch_file(acc, path.strip(), ts)


def codex_rollout(pid, cwd):
    for p in pid_tree(pid):
        for fd in glob.glob("/proc/%d/fd/*" % p):
            try:
                target = os.readlink(fd)
            except OSError:
                continue
            if re.search(r"rollout-.*\.jsonl$", target):
                return target
    files = sorted(glob.glob(os.path.join(HOME, ".codex", "sessions", "**", "rollout-*.jsonl"), recursive=True), key=os.path.getmtime, reverse=True)
    hits = []
    for f in files[:60]:
        try:
            with open(f, encoding="utf-8") as fh:
                meta = json.loads(fh.readline())
        except (OSError, ValueError):
            continue
        if isinstance(meta, dict) and isinstance(meta.get("payload"), dict) and meta["payload"].get("cwd") == cwd:
            hits.append(f)
    if not hits:
        return None
    return hits[0] + ("#guess" if len(hits) > 1 else "")  # newest; ambiguous when the folder has several


def jwt_claims(token):
    try:
        part = token.split(".")[1]
        return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
    except (IndexError, ValueError, AttributeError):
        return {}


def codex_account():
    auth = read_json(os.path.join(HOME, ".codex", "auth.json")) or {}
    claims = jwt_claims((auth.get("tokens") or {}).get("id_token"))
    oa = claims.get("https://api.openai.com/auth") or {}
    return {"config_dir": "~/.codex", "email": claims.get("email"), "plan": oa.get("chatgpt_plan_type"),
            "billing": auth.get("auth_mode"), "org": None}


def agy_account():
    acc = read_json(os.path.join(HOME, ".gemini", "google_accounts.json")) or {}
    return {"config_dir": "~/.gemini", "email": acc.get("active"), "plan": None, "billing": None, "org": None}


# --- git -------------------------------------------------------------------------


def git_info(cwd):
    if not cwd or not os.path.isdir(cwd):
        return None
    top = run(["git", "rev-parse", "--show-toplevel"], cwd)
    if not top:
        return None
    dirs = (run(["git", "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], cwd) or "").splitlines()
    branch = run(["git", "branch", "--show-current"], cwd) or None
    status = run(["git", "status", "--porcelain"], cwd)
    counts = (run(["git", "rev-list", "--left-right", "--count", "@{upstream}...HEAD"], cwd) or "").split()
    remote = run(["git", "remote", "get-url", "origin"], cwd) or ""
    slug = re.search(r"github\.com[:/]([^/]+/[^/]+?)(?:\.git)?$", remote)
    issue = re.match(r"^[a-z]+/(\d+)-", branch or "")
    common = dirs[1] if len(dirs) > 1 else None
    return {
        "top": top,
        "repo": os.path.basename(os.path.dirname(common)) if common else os.path.basename(top),
        "branch": branch,
        "worktree": len(dirs) > 1 and dirs[0] != dirs[1],
        "dirty": None if status is None else len(status.splitlines()),
        "behind": int(counts[0]) if len(counts) == 2 else None,
        "ahead": int(counts[1]) if len(counts) == 2 else None,
        "github": slug.group(1) if slug else None,
        "issue": int(issue.group(1)) if issue else None,
    }


# --- assembling the answer ------------------------------------------------------


def common_out(acc):
    agent = acc.get("last_agent") or {}
    return {
        "first": acc.get("first"),
        "last_user": acc.get("last_user"),
        "last_agent": {"text": clip(agent.get("full"), 1200), "ts": agent.get("ts")} if agent else None,
        "tldr": tldr(agent.get("full")),
        "user_turns": acc.get("user_turns"),
        "first_ts": acc.get("first_ts"),
        "last_ts": acc.get("last_ts"),
        "tools": acc.get("tools"),
        "agents": acc.get("agents", [])[-20:],
        "agents_total": len(acc.get("agents", [])),
        "files": [f["path"] for f in reversed(acc.get("files", []))][:50],
        "files_total": len(acc.get("files", [])),
    }


def info(app, pid, cwd, argv):
    out = {"app": app, "cwd": cwd, "transcript": None, "git": None, "host": socket.gethostname(), "now": int(time.time() * 1000)}
    if app == "claude-code" and pid:
        cfg, meta, path = claude_session(pid, argv)
        acc = parse_incremental(path, "claude", claude_acc, claude_feed) if path else None
        if cfg:
            out["account"] = claude_account(cfg, (acc or {}).get("owner"))
        if meta:
            out["session_id"] = meta.get("sessionId")
            out["title"] = meta.get("name")
            resume = "claude --resume %s" % shlex.quote(str(meta.get("sessionId")))
            if cfg and cfg != os.path.join(HOME, ".claude"):
                resume = "CLAUDE_CONFIG_DIR=%s %s" % (shlex.quote(cfg), resume)
            out["resume"] = "cd %s && %s" % (shlex.quote(meta.get("cwd") or cwd), resume)
        if acc:
            out["transcript"] = path
            out.update(common_out(acc))
            if acc.get("cwd") and os.path.isdir(acc["cwd"]):
                out["cwd"] = acc["cwd"]
            out["title"] = out.get("title") or acc.get("title")
            now = out["now"]
            open_tasks = [dict(v, id=k) for k, v in acc["open"].items() if now - (v.get("ts") or 0) < STALE_MS]
            out.update({
                "model": acc["model"], "effort": acc["effort"], "permission": acc["permission"],
                "compactions": acc["compactions"], "hook_errors": acc["hook_errors"], "hook_error": acc["hook_error"],
                "context_tokens": acc["context"], "usage": acc["usage"], "skills": acc["skills"],
                "skills_available": acc["skills_available"], "agents_available": len(acc["agents_available"]),
                "mcp": acc["mcp"], "background": sorted(open_tasks, key=lambda x: x.get("ts") or 0), "todos": acc["todos"],
                "away": acc["away"],
            })
    elif app == "codex" and pid:
        out["account"] = codex_account()
        path = codex_rollout(pid, cwd)
        guess = bool(path) and path.endswith("#guess")
        path = path[: -len("#guess")] if guess else path
        if path:
            acc = parse_incremental(path, "codex", codex_acc, codex_feed)
            out["transcript"] = path
            out["transcript_guess"] = guess  # matched by folder only: another Codex session there could be it
            out.update(common_out(acc))
            out.update({
                "session_id": acc["id"], "model": acc["model"], "effort": acc["effort"],
                "permission": "%s / %s" % (acc["approval"], acc["sandbox"]) if acc["approval"] else None,
                "bypass": acc["approval"] == "never" and acc["sandbox"] == "danger-full-access",
                "context_tokens": acc["context"], "context_window": acc["window"], "codex_usage": acc["usage"],
                "limits": acc["limits"], "goal": acc["goal"],
                "resume": "cd %s && codex resume %s" % (shlex.quote(cwd), shlex.quote(acc["id"])) if acc["id"] else None,
            })
            if acc["plan"]:
                out["account"]["plan"] = acc["plan"]
    elif app == "antigravity":
        out["account"] = agy_account()
    if app == "claude-code" and "--dangerously-skip-permissions" in (argv or []):
        out["permission"] = out.get("permission") or "bypassPermissions"
    out["git"] = git_info(out["cwd"])  # once, for the folder the agent works in now
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--app", default="")
    ap.add_argument("--pid", type=int, default=0)
    ap.add_argument("--cwd", default="")
    ap.add_argument("--argv", default="[]")
    a = ap.parse_args()
    try:
        argv = json.loads(a.argv)
    except ValueError:
        argv = []
    try:
        out = info(a.app, a.pid, a.cwd, argv)
    except Exception as exc:  # the panel shows this instead of a traceback
        out = {"app": a.app, "cwd": a.cwd, "error": "%s: %s" % (type(exc).__name__, exc)}
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
