"""Helper tests on synthetic transcripts: run with `python3 -m pytest session-info/tests`."""
import importlib.util
import json
import os
import pathlib

import pytest

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("session_info", HERE.parent / "mods" / "session-info" / "session_info.py")
si = importlib.util.module_from_spec(spec)
spec.loader.exec_module(si)


def ts(minute):
    return "2026-01-02T10:%02d:00.000Z" % minute


def human(text, minute, **extra):
    return dict({"type": "user", "timestamp": ts(minute), "origin": {"kind": "human"}, "message": {"role": "user", "content": text}}, **extra)


def assistant(mid, blocks, minute, usage=None, model="claude-opus-5-5"):
    return {"type": "assistant", "timestamp": ts(minute), "effort": "high",
            "message": {"id": mid, "model": model, "content": blocks,
                        "usage": usage or {"input_tokens": 10, "cache_creation_input_tokens": 100, "cache_read_input_tokens": 1000, "output_tokens": 5}}}


def tool(tid, name, **inp):
    return {"type": "tool_use", "id": tid, "name": name, "input": inp}


def feed_all(entries):
    acc = si.claude_acc()
    for e in entries:
        si.claude_feed(acc, e)
    return acc


def test_usage_counted_once_per_message_across_blocks():
    acc = feed_all([
        assistant("m1", [{"type": "thinking", "thinking": ""}], 1),
        assistant("m1", [{"type": "text", "text": "hi"}], 1),
        assistant("m1", [tool("t1", "Bash", command="ls")], 1),
        assistant("m2", [{"type": "text", "text": "bye"}], 2),
    ])
    u = acc["usage"]["claude-opus-5-5"]
    assert u["input"] == 20 and u["cache_read"] == 2000 and u["output"] == 10
    assert acc["context"] == 1110
    assert acc["effort"] == "high"


def test_cache_creation_split_by_ttl_when_present():
    usage = {"input_tokens": 1, "cache_creation_input_tokens": 30, "cache_read_input_tokens": 0, "output_tokens": 1,
             "cache_creation": {"ephemeral_5m_input_tokens": 10, "ephemeral_1h_input_tokens": 20}}
    u = feed_all([assistant("m1", [{"type": "text", "text": "x"}], 1, usage)])["usage"]["claude-opus-5-5"]
    assert (u["cache_write_5m"], u["cache_write_1h"]) == (10, 20)


def test_human_prompts_skip_injected_text_and_tool_results():
    acc = feed_all([
        {"type": "user", "timestamp": ts(0), "isMeta": True, "message": {"content": "<system-reminder>x</system-reminder>"}},
        human("<local-command-stdout>ok</local-command-stdout>", 1),
        human("first real ask", 2),
        {"type": "user", "timestamp": ts(3), "message": {"content": [{"type": "tool_result", "tool_use_id": "a", "content": "out"}]}},
        human("<task-notification><tool-use-id>z</tool-use-id><status>completed</status></task-notification>", 4),
        {"type": "user", "timestamp": ts(5), "isCompactSummary": True, "message": {"content": "summary"}},
        human("<command-name>/review</command-name><command-args>42</command-args>", 6),
        human("from a hook", 7, origin={"kind": "hook"}),
        human("<command-name>/clear</command-name><command-args></command-args>", 8),
    ])
    assert acc["first"]["text"] == "first real ask"
    assert acc["last_user"]["text"] == "/review 42"
    assert acc["user_turns"] == 2


def test_queued_prompt_counts_and_notification_closes_background_task():
    acc = feed_all([
        human("go", 1),
        assistant("m1", [tool("bg1", "Agent", description="research", subagent_type="researcher", run_in_background=True),
                         tool("bg2", "Bash", command="sleep 9", description="wait", run_in_background=True),
                         tool("fg1", "Agent", description="fg review", subagent_type="reviewer")], 2),
        {"type": "attachment", "timestamp": ts(3), "attachment": {"type": "queued_command",
         "prompt": "<task-notification>\n<task-id>x</task-id>\n<tool-use-id>bg1</tool-use-id>\n<status>completed</status>\n</task-notification>"}},
        {"type": "attachment", "timestamp": ts(4), "attachment": {"type": "queued_command", "prompt": "also this", "origin": {"kind": "human"}}},
    ])
    assert sorted(acc["open"]) == ["bg2", "fg1"]
    assert acc["last_user"]["text"] == "also this" and acc["user_turns"] == 2
    assert [a["type"] for a in acc["agents"]] == ["researcher", "reviewer"]
    si.claude_feed(acc, {"type": "user", "timestamp": ts(5), "message": {"content": [{"type": "tool_result", "tool_use_id": "fg1", "content": "done"}]}})
    assert sorted(acc["open"]) == ["bg2"]


def test_counts_compactions_skills_files_and_listings():
    acc = feed_all([
        {"type": "system", "subtype": "compact_boundary", "timestamp": ts(1)},
        {"type": "system", "subtype": "stop_hook_summary", "timestamp": ts(1), "hookErrors": ["boom"]},
        {"type": "permission-mode", "permissionMode": "bypassPermissions"},
        {"type": "attachment", "timestamp": ts(1), "attachment": {"type": "skill_listing", "isInitial": True, "skillCount": 150, "content": ""}},
        {"type": "attachment", "timestamp": ts(2), "attachment": {"type": "skill_listing", "isInitial": False, "skillCount": 1, "content": ""}},
        {"type": "attachment", "timestamp": ts(2), "attachment": {"type": "mcp_instructions_delta", "addedNames": ["a", "b"]}},
        {"type": "attachment", "timestamp": ts(3), "attachment": {"type": "mcp_instructions_delta", "addedNames": [], "removedNames": ["a"]}},
        assistant("m1", [tool("s", "Skill", skill="ship-issue"), tool("e1", "Edit", file_path="/r/a.py"),
                         tool("e2", "Write", file_path="/r/b.py"), tool("e3", "Edit", file_path="/r/a.py"),
                         tool("td", "TodoWrite", todos=[{"content": "x", "status": "completed"}])], 4),
    ])
    assert acc["compactions"] == 1 and acc["hook_errors"] == 1
    assert acc["permission"] == "bypassPermissions"
    assert acc["skills_available"] == 151 and acc["mcp"] == ["b"]
    assert acc["skills"] == {"ship-issue": 1}
    assert [f["path"] for f in acc["files"]] == ["/r/b.py", "/r/a.py"]
    assert acc["todos"] == [{"text": "x", "status": "completed"}]


def test_sidechain_entries_do_not_change_main_thread():
    acc = feed_all([human("main", 1), dict(human("sub", 2), isSidechain=True),
                    dict(assistant("s1", [{"type": "text", "text": "sub reply"}], 3), isSidechain=True)])
    assert acc["last_user"]["text"] == "main" and acc["last_agent"] is None and acc["usage"] == {}


def test_tldr_fields_and_recommendations():
    text = """Done.

**Stan:** w toku, czeka na Ciebie.
**Czeka (Ty):** decyzja o merge.
**Subtaski:**
- helper: done
- UI: in progress
**Rekomendacje:**
a) **(polecane)** Merge PR #3 (~5 min)
b) Wait for CI
"""
    out = si.tldr(text)
    assert out["state"] == "w toku, czeka na Ciebie."
    assert out["waiting"] == "decyzja o merge."
    assert out["subtasks"] == "- helper: done\n- UI: in progress"
    assert out["recs"][0] == {"letter": "a", "text": "Merge PR #3 (~5 min)", "best": True}
    assert out["recs"][1]["best"] is False


def test_tldr_recommendations_in_dash_and_bold_forms():
    out = si.tldr("**Rekomendacje:**\n- a (polecane): fix billing (~5 min)\n- **b)** wait for CI")
    assert out["recs"] == [{"letter": "a", "text": "fix billing (~5 min)", "best": True},
                           {"letter": "b", "text": "wait for CI", "best": False}]


def write_lines(path, entries, mode="w"):
    with open(path, mode) as f:
        for e in entries:
            f.write(json.dumps(e) + "\n")


def test_incremental_parse_reads_only_appended_lines(tmp_path, monkeypatch):
    monkeypatch.setattr(si, "CACHE", str(tmp_path / "cache"))
    path = tmp_path / "t.jsonl"
    write_lines(path, [human("one", 1)])
    calls = []

    def counting_feed(acc, e):
        calls.append(e)
        si.claude_feed(acc, e)

    acc = si.parse_incremental(str(path), "claude", si.claude_acc, counting_feed)
    assert acc["user_turns"] == 1 and len(calls) == 1
    with open(path, "a") as f:
        f.write(json.dumps(human("two", 2)) + "\n" + '{"type": "user", "partial')  # half-written line waits
    acc = si.parse_incremental(str(path), "claude", si.claude_acc, counting_feed)
    assert acc["user_turns"] == 2 and len(calls) == 2
    acc = si.parse_incremental(str(path), "claude", si.claude_acc, counting_feed)
    assert len(calls) == 2  # nothing new
    write_lines(path, [human("fresh", 3)])  # rewritten smaller file: start over
    acc = si.parse_incremental(str(path), "claude", si.claude_acc, counting_feed)
    assert acc["first"]["text"] == "fresh" and acc["user_turns"] == 1


def test_claude_session_resolves_config_dir_and_account(tmp_path, monkeypatch):
    monkeypatch.setattr(si, "HOME", str(tmp_path))
    monkeypatch.setattr(si, "pid_tree", lambda pid: [pid])
    cfg = tmp_path / ".claude-work"
    (cfg / "sessions").mkdir(parents=True)
    (cfg / "projects" / "-x").mkdir(parents=True)
    (cfg / "sessions" / "42.json").write_text(json.dumps({"sessionId": "abc", "cwd": "/repo", "name": "Title"}))
    write_lines(cfg / "projects" / "-x" / "abc.jsonl", [human("hello", 1)])
    (cfg / ".claude.json").write_text(json.dumps({"oauthAccount": {"emailAddress": "a@b.c", "organizationName": "Org", "planDisplayName": "Max", "accountUuid": "u1"}}))
    monkeypatch.setattr(si, "CACHE", str(tmp_path / "cache"))
    out = si.info("claude-code", 42, "/repo", ["claude", "--dangerously-skip-permissions"])
    assert out["account"] == {"config_dir": "~/.claude-work", "email": "a@b.c", "org": "Org", "plan": "Max", "billing": None}
    assert out["resume"] == "cd /repo && CLAUDE_CONFIG_DIR=%s claude --resume abc" % cfg
    assert out["first"]["text"] == "hello" and out["title"] == "Title"
    assert out["permission"] == "bypassPermissions"


def test_working_folder_follows_the_transcript(tmp_path, monkeypatch):
    monkeypatch.setattr(si, "HOME", str(tmp_path))
    monkeypatch.setattr(si, "pid_tree", lambda pid: [pid])
    monkeypatch.setattr(si, "CACHE", str(tmp_path / "cache"))
    moved = tmp_path / "repo" / "sub"
    moved.mkdir(parents=True)
    cfg = tmp_path / ".claude"
    (cfg / "sessions").mkdir(parents=True)
    (cfg / "projects" / "-x").mkdir(parents=True)
    (cfg / "sessions" / "7.json").write_text(json.dumps({"sessionId": "s7", "cwd": "/start"}))
    write_lines(cfg / "projects" / "-x" / "s7.jsonl", [dict(human("hi", 1), cwd="/start"), dict(human("there", 2), cwd=str(moved))])
    out = si.info("claude-code", 7, "/start", [])
    assert out["cwd"] == str(moved)


def codex_entries():
    return [
        {"timestamp": ts(0), "type": "session_meta", "payload": {"id": "cx1", "cwd": "/repo", "cli_version": "1.0"}},
        {"timestamp": ts(0), "type": "turn_context", "payload": {"model": "gpt-x", "effort": "medium", "approval_policy": "never", "sandbox_policy": {"type": "danger-full-access"}}},
        {"timestamp": ts(1), "type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "# AGENTS.md instructions\n..."}]}},
        {"timestamp": ts(1), "type": "event_msg", "payload": {"type": "thread_goal_updated", "goal": {"objective": "ship the README"}}},
        {"timestamp": ts(2), "type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "<codex_internal_context source=\"goal\">continue</codex_internal_context>"}]}},
        {"timestamp": ts(3), "type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "and open a PR"}]}},
        {"timestamp": ts(4), "type": "response_item", "payload": {"type": "function_call", "name": "spawn_agent", "arguments": json.dumps({"agent_type": "reviewer", "task_name": "review"})}},
        {"timestamp": ts(5), "type": "event_msg", "payload": {"type": "token_count", "info": {"total_token_usage": {"input_tokens": 900, "output_tokens": 50}, "last_token_usage": {"input_tokens": 300}, "model_context_window": 1000},
                                                             "rate_limits": {"primary": {"used_percent": 19.0, "window_minutes": 300, "resets_at": 1}, "plan_type": "team"}}},
        {"timestamp": ts(6), "type": "event_msg", "payload": {"type": "task_complete", "last_agent_message": "**Stan:** gotowe"}},
    ]


def test_codex_rollout_fields():
    acc = si.codex_acc()
    for e in codex_entries():
        si.codex_feed(acc, e)
    assert acc["first"]["text"] == "ship the README"
    assert acc["last_user"]["text"] == "and open a PR" and acc["user_turns"] == 2
    assert (acc["model"], acc["effort"], acc["approval"], acc["sandbox"]) == ("gpt-x", "medium", "never", "danger-full-access")
    assert acc["context"] == 300 and acc["window"] == 1000 and acc["usage"]["input_tokens"] == 900
    assert acc["limits"]["primary"]["used"] == 19.0 and acc["plan"] == "team"
    assert acc["agents"][0]["type"] == "reviewer"
    assert si.tldr(acc["last_agent"]["full"])["state"] == "gotowe"


def test_jwt_claims_decodes_payload_and_tolerates_garbage():
    import base64
    payload = base64.urlsafe_b64encode(json.dumps({"email": "x@y.z"}).encode()).decode().rstrip("=")
    assert si.jwt_claims("h." + payload + ".s")["email"] == "x@y.z"
    assert si.jwt_claims(None) == {} and si.jwt_claims("nope") == {}


def test_iso_ms():
    assert si.iso_ms("1970-01-01T00:00:01.500Z") == 1500
    assert si.iso_ms(None) is None and si.iso_ms("bad") is None


def test_runs_as_python_c_source(tmp_path):
    """The mod sends the source with `python3 -c`, so it must not depend on __file__."""
    import subprocess
    import sys
    src = (HERE.parent / "mods" / "session-info" / "session_info.py").read_text()
    r = subprocess.run([sys.executable, "-c", src, "--app", "antigravity", "--cwd", str(tmp_path)],
                       capture_output=True, text=True, env=dict(os.environ, HOME=str(tmp_path)))
    assert r.returncode == 0, r.stderr
    out = json.loads(r.stdout)
    assert out["app"] == "antigravity" and out["git"] is None
    assert out["host"]


def test_odd_entries_never_raise():
    bad = [
        {"type": "system", "subtype": "away_summary", "content": ["x"]},
        {"type": "user", "message": "str"},
        {"type": "assistant", "message": "s"},
        assistant("m9", [{"type": "text", "text": None}], 1, usage={"input_tokens": "12", "output_tokens": None}),
        {"type": "system", "subtype": "stop_hook_summary", "hookErrors": 5},
        {"type": "attachment", "attachment": {"type": "hook_non_blocking_error", "content": ["a"]}},
        {"type": "attachment", "attachment": "nope"},
        {"type": "user", "message": {"content": [{"type": "text", "text": None}, "raw"]}},
    ]
    acc = feed_all(bad)
    assert acc["usage"]["claude-opus-5-5"]["input"] == 0
    cx = si.codex_acc()
    for e in [{"type": "response_item", "payload": "x"},
              {"type": "response_item", "payload": {"type": "message", "role": "user", "content": [{"text": None}]}},
              {"type": "response_item", "payload": {"type": "function_call", "name": "spawn_agent", "arguments": "[1]"}}]:
        si.codex_feed(cx, e)


def test_parse_skips_an_entry_that_raises(tmp_path, monkeypatch):
    monkeypatch.setattr(si, "CACHE", str(tmp_path / "cache"))
    path = tmp_path / "t.jsonl"
    write_lines(path, [human("one", 1), {"boom": True}, human("two", 2)])

    def feed(acc, e):
        if e.get("boom"):
            raise RuntimeError("odd")
        si.claude_feed(acc, e)

    assert si.parse_incremental(str(path), "claude", si.claude_acc, feed)["user_turns"] == 2


def test_task_stop_closes_only_the_named_task():
    acc = feed_all([
        assistant("m1", [tool("b1", "Bash", command="a", run_in_background=True), tool("b2", "Bash", command="b", run_in_background=True)], 1),
        {"type": "user", "timestamp": ts(2), "message": {"content": [
            {"type": "tool_result", "tool_use_id": "b1", "content": "Command running in background with ID: bv7ilgsok"},
            {"type": "tool_result", "tool_use_id": "b2", "content": [{"type": "text", "text": "Command running in background with ID: zz9abcd"}]}]}},
        assistant("m2", [tool("s0", "TaskStop")], 3),
    ])
    assert sorted(acc["open"]) == ["b1", "b2"]  # a TaskStop naming nothing closes nothing
    si.claude_feed(acc, assistant("m3", [tool("s1", "TaskStop", task_id="bv7ilgsok")], 4))
    assert sorted(acc["open"]) == ["b2"]
    si.claude_feed(acc, assistant("m4", [tool("s2", "KillShell", shell_id="zz9abcd")], 5))
    assert acc["open"] == {}


def test_slash_command_args_in_the_real_multiline_shape():
    acc = feed_all([human("<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>42</command-args>", 1)])
    assert acc["first"]["text"] == "/review 42"


def test_resume_command_is_shell_quoted(tmp_path, monkeypatch):
    monkeypatch.setattr(si, "HOME", str(tmp_path))
    monkeypatch.setattr(si, "pid_tree", lambda pid: [pid])
    monkeypatch.setattr(si, "CACHE", str(tmp_path / "cache"))
    cfg = tmp_path / ".claude"
    (cfg / "sessions").mkdir(parents=True)
    (cfg / "sessions" / "8.json").write_text(json.dumps({"sessionId": "s8", "cwd": "/my repo; rm -rf x"}))
    out = si.info("claude-code", 8, "/my repo; rm -rf x", [])
    assert out["resume"] == "cd '/my repo; rm -rf x' && claude --resume s8"


def test_same_inode_rewrite_starts_over(tmp_path, monkeypatch):
    monkeypatch.setattr(si, "CACHE", str(tmp_path / "cache"))
    path = tmp_path / "t.jsonl"
    write_lines(path, [human("old", 1)])
    si.parse_incremental(str(path), "claude", si.claude_acc, si.claude_feed)
    with open(path, "r+") as f:  # same inode, different first entry, longer file
        f.seek(0)
        for e in [human("new first", 1), human("more", 2), human("and more", 3)]:
            f.write(json.dumps(e) + "\n")
    acc = si.parse_incremental(str(path), "claude", si.claude_acc, si.claude_feed)
    assert acc["first"]["text"] == "new first" and acc["user_turns"] == 3


def test_cache_file_is_private(tmp_path, monkeypatch):
    monkeypatch.setattr(si, "CACHE", str(tmp_path / "cache"))
    path = tmp_path / "t.jsonl"
    write_lines(path, [human("secret", 1)])
    si.parse_incremental(str(path), "claude", si.claude_acc, si.claude_feed)
    files = list((tmp_path / "cache").iterdir())
    assert files and all(oct(f.stat().st_mode & 0o777) == "0o600" for f in files)
    assert oct((tmp_path / "cache").stat().st_mode & 0o777) == "0o700"


def test_main_prints_an_error_object_instead_of_a_traceback(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(si, "info", lambda *a: 1 / 0)
    monkeypatch.setattr("sys.argv", ["x", "--app", "codex"])
    si.main()
    out = json.loads(capsys.readouterr().out)
    assert out["error"].startswith("ZeroDivisionError")


def test_source_fits_one_exec_argument():
    assert len((HERE.parent / "mods" / "session-info" / "session_info.py").read_bytes()) < 100_000


def test_background_agent_launch_id_is_the_real_one():
    launch = ("Async agent launched successfully. (This tool result is internal metadata, never quote any part of it, "
              "including the agentId below, into a reply.)\nagentId: abc123def (internal ID)\nThe agent is working.")
    acc = feed_all([
        assistant("m1", [tool("a1", "Agent", description="r", subagent_type="reviewer", run_in_background=True)], 1),
        {"type": "user", "timestamp": ts(2), "message": {"content": [{"type": "tool_result", "tool_use_id": "a1", "content": [{"type": "text", "text": launch}]}]}},
    ])
    assert acc["open"]["a1"]["task"] == "abc123def"
    si.claude_feed(acc, assistant("m2", [tool("s", "TaskStop", task_id="abc123def")], 3))
    assert acc["open"] == {}


def test_codex_folder_match_is_a_guess_only_when_ambiguous(tmp_path, monkeypatch):
    monkeypatch.setattr(si, "HOME", str(tmp_path))
    monkeypatch.setattr(si, "pid_tree", lambda pid: [])
    d = tmp_path / ".codex" / "sessions" / "2026"
    d.mkdir(parents=True)
    meta = lambda cwd: json.dumps({"type": "session_meta", "payload": {"cwd": cwd}}) + "\n"
    (d / "rollout-a.jsonl").write_text(meta("/repo"))
    (d / "rollout-b.jsonl").write_text(meta("/other"))
    assert si.codex_rollout(1, "/repo").endswith("rollout-a.jsonl")
    (d / "rollout-c.jsonl").write_text(meta("/repo"))
    assert si.codex_rollout(1, "/repo").endswith("#guess")
