# Agent team design

**Date:** 2026-12-22
**Status:** approved by Angad

## Why

Finish the remaining work (file handling, FastAPI app and routes, React frontend, Postman collection, README) faster, and learn how a multi-agent Claude Code setup works. Angad stays the approver and the only one who merges.

## Goals

- Split the work across role agents: backend developer, frontend developer, QA tester, scrum master, with a tech lead coordinating.
- Every change is attacked by QA with edge cases before it reaches a PR.
- The handoffs are visible, so the setup can be explained (and shown in the demo).

## Non-goals and anti-goals

- No agent merges, pushes to `main`, installs packages, or touches the database without Angad's yes.
- The rules in `CLAUDE.md` still apply to every agent. If this setup makes Angad lose track of what was built and why, it has failed, however fast it is.

## Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| One main session doing everything (today) | Simple, but slow, and no independent testing | Rejected |
| Role agents in `.claude/agents/`, main session as tech lead | Fits how Claude Code works (only the main session starts agents); parallel work; independent QA | **Chosen** |
| Several separate Claude sessions messaging each other | Closer to a "real" team, but harder to coordinate and to follow | Rejected |

**Approval level:** per task (option A). Angad approves a task's plan before any agent starts it, and approves QA's report before the PR is opened. Within an approved task, developers may run in parallel. Chosen over per-batch approval to keep the CLAUDE.md rule "approve every step".

## Roles

| Role | Where | Can do | Cannot do |
|---|---|---|---|
| Tech lead | The main Claude Code session | Pick the next task, show the plan, dispatch agents, review diffs (including edits outside an agent's folder), open the PR | Merge |
| Scrum master | `.claude/agents/scrum-master.md` | Keep `docs/board.md` up to date; write a short standup | Touch code |
| Backend developer | `.claude/agents/backend-dev.md` | Work in `backend/`, test first | Edit outside `backend/` |
| Frontend developer | `.claude/agents/frontend-dev.md` | Work in `frontend/` | Edit outside `frontend/` |
| QA tester | `.claude/agents/qa-tester.md` | Write edge-case tests in separate files, run the whole suite, report pass/fail | Edit app code |

## Flow for one task

1. Scrum master: task is in Backlog on `docs/board.md`.
2. Tech lead shows Angad the plan for the task. **Gate: Angad says yes.**
3. Developer works on the task's branch (`claude/<task>`), test first. Parallel developers each get their own git worktree.
4. Tech lead reviews the diff.
5. QA tester writes edge-case tests (own files, own commit, e.g. oversized file, a renamed .exe as PDF, Unicode digits, case-only duplicates) and runs the full suite. Failures go back to the developer via the tech lead.
6. Tech lead shows Angad the QA report. **Gate: Angad says yes.**
7. Tech lead opens the PR. The PR says what was built, why, and the alternative considered. **Angad merges.**
8. Scrum master moves the task to Done.

## Rules every agent follows

- One branch per task; never `main`.
- No new packages, no database changes, no running `schema.sql` without Angad's yes.
- Never commit `private/`, `.env` files or uploaded documents.
- Keep core logic framework-neutral, as `validation.py` is.

## Calls made (open to change)

- Agents use the same model as the main session.
- The board is seeded from section 10 of `docs/vendor-portal-discussion.md`.
- Folder limits are written into each agent's instructions; Claude Code cannot enforce them by path, so the tech lead checks every diff.
- How QA tests against a real database is decided when the API work starts; the file module does not need one.

## Pilot

The framework-neutral file-handling module (MIME/size check, naming, save/delete), the next item on the existing list.
