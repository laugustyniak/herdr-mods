"""Print the project metadata Smart Flow uses to group terminal counts."""

import json
import os
import re
from pathlib import Path


FIELDS = {"title", "tier", "status", "cel", "herdr", "repo", "aliases"}


def unquote(text):
    return text.strip().strip("\"'").strip()


def frontmatter(path):
    data = {}
    with path.open(encoding="utf-8-sig", errors="replace") as stream:
        if stream.readline().strip() != "---":
            return data
        key = None
        for line in stream:
            if line.strip() == "---":
                return data
            if item := re.match(r"^\s*-\s+(.+)", line):
                if key:
                    data.setdefault(key, []).append(unquote(item[1]))
            elif field := re.match(r"^([\w-]+):\s*(.*?)\s*$", line):
                key, value = field.groups()
                if key not in FIELDS:
                    key = None
                elif value:
                    data[key] = value
                    key = None
    return {}


def values(value):
    if isinstance(value, list):
        return value
    return [item for part in value.strip("[]").split(",") if (item := unquote(part))]


def project(path, root):
    fields = frontmatter(path)
    if not fields:
        return None
    title = unquote(fields.get("title", path.stem))
    tier = unquote(fields.get("tier", ""))
    return {
        "id": path.relative_to(root).as_posix(),
        "name": re.sub(r"^MOC\s*-\s*", "", title, flags=re.IGNORECASE),
        "folder": path.parent.name,
        "tier": int(tier) if re.fullmatch(r"[1-9][0-9]*", tier) else None,
        "status": unquote(fields.get("status", "")),
        "goal": unquote(fields.get("cel", "")),
        "spaces": values(fields.get("herdr", "")),
        "repos": values(fields.get("repo", "")),
        "aliases": values(fields.get("aliases", "")),
    }


if __name__ == "__main__":
    root = Path(os.environ.get("HERDR_PRIO_PROJECTS") or Path.home() / "Documents/second-brain/10-Projects").expanduser()
    if not root.is_dir():
        raise SystemExit(f"Second Brain projects folder unavailable: {root}")
    print(json.dumps([item for path in sorted(root.rglob("MOC-*.md")) if (item := project(path, root))]))
