#!/usr/bin/env python3
"""PreToolUse guard: only the head agent changes git history.

Feature threads work in linked git worktrees and must leave their work
uncommitted (see docs/coordination.md). This hook denies history-changing git
commands when either

  * the session itself was started in a linked worktree (a feature thread),
    whatever directory the command targets, or
  * the command targets a linked worktree and the session is not a registered
    head-agent session.

Sessions started in the main checkout may still run these commands there.
Head-agent session ids are listed one per line in
<main checkout>/.claude/head-sessions.local (gitignored), which lets the head
agent rebase and commit inside a feature worktree when it merges.

Blocked: commit, push, merge, rebase, pull, cherry-pick, revert, am,
reset --hard, and checkout/switch of main.

This is a guard rail against mistakes, not a security boundary: a session with
full shell access can edit this file. Branch protection on GitHub is the hard
stop.
"""
import json
import os
import re
import shlex
import subprocess
import sys

ALWAYS_BLOCKED = {"commit", "push", "merge", "rebase", "pull", "cherry-pick", "revert", "am"}
SEPARATORS = {"&&", "||", ";", "|", "&", "\n", "(", ")", "{", "}"}
# git options that take a separate value argument
GIT_OPTS_WITH_VALUE = {"-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"}
SUSPICIOUS = re.compile(
    r"\bgit\b.*\b(commit|push|merge|rebase|pull|cherry-pick|revert|am|reset\s.*--hard|checkout\s+main|switch\s+main)\b",
    re.S,
)


def git_dirs(path):
    """Return (git_dir, common_dir) for path, or None if it isn't in a repo."""
    try:
        out = subprocess.run(
            ["git", "-C", path, "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"],
            capture_output=True, text=True, timeout=5,
        )
    except Exception:
        return None
    if out.returncode != 0:
        return None
    lines = out.stdout.strip().splitlines()
    if len(lines) != 2:
        return None
    return os.path.realpath(lines[0]), os.path.realpath(lines[1])


def is_linked_worktree(path):
    d = git_dirs(path)
    return bool(d) and d[0] != d[1]


def main_checkout_of(path):
    d = git_dirs(path)
    if not d:
        return None
    return os.path.dirname(d[1]) if os.path.basename(d[1]) == ".git" else None


def head_sessions(path):
    main = main_checkout_of(path)
    if not main:
        return set()
    try:
        with open(os.path.join(main, ".claude", "head-sessions.local")) as f:
            return {line.strip() for line in f if line.strip() and not line.startswith("#")}
    except OSError:
        return set()


def resolve(base, p):
    p = os.path.expanduser(p)
    return os.path.realpath(p if os.path.isabs(p) else os.path.join(base, p))


def tokenize(command):
    lexer = shlex.shlex(command, posix=True, punctuation_chars=";&|()")
    lexer.whitespace_split = True
    lexer.commenters = ""
    # keep newlines as separators
    lexer.whitespace = " \t\r"
    tokens = []
    for tok in lexer:
        if "\n" in tok:
            parts = tok.split("\n")
            for i, part in enumerate(parts):
                if part:
                    tokens.append(part)
                if i < len(parts) - 1:
                    tokens.append("\n")
        else:
            tokens.append(tok)
    return tokens


def segments(tokens):
    seg = []
    for tok in tokens:
        if tok in SEPARATORS or set(tok) <= set(";&|"):
            if seg:
                yield seg
            seg = []
        else:
            seg.append(tok)
    if seg:
        yield seg


def blocked_git_call(args):
    """args: tokens after 'git'. Returns (description, target_override) or None."""
    target = None
    i = 0
    while i < len(args):
        a = args[i]
        if a in GIT_OPTS_WITH_VALUE:
            if a == "-C" and i + 1 < len(args):
                target = args[i + 1] if target is None else os.path.join(target, args[i + 1])
            if a == "--work-tree" and i + 1 < len(args):
                target = args[i + 1]
            i += 2
            continue
        if a.startswith("--work-tree="):
            target = a.split("=", 1)[1]
        if a.startswith("-"):
            i += 1
            continue
        break
    if i >= len(args):
        return None
    sub, rest = args[i], args[i + 1:]
    if sub in ALWAYS_BLOCKED:
        return f"git {sub}", target
    if sub == "reset" and "--hard" in rest:
        return "git reset --hard", target
    if sub in ("checkout", "switch") and any(r in ("main", "origin/main", "refs/heads/main") for r in rest):
        return f"git {sub} main", target
    return None


def find_blocked(command, cwd):
    """Yield (description, target_dir) for every blocked git call in command."""
    try:
        tokens = tokenize(command)
    except ValueError:
        tokens = None
    if tokens is None:
        if SUSPICIOUS.search(command):
            yield "git command (unparseable shell)", cwd
        return
    here = cwd
    found = False
    for seg in segments(tokens):
        # skip leading VAR=value assignments and common wrappers
        j = 0
        while j < len(seg) and (re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", seg[j]) or seg[j] in ("env", "command", "exec", "sudo", "time", "nice", "nohup")):
            j += 1
        seg = seg[j:]
        if not seg:
            continue
        if seg[0] in ("cd", "pushd") and len(seg) > 1:
            here = resolve(here, seg[1])
            continue
        if os.path.basename(seg[0]) == "git":
            hit = blocked_git_call(seg[1:])
            if hit:
                found = True
                desc, override = hit
                yield desc, resolve(here, override) if override else here
        elif seg[0] in ("sh", "bash", "zsh", "eval", "xargs") or "git" in seg[0]:
            inner = " ".join(seg[1:])
            if SUSPICIOUS.search(inner):
                found = True
                yield f"git command inside {seg[0]}", here
    if not found and SUSPICIOUS.search(command) and re.search(r"\$\(|`", command):
        yield "git command inside a substitution", cwd


def deny(reason):
    print(json.dumps({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": reason,
        }
    }))
    sys.exit(0)


def check(payload, project_dir):
    if payload.get("tool_name") != "Bash":
        return None
    command = (payload.get("tool_input") or {}).get("command") or ""
    if "git" not in command:
        return None
    cwd = payload.get("cwd") or os.getcwd()
    session = payload.get("session_id") or ""
    session_in_worktree = bool(project_dir) and is_linked_worktree(project_dir)
    for desc, target in find_blocked(command, cwd):
        if session_in_worktree:
            return (f"BLOCKED by .claude/hooks/guard_git.py: `{desc}` is not allowed from a feature-thread worktree "
                    f"({project_dir}). Leave your work uncommitted; the head agent reviews and commits it. "
                    "See docs/coordination.md.")
        if is_linked_worktree(target) and session not in head_sessions(target):
            return (f"BLOCKED by .claude/hooks/guard_git.py: `{desc}` in {target}, which is a feature worktree. "
                    "Only the head agent may change history there. See docs/coordination.md.")
    return None


def run():
    try:
        payload = json.load(sys.stdin)
    except Exception:
        return
    project_dir = os.environ.get("CLAUDE_PROJECT_DIR") or payload.get("cwd") or ""
    try:
        reason = check(payload, project_dir)
    except Exception as e:  # fail closed only for commands that look like a blocked git call
        command = ((payload.get("tool_input") or {}).get("command")) or ""
        reason = f"BLOCKED by .claude/hooks/guard_git.py (internal error: {e}); git command not verified." if SUSPICIOUS.search(command) else None
    if reason:
        deny(reason)


if __name__ == "__main__":
    run()
